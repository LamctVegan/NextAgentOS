import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { GENSUITE_API } from "./gensuite.ts";
import type { ReferenceSources } from "./reference-images.ts";
import { createVideoToolRoutes, VIDEO_MESSAGES } from "./routes/video-tools.ts";
import { TOKENCODEX_API } from "./tokencodex.ts";

const TASKS = `${TOKENCODEX_API}/videos/tasks`;
const made = () => ({
  [TASKS]: [Response.json({ data: { id: "vid_1" } })],
  [`${TASKS}/vid_1`]: [Response.json({ data: { status: "succeeded", output: { url: "https://files.example.com/t.mp4" } } })],
  "https://files.example.com/t.mp4": [new Response("mp4")],
});

function setup(keys: { gensuiteKey?: string; tokencodexKey?: string }, answers: Record<string, Response[]>, references?: ReferenceSources) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetchImpl = (async (input: string, init?: RequestInit) => {
    calls.push({ url: input, init });
    const next = answers[input]?.shift();
    if (!next) throw new Error(`unexpected ${input}`);
    return next;
  }) as typeof fetch;
  const park = vi.fn(async () => {});
  const daily = { cap: 1, reserve: () => true, settle: vi.fn() };
  const routes = createVideoToolRoutes({ config: () => ({ imageGen: keys }), dataDir: "", daily, fetchImpl, waitMs: 0, liveTurn: () => "t", key: () => "a:t", park });
  const call = async (body: unknown) => {
    let answer: { status: number; body: { text?: string; error?: string } } | undefined;
    await routes.internal({
      method: "POST", path: "/api/internal/videos/generate", threadId: "a", personTurn: true, requireActive: () => {}, references,
      res: { once: () => {}, writableEnded: false } as never,
      readBody: async () => body,
      json: (_res, status, value) => { answer = { status, body: value as never }; },
    });
    return answer!;
  };
  return { call, calls, park };
}

