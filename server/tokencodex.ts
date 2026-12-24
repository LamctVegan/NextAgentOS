// Token Codex makes videos as jobs (submit, poll, download a link).
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";

import type { GensuiteImage, GensuiteVideoResult as VideoJobResult } from "./gensuite.ts";
import { boundedBytes, downloadJobFile } from "./job-download.ts";

export const TOKENCODEX_API = "https://codex.anhlaptrinh.vn/v1";
const VENDOR = "Token Codex";
const POLL_MS = 5000;

const taskId = z.string().regex(/^[\w-]{1,100}$/);
const submittedSchema = z.object({ data: z.object({ id: taskId }) });
const jobSchema = z.object({ data: z.object({ status: z.string(), output: z.object({ url: z.string().nullish() }).nullish() }) });

// The upstream body is never passed on: the status alone picks our sentence.
const REFUSALS: Readonly<Record<number, string>> = {
  401: "the Token Codex API key is wrong or was revoked",
  402: "the Token Codex account does not have enough video credits",
  403: "Token Codex does not allow this key to make this video",
  429: "too many requests to Token Codex, so wait a little",
};

export interface TokenCodexVideoRequest {
  prompt: string;
  model: "muse-video-2" | "muse-2";
  aspect: string;
  durationSeconds: number;
  /** Public HTTPS addresses, at most `TOKENCODEX_MAX_REFERENCES`. */
  images?: readonly string[];
}

export const TOKENCODEX_MAX_REFERENCES = 5;
const uploadedSchema = z.object({ url: z.string().startsWith("https://") });

async function refusal(response: Response, what: string): Promise<Error> {
  await response.body?.cancel().catch(() => undefined);
  const reason = REFUSALS[response.status];
  return Object.assign(new Error(`Token Codex refused the ${what} (HTTP ${response.status}${reason ? `: ${reason}` : ""})`), { status: response.status });
}

/** A video takes addresses, not files: each picture is uploaded first and stays readable there for 24 hours. */
export async function uploadTokenCodexImage(fetchImpl: typeof fetch, key: string, image: GensuiteImage, signal: AbortSignal): Promise<string> {
  const response = await fetchImpl(`${TOKENCODEX_API}/videos/reference-images`, {
    method: "POST",
    headers: bearer(key),
    body: JSON.stringify({ data_url: `data:${image.mime};base64,${image.bytes.toString("base64")}` }),
    redirect: "error",
    signal,
  });
  if (!response.ok) throw await refusal(response, "picture");
  return uploadedSchema.parse(await response.json()).url;
}

const bearer = (key: string) => ({ authorization: `Bearer ${key}`, "content-type": "application/json" });

export async function submitTokenCodexVideo(fetchImpl: typeof fetch, key: string, request: TokenCodexVideoRequest, signal: AbortSignal): Promise<string> {
  const response = await fetchImpl(`${TOKENCODEX_API}/videos/tasks`, {
    method: "POST",
    headers: { ...bearer(key), "idempotency-key": randomUUID() },
    body: JSON.stringify({ model: request.model, prompt: request.prompt, resolution: "720p", aspect_ratio: request.aspect, duration: request.durationSeconds, ...(request.images?.length && { images: request.images }) }),
    redirect: "error",
    signal,
  });
  if (!response.ok) throw await refusal(response, "video");
  return submittedSchema.parse(await response.json()).data.id;
}

export async function awaitTokenCodexVideo(
  fetchImpl: typeof fetch,
  key: string,
  id: string,
  options: { waitMs: number; maxBytes: number; signal: AbortSignal; pollMs?: number },
): Promise<VideoJobResult> {
  const { signal, pollMs = POLL_MS } = options;
  const deadline = Date.now() + options.waitMs;
  for (;;) {
    const polled = await fetchImpl(`${TOKENCODEX_API}/videos/tasks/${taskId.parse(id)}`, { headers: bearer(key), redirect: "error", signal });
    if (polled.ok) {
      const { data } = jobSchema.parse(await polled.json());
      if (data.status === "failed" || data.status === "cancelled") return { state: "failed" };
      if (data.status === "succeeded" && data.output?.url) {
        const file = await downloadJobFile(VENDOR, fetchImpl, data.output.url, signal);
        if (!file.ok) throw new Error(`The video is made but its download failed (HTTP ${file.status})`);
        return { state: "done", bytes: await boundedBytes(VENDOR, file, options.maxBytes) };
      }
    } else {
      await polled.body?.cancel().catch(() => undefined);
      if (polled.status !== 429 && polled.status < 500) throw new Error(`Token Codex could not report on the video (HTTP ${polled.status})`);
    }
    if (Date.now() >= deadline) return { state: "pending" };
    await sleep(pollMs, undefined, { signal });
  }
}
