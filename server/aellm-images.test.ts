import { describe, expect, it, vi } from "vitest";

import { generateImage } from "./image-generation.ts";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpq3wAAAABJRU5ErkJggg==", "base64");
const cfg = { imageGen: { aellmKey: "test-key", primary: { provider: "aellm" as const } } };

function fake(submitStatus = 200) {
  const calls: { url: string; body?: unknown; authorization?: string }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: init.body && JSON.parse(String(init.body)), authorization: (init.headers as Record<string, string>).authorization });
    if (url.endsWith("/v1/images")) return Response.json({ id: "job1" }, { status: submitStatus });
    if (url.endsWith("/v1/jobs/job1")) return Response.json({ images: [{ id: "job1-0", state: "done" }] });
    return new Response(PNG);
  }) as typeof fetch;
  return { calls, fetchImpl };
}

describe("aellm images", () => {
  it("submits a job, waits for it and downloads the image", async () => {
    const { calls, fetchImpl } = fake();
    const image = await generateImage(cfg, { prompt: "a hat", aspect: "16:9" }, { fetchImpl });
    expect(image.mime).toBe("image/png");
    expect(calls.map((call) => call.url)).toEqual([
      "https://api.aellm.store/v1/images", "https://api.aellm.store/v1/jobs/job1", "https://api.aellm.store/v1/files/job1-0.png",
    ]);
    expect(calls[0]).toMatchObject({ authorization: "Bearer test-key", body: { prompt: "a hat", ratio: "16:9", n: 1, model: "gpt-image-2.6" } });
  });

  it("reports a refused submit without submitting again", async () => {
    const { calls, fetchImpl } = fake(402);
    await expect(generateImage(cfg, { prompt: "a hat" }, { fetchImpl })).rejects.toThrow("HTTP 402");
    expect(calls).toHaveLength(1);
  });
});

describe("aellm pictures", () => {
  const cfg = { imageGen: { aellmKey: "ae", primary: { provider: "aellm" as const } } };
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
  const picture = { bytes: png, mime: "image/png" };
  const run = async (request: Parameters<typeof generateImage>[1]) => {
    const fetchImpl = vi.fn<typeof fetch>(async (url) => {
      const path = new URL(String(url)).pathname;
      if (path.startsWith("/v1/jobs/")) return Response.json({ images: [{ id: "j-0", state: "done" }] });
      return path.startsWith("/v1/files/") ? new Response(png) : Response.json({ id: "j" });
    });
    await generateImage(cfg, request, { fetchImpl });
    const [url, init] = fetchImpl.mock.calls[0]!;
    return { path: new URL(String(url)).pathname, headers: init!.headers, form: init!.body as FormData };
  };

  it("follows reference pictures through /v1/edits", async () => {
    const sent = await run({ prompt: "p", aspect: "4:3", references: [picture, picture] });
    expect(sent.path).toBe("/v1/edits");
    expect(sent.headers).toEqual({ authorization: "Bearer ae" });
    expect(Object.fromEntries(sent.form)).toMatchObject({ mode: "ref", ratio: "4:3", n: "1", prompt: "p" });
    expect(sent.form.getAll("image")).toHaveLength(2);
  });

  it("edits one picture and keeps its shape", async () => {
    const sent = await run({ prompt: "p", edit: { image: picture } });
    expect(sent.path).toBe("/v1/edits");
    expect(sent.form.get("mode")).toBe("edit");
    expect(sent.form.has("ratio")).toBe(false);
  });

  it("refuses markup, which it has no field for", async () => {
    await expect(run({ prompt: "p", edit: { image: picture, markup: picture } })).rejects.toThrow("markup");
  });
});
