import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { awaitGensuiteVideo, GENSUITE_API, gensuiteImageFetch, submitGensuiteVideo } from "./gensuite.ts";
import { createVideoToolRoutes, VIDEO_MESSAGES } from "./routes/video-tools.ts";
import { readReferenceImage } from "./reference-images.ts";

const signal = () => new AbortController().signal;
const image = { key: "k", model: "gpt-image-2", prompt: "a cat", aspect: "16:9", maxBytes: 100, signal: signal() };

/** A Gensuite that answers each URL from `answers`, in order, and records what was asked. */
function fake(answers: Record<string, Response[]>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const next = answers[url]?.shift();
    if (!next) throw new Error(`unexpected ${url}`);
    return next;
  }) as typeof fetch;
  return { calls, fetchImpl };
}

describe("Gensuite images", () => {
  it("submits, polls and downloads without the key", async () => {
    const { calls, fetchImpl } = fake({
      [`${GENSUITE_API}/images`]: [Response.json({ jobId: "j1", status: "pending" })],
      [`${GENSUITE_API}/images/j1`]: [new Response(null, { status: 429 }), Response.json({ status: "done", generation: { imageUrls: ["https://files.example.com/a.png"] } })],
      "https://files.example.com/a.png": [new Response("png")],
    });
    const response = await gensuiteImageFetch(fetchImpl, image, 0);
    expect(await response.json()).toEqual({ data: [{ b64_json: Buffer.from("png").toString("base64") }] });
    expect(JSON.parse(String(calls[0]!.init!.body))).toMatchObject({ model: "gpt-image-2", aspectRatio: "3:2" });
    expect(calls.at(-1)!.init!.headers).toBeUndefined();
  });

  it.each(["http://files.example.com/a.png", "https://127.0.0.1/a.png", "https://localhost/a.png", "https://[::1]/a.png"])("never fetches %s, even by redirect", async (bad) => {
    for (const link of [bad, "https://files.example.com/moved"]) {
      const { fetchImpl } = fake({
        [`${GENSUITE_API}/images`]: [Response.json({ jobId: "j1" })],
        [`${GENSUITE_API}/images/j1`]: [Response.json({ status: "done", generation: { imageUrls: [link] } })],
        "https://files.example.com/moved": [new Response(null, { status: 302, headers: { location: bad } })],
      });
      await expect(gensuiteImageFetch(fetchImpl, image, 0)).rejects.toThrow("not a public HTTPS address");
    }
  });
});

describe("Gensuite videos", () => {
  const done = () => Response.json({ status: "success", downloadUrl: "https://files.example.com/v.mp4" });

  it("says a video is pending when the wait runs out", async () => {
    const { fetchImpl } = fake({ [`${GENSUITE_API}/videos/v1`]: [Response.json({ status: "processing" })] });
    await expect(awaitGensuiteVideo(fetchImpl, "k", "v1", { waitMs: 0, maxBytes: 10, signal: signal() })).resolves.toEqual({ state: "pending" });
  });

  it("starts one video, resumes it by job id and parks it", async () => {
    const { calls, fetchImpl } = fake({
      [`${GENSUITE_API}/videos`]: [Response.json({ batchId: "b", items: [{ id: "v1" }] })],
      [`${GENSUITE_API}/videos/v1`]: [Response.json({ status: "queued" }), done()],
      "https://files.example.com/v.mp4": [new Response("mp4")],
    });
    const park = vi.fn(async () => {});
    const daily = { cap: 1, reserve: () => true, settle: vi.fn() };
    const routes = createVideoToolRoutes({ config: () => ({ imageGen: { gensuiteKey: "k" } }), dataDir: "", daily, fetchImpl, waitMs: 0, liveTurn: () => "t", key: () => "a:t", park });
    const call = async (body: unknown, threadId = "a", personTurn = true) => {
      let answer: { status: number; body: { text?: string; error?: string } } | undefined;
      await routes.internal({
        method: "POST", path: "/api/internal/videos/generate", threadId, personTurn, requireActive: () => {},
        res: { once: () => {}, writableEnded: false } as never,
        readBody: async () => body,
        json: (_res, status, value) => { answer = { status, body: value as never }; },
      });
      return answer!;
    };

    expect((await call({ prompt: "a swan" }, "a", false)).status).toBe(403);
    expect((await call({ prompt: "a swan", durationSeconds: 45 })).status).toBe(400);
    expect(await call({ prompt: "a swan" })).toEqual({ status: 202, body: { text: VIDEO_MESSAGES.pending("v1") } });
    expect((await call({ prompt: "another" })).status).toBe(429);
    expect((await call({ jobId: "v1" }, "other")).status).toBe(404);
    expect(await call({ jobId: "v1" })).toEqual({ status: 201, body: { text: VIDEO_MESSAGES.done("Gensuite") } });
    expect(park).toHaveBeenCalledWith("a:t", Buffer.from("mp4"));
    expect(calls.filter((made) => made.url === `${GENSUITE_API}/videos`)).toHaveLength(1);
    expect(daily.settle).toHaveBeenCalledExactlyOnceWith(true);
  });
});

