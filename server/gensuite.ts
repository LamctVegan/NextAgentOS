// Gensuite makes images and videos as jobs (submit, poll, download a signed link).
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";

export const GENSUITE_API = "https://supabase-staging.gensuite.site/functions/v1/api-v1";
const IMAGE_POLL_MS = 3000;
const VIDEO_POLL_MS = 5000;
const MAX_REDIRECTS = 3;

const jobId = z.string().regex(/^[\w-]+$/);
const imageSubmittedSchema = z.object({ jobId });
const imageJobSchema = z.object({
  status: z.string(),
  generation: z.object({ imageUrls: z.array(z.string()) }).nullish(),
});
const videoSubmittedSchema = z.object({ items: z.array(z.object({ id: jobId })).min(1) });
const videoJobSchema = z.object({ status: z.string(), downloadUrl: z.string().nullish() });

// The only landscape and portrait shapes gpt-image-2 offers.
const GPT_IMAGE_2_RATIOS: Record<string, string> = { "16:9": "3:2", "4:3": "3:2", "9:16": "2:3", "3:4": "2:3" };

export interface GensuiteImage { bytes: Buffer; mime: string }
const dataUrl = (image: GensuiteImage) => `data:${image.mime};base64,${image.bytes.toString("base64")}`;

// Gensuite's documented error codes, in our words: its own message is never passed on.
const REFUSALS: Readonly<Record<string, string>> = {
  // Sent when an admin has switched a model off.
  FORBIDDEN: "Gensuite has this switched off or not allowed, often the chosen model, so try another model. It is not about the prompt or pictures",
  TIER_UPGRADE_REQUIRED: "this model or feature needs a higher Gensuite plan than the account of this key has",
  INSUFFICIENT_CREDITS: "the Gensuite account does not have enough credits",
  AUTH_REQUIRED: "Gensuite received no API key",
  INVALID_API_KEY: "the Gensuite API key is wrong or was revoked",
  RATE_LIMITED: "too many requests this minute, so wait a little",
  CONCURRENT_LIMIT_REACHED: "too many Gensuite jobs are running at once, so wait for one to finish",
  MODEL_UNAVAILABLE: "the model is temporarily unavailable at Gensuite",
  GENERATION_FAILED: "the model could not generate this request, so change the prompt or pictures",
};

/** Why Gensuite refused, when it gave a documented code. */
async function refusalReason(response: Response): Promise<string | undefined> {
  const body: unknown = await response.json().catch(() => null);
  const code = (body as { error?: unknown } | null)?.error;
  return typeof code === "string" && Object.hasOwn(REFUSALS, code) ? REFUSALS[code] : undefined;
}

export const GENSUITE_REASON_HEADER = "x-omb-refusal";
const refused = (status: number, reason?: string) => new Response(null, { status, ...(reason && { headers: { [GENSUITE_REASON_HEADER]: reason } }) });
const bearer = (key: string) => ({ authorization: `Bearer ${key}`, "content-type": "application/json" });

/** Security invariant: a link a job returns is fetched only over HTTPS to a named host, at every redirect, and never
 * with the API key. */
function downloadUrl(value: string, base?: URL): URL {
  const url = new URL(value, base);
  const host = url.hostname.toLowerCase();
  const literalAddress = host.startsWith("[") || /^[\d.]+$/.test(host);
  if (url.protocol !== "https:" || literalAddress || !host.includes(".") || host.endsWith(".local") || host.endsWith(".localhost")) {
    throw new Error("Gensuite returned a download link that is not a public HTTPS address");
  }
  return url;
}

async function download(fetchImpl: typeof fetch, link: string, signal: AbortSignal): Promise<Response> {
  let url = downloadUrl(link);
  for (let hop = 0; ; hop += 1) {
    const response = await fetchImpl(url.href, { redirect: "manual", signal });
    const location = response.headers.get("location");
    if (response.status < 300 || response.status >= 400 || !location || hop >= MAX_REDIRECTS) return response;
    await response.body?.cancel().catch(() => undefined);
    url = downloadUrl(location, url);
  }
}