describe("Token Codex video", () => {
  it("makes the video when Gensuite refuses before starting, and says so", async () => {
    const { call, calls, park } = setup({ gensuiteKey: "g", tokencodexKey: "t" }, {
      [`${GENSUITE_API}/videos`]: [Response.json({ error: "FORBIDDEN" }, { status: 403 })],
      ...made(),
    });
    const answer = await call({ prompt: "a swan" });
    expect(answer.status).toBe(201);
    expect(answer.body.text).toContain("Video made by Token Codex");
    expect(answer.body.text).toContain("Gensuite refused the video (HTTP 403");
    expect(JSON.parse(String(calls[1]!.init!.body))).toEqual({ model: "muse-video-2", prompt: "a swan", resolution: "720p", aspect_ratio: "16:9", duration: 10 });
    expect(calls.at(-1)!.init?.headers).toBeUndefined();
    expect(park).toHaveBeenCalledWith("a:t", Buffer.from("mp4"));
  });

  it("is not tried after a failure that may have started a video", async () => {
    const { call, calls } = setup({ gensuiteKey: "g", tokencodexKey: "t" }, {
      [`${GENSUITE_API}/videos`]: [new Response(null, { status: 500 })],
    });
    expect((await call({ prompt: "a swan" })).status).toBe(500);
    expect(calls).toHaveLength(1);
  });

  it("is used alone without a Gensuite key, and for what only it makes", async () => {
    for (const [keys, body] of [
      [{ tokencodexKey: "t" }, { prompt: "p" }],
      [{ gensuiteKey: "g", tokencodexKey: "t" }, { prompt: "p", aspect: "1:1" }],
      [{ gensuiteKey: "g", tokencodexKey: "t" }, { prompt: "p", model: "muse", durationSeconds: 15 }],
    ] as const) {
      const { call, calls } = setup(keys, made());
      expect((await call(body)).status).toBe(201);
      expect(calls[0]!.url).toBe(TASKS);
    }
  });

  it("asks Gensuite for muse-2 when named or when muse cannot make the length", async () => {
    for (const body of [{ prompt: "p", model: "muse-2" }, { prompt: "p", durationSeconds: 15 }]) {
      const { call, calls } = setup({ gensuiteKey: "g", tokencodexKey: "t" }, {
        [`${GENSUITE_API}/videos`]: [new Response(null, { status: 402 })],
        ...made(),
      });
      expect((await call(body)).status).toBe(201);
      expect(JSON.parse(String(calls[0]!.init!.body)).videoModel).toBe("muse-2");
      expect(JSON.parse(String(calls[1]!.init!.body)).model).toBe("muse-video-2");
    }
  });

  it("skips Gensuite when Token Codex is asked for", async () => {
    const { call, calls } = setup({ gensuiteKey: "g", tokencodexKey: "t" }, made());
    expect((await call({ prompt: "p", model: "muse-2", service: "tokencodex" })).status).toBe(201);
    expect(calls[0]!.url).toBe(TASKS);
    const without = setup({ gensuiteKey: "g" }, {});
    expect((await without.call({ prompt: "p", service: "tokencodex" })).status).toBe(409);
  });

  it("uses muse-video-2 for every shape", async () => {
    const { call, calls } = setup({ tokencodexKey: "t" }, made());
    expect((await call({ prompt: "p", aspect: "4:3" })).status).toBe(201);
    expect(JSON.parse(String(calls[0]!.init!.body)).model).toBe("muse-video-2");
  });

  it("refuses what it cannot make", async () => {
    const { call, calls } = setup({ tokencodexKey: "t" }, {});
    expect(await call({ prompt: "p", model: "muse-2", startImage: "attached:1" })).toEqual({ status: 400, body: { error: VIDEO_MESSAGES.noFrames } });
    expect((await call({ prompt: "p", model: "veo3" })).status).toBe(409);
    expect((await call({ prompt: "p", durationSeconds: 60 })).status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  const fivePictures = async () => {
    const dir = await mkdtemp(join(tmpdir(), "omb-tc-"));
    const paths = await Promise.all([1, 2, 3, 4, 5].map(async (n) => {
      const path = join(dir, `${n}1111111-1111-4111-8111-111111111111.png`);
      await writeFile(path, `picture ${n}`);
      return path;
    }));
    const sources: ReferenceSources = {
      folders: async () => ({ roots: [], vmWorkspace: null }),
      attachmentsDir: dir,
      parked: () => [],
      messages: () => [{ role: "user", text: paths.map((path) => `<attached-image path="${path}" />`).join("\n\n") }],
    };
    const referenceImages = [1, 2, 3, 4, 5].map((n) => `attached:${n}`);
    return { dir, sources, referenceImages };
  };

  it("uploads up to five pictures and names their addresses", async () => {
    const { dir, sources, referenceImages } = await fivePictures();
    const upload = (n: number) => Response.json({ url: `https://codex.anhlaptrinh.vn/v1/videos/reference-images/${n}.png` }, { status: 201 });
    const { call, calls } = setup({ tokencodexKey: "t" }, {
      [`${TOKENCODEX_API}/videos/reference-images`]: [1, 2, 3, 4, 5].map(upload),
      ...made(),
    }, sources);
    const answer = await call({ prompt: "p", referenceImages });
    expect(answer.body.error).toBeUndefined();
    const submitted = calls.find((made) => made.url === TASKS)!;
    expect(JSON.parse(String(submitted.init!.body)).images).toHaveLength(5);
    await rm(dir, { recursive: true, force: true });
  });

  it("gives Gensuite all five pictures, and takes them elsewhere if it turns them down", async () => {
    const { dir, sources, referenceImages } = await fivePictures();
    const upload = () => Response.json({ url: "https://codex.anhlaptrinh.vn/v1/videos/reference-images/a.png" }, { status: 201 });
    const { call, calls } = setup({ gensuiteKey: "g", tokencodexKey: "t" }, {
      [`${GENSUITE_API}/videos`]: [new Response(null, { status: 400 })],
      [`${TOKENCODEX_API}/videos/reference-images`]: [1, 2, 3, 4, 5].map(upload),
      ...made(),
    }, sources);
    expect((await call({ prompt: "p", referenceImages })).status).toBe(201);
    expect(JSON.parse(String(calls[0]!.init!.body)).referenceImageUrls).toHaveLength(5);
    await rm(dir, { recursive: true, force: true });
  });

  it("sends more than five pictures straight to Token Codex", async () => {
    const { dir, sources, referenceImages } = await fivePictures();
    const upload = () => Response.json({ url: "https://codex.anhlaptrinh.vn/v1/videos/reference-images/a.png" }, { status: 201 });
    const { call, calls } = setup({ gensuiteKey: "g", tokencodexKey: "t" }, {
      [`${TOKENCODEX_API}/videos/reference-images`]: Array.from({ length: 6 }, upload),
      ...made(),
    }, sources);
    expect((await call({ prompt: "p", referenceImages: [...referenceImages, "attached:1"] })).status).toBe(201);
    expect(JSON.parse(String(calls.at(-3)!.init!.body)).images).toHaveLength(6);
    const without = setup({ gensuiteKey: "g" }, {});
    expect((await without.call({ prompt: "p", referenceImages: [...referenceImages, "attached:1"] })).status).toBe(409);
    await rm(dir, { recursive: true, force: true });
  });

  it("passes on nothing Token Codex wrote", async () => {
    const { call } = setup({ tokencodexKey: "t" }, { [TASKS]: [new Response("secret link", { status: 402 })] });
    expect(await call({ prompt: "p" })).toEqual({ status: 402, body: { error: "Token Codex refused the video (HTTP 402: the Token Codex account does not have enough video credits)" } });
  });
});