describe("Gensuite refusals", () => {
  const video = { prompt: "p", model: "veo3", aspect: "16:9", durationSeconds: 8 } as const;
  const refuse = (error: string) => fake({ [`${GENSUITE_API}/videos`]: [Response.json({ error, message: "secret link" }, { status: 403 })] }).fetchImpl;

  it("says why in our words", async () => {
    await expect(submitGensuiteVideo(refuse("TIER_UPGRADE_REQUIRED"), "k", video, signal()))
      .rejects.toThrow("Gensuite refused the video (HTTP 403: this model or feature needs a higher Gensuite plan than the account of this key has)");
  });

  it("passes on nothing Gensuite wrote", async () => {
    await expect(submitGensuiteVideo(refuse("toString"), "k", video, signal())).rejects.toThrow(/\(HTTP 403\)$/);
  });
});

describe("Gensuite reference images", () => {
  it("sends them as data URLs", async () => {
    const { calls, fetchImpl } = fake({
      [`${GENSUITE_API}/images`]: [Response.json({ jobId: "j1" })],
      [`${GENSUITE_API}/images/j1`]: [Response.json({ status: "failed" })],
    });
    await gensuiteImageFetch(fetchImpl, { ...image, references: [{ bytes: Buffer.from("a"), mime: "image/png" }] }, 0);
    expect(JSON.parse(String(calls[0]!.init!.body)).referenceImageDataUrls).toEqual(["data:image/png;base64,YQ=="]);
  });

  it("names the person's latest pictures and the bot's own, and nothing else", async () => {
    const dir = await mkdtemp(join(tmpdir(), "omb-ref-"));
    const sent = join(dir, "11111111-1111-4111-8111-111111111111.png");
    const made = join(dir, "made.png");
    await writeFile(sent, "sent");
    await writeFile(made, "made");
    const sources = {
      folders: async () => ({ roots: [], vmWorkspace: null }),
      attachmentsDir: dir,
      parked: () => [],
      messages: () => [
        { role: "user", text: `<attached-image path="${sent}" />` },
        { role: "bot", attachments: [{ kind: "image", path: made }] },
        { role: "user", text: "now a video from it" },
      ],
    };
    await expect(readReferenceImage("attached:1", sources)).resolves.toEqual({ bytes: Buffer.from("sent"), mime: "image/png" });
    await expect(readReferenceImage("made:1", sources)).resolves.toEqual({ bytes: Buffer.from("made"), mime: "image/png" });
    await expect(readReferenceImage("attached:2", sources)).resolves.toContain("There is no image");
    await expect(readReferenceImage(made, sources)).resolves.toContain("Only files in your working folder");
    await rm(dir, { recursive: true, force: true });
  });
});