async function boundedBytes(response: Response, maxBytes: number): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  let received = 0;
  for await (const chunk of response.body ?? []) {
    received += chunk.byteLength;
    if (received > maxBytes) throw new Error("The Gensuite file is larger than this app keeps");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** Answers like one synchronous Images API call. */
export async function gensuiteImageFetch(
  fetchImpl: typeof fetch,
  init: { key: string; model: string; prompt: string; aspect: string; references?: readonly GensuiteImage[]; maxBytes: number; signal: AbortSignal },
  pollMs = IMAGE_POLL_MS,
): Promise<Response> {
  const { key, model, prompt, references, signal } = init;
  const aspectRatio = model === "gpt-image-2" ? GPT_IMAGE_2_RATIOS[init.aspect] ?? init.aspect : init.aspect;
  const submitted = await fetchImpl(`${GENSUITE_API}/images`, {
    method: "POST",
    headers: { ...bearer(key), "idempotency-key": randomUUID() },
    body: JSON.stringify({ model, prompt, aspectRatio, imageCount: 1, ...(references?.length && { referenceImageDataUrls: references.map(dataUrl) }) }),
    redirect: "error",
    signal,
  });
  // Only the submit's status is passed on: 401/402/403/429 tell the caller that nothing was started.
  if (!submitted.ok) return refused(submitted.status, await refusalReason(submitted));
  const job = imageSubmittedSchema.parse(await submitted.json());
  for (;;) {
    const polled = await fetchImpl(`${GENSUITE_API}/images/${job.jobId}`, { headers: bearer(key), redirect: "error", signal });
    // A poll that hits the per-minute limit says nothing about the job.
    if (polled.status !== 429) {
      if (!polled.ok) return refused(502);
      const state = imageJobSchema.parse(await polled.json());
      if (state.status === "failed" || state.status === "cancelled") return refused(502);
      if (state.status === "done") {
        const link = state.generation?.imageUrls[0];
        if (!link) return refused(502);
        const file = await download(fetchImpl, link, signal);
        if (!file.ok) return refused(502);
        return Response.json({ data: [{ b64_json: (await boundedBytes(file, init.maxBytes)).toString("base64") }] });
      }
    }
    await sleep(pollMs, undefined, { signal });
  }
}

export type GensuiteVideoModel = "veo3" | "muse";

export interface GensuiteVideoRequest {
  prompt: string;
  model: GensuiteVideoModel;
  aspect: "16:9" | "9:16";
  durationSeconds: number;
  /** Veo 3 only. */
  startImage?: GensuiteImage;
  /** Veo 3 only, and only with `startImage`. */
  endImage?: GensuiteImage;
  references?: readonly GensuiteImage[];
}

/** Starts one video and answers its job id. The API has no idempotency for videos: never retry this on your own. */
export async function submitGensuiteVideo(fetchImpl: typeof fetch, key: string, request: GensuiteVideoRequest, signal: AbortSignal): Promise<string> {
  const response = await fetchImpl(`${GENSUITE_API}/videos`, {
    method: "POST",
    headers: bearer(key),
    body: JSON.stringify({
      videoModel: request.model,
      prompt: request.prompt,
      ratio: request.aspect === "9:16" ? "VIDEO_ASPECT_RATIO_PORTRAIT" : "VIDEO_ASPECT_RATIO_LANDSCAPE",
      durationSeconds: request.durationSeconds,
      outputCount: 1,
      ...(request.startImage && { startImageUrl: dataUrl(request.startImage) }),
      ...(request.endImage && { endImageUrl: dataUrl(request.endImage) }),
      ...(request.references?.length && { referenceImageUrls: request.references.map(dataUrl) }),
    }),
    redirect: "error",
    signal,
  });
  if (!response.ok) {
    const reason = await refusalReason(response);
    throw Object.assign(new Error(`Gensuite refused the video (HTTP ${response.status}${reason ? `: ${reason}` : ""})`), { status: response.status });
  }
  return videoSubmittedSchema.parse(await response.json()).items[0]!.id;
}

export type GensuiteVideoResult =
  | { state: "done"; bytes: Buffer }
  | { state: "failed" }
  /** Still rendering when `waitMs` ran out; the same job id can be waited on again. */
  | { state: "pending" };

export async function awaitGensuiteVideo(
  fetchImpl: typeof fetch,
  key: string,
  id: string,
  options: { waitMs: number; maxBytes: number; signal: AbortSignal; pollMs?: number },
): Promise<GensuiteVideoResult> {
  const { signal, pollMs = VIDEO_POLL_MS } = options;
  const deadline = Date.now() + options.waitMs;
  for (;;) {
    const polled = await fetchImpl(`${GENSUITE_API}/videos/${jobId.parse(id)}`, { headers: bearer(key), redirect: "error", signal });
    if (polled.ok) {
      const job = videoJobSchema.parse(await polled.json());
      if (job.status === "failed" || job.status === "cancelled") return { state: "failed" };
      if (job.status === "success" && job.downloadUrl) {
        const file = await download(fetchImpl, job.downloadUrl, signal);
        if (!file.ok) throw new Error(`The video is made but its download failed (HTTP ${file.status})`);
        return { state: "done", bytes: await boundedBytes(file, options.maxBytes) };
      }
    } else {
      await polled.body?.cancel().catch(() => undefined);
      if (polled.status !== 429 && polled.status < 500) throw new Error(`Gensuite could not report on the video (HTTP ${polled.status})`);
    }
    if (Date.now() >= deadline) return { state: "pending" };
    await sleep(pollMs, undefined, { signal });
  }
}
