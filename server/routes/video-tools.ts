import type { ServerResponse } from "node:http";
import { z } from "zod";

import { FILE_MAX_BYTES } from "../attachments.ts";
import { VIDEO_PROMPT_MAX_CHARS } from "../drivers/agents-video-tools.ts";
import { awaitGensuiteVideo, submitGensuiteVideo, type GensuiteVideoRequest } from "../gensuite.ts";
import type { json } from "../harness/http.ts";
import { createImageDailyCap, type ImageDailyCap } from "../image-daily-cap.ts";
import type { ImageCredentials } from "../image-generation.ts";
import { readReferenceImage, readReferenceImages, type ReferenceSources } from "../reference-images.ts";
import { PASS } from "./table.ts";

export const VIDEO_DAILY_CAP = 10;
export const VIDEO_DAY_FILE = "video-generation-day.json";
/** One call waits this long, then hands back the job id; engines cut a tool call off at about 16 minutes. */
export const VIDEO_WAIT_MS = 8 * 60_000;

export const VIDEO_MESSAGES = {
  notSetUp: "Video generation isn't set up on this computer. Ask the person to add a Gensuite API key in Settings → AI → Images (shown in Advanced mode).",
  noTurn: "This turn has not started yet or already ended, so the video could not be attached.",
  notPerson: "Videos are made only for a person's own message in a chat. This turn was started another way, so no video was made. Tell the person they can ask for the video in a chat.",
  onePerTurn: "This turn already started a video. Wait for it with its jobId, or send what you have.",
  unknownJob: "That jobId is not a video this conversation started.",
  dailyCap: (cap: number) => `Bots on this computer have made ${cap} videos today, the most allowed in one day, so no video was made. Tell the person it starts again after midnight.`,
  pending: (id: string) => `The video is still rendering. Call generate_video again with only {"jobId":"${id}"} to keep waiting.`,
  failed: "Gensuite could not make this video. Its credits are refunded.",
  done: "Video made by Gensuite. It will be attached to this turn's reply when the turn ends.",
} as const;

const newVideoSchema = z.object({
  prompt: z.string().trim().min(1).max(VIDEO_PROMPT_MAX_CHARS),
  aspect: z.enum(["16:9", "9:16"]).default("16:9"),
  model: z.enum(["muse", "veo3"]).default("muse"),
  durationSeconds: z.number().int().optional(),
  startImage: z.string().trim().min(1).max(1000).optional(),
  endImage: z.string().trim().min(1).max(1000).optional(),
  referenceImages: z.array(z.string().trim().min(1).max(1000)).min(1).max(3).optional(),
});

/** Which pictures the API takes together, in words a bot can act on; null when the request is fine. */
function pictureProblem(video: z.output<typeof newVideoSchema>, duration: number): string | null {
  const { model, startImage, endImage, referenceImages } = video;
  if (model === "muse" && (startImage || endImage)) return "muse takes referenceImages, not startImage or endImage.";
  if (endImage && !startImage) return "endImage needs a startImage.";
  if (referenceImages && startImage) return "Use either referenceImages or startImage and endImage, not both.";
  if (referenceImages && model === "veo3" && duration !== 8) return "veo3 with referenceImages makes 8 second videos only.";
  return null;
}
const resumeSchema = z.object({ jobId: z.string().regex(/^[\w-]{1,100}$/) });
const DURATIONS = { veo3: [4, 6, 8], muse: [10, 20, 30, 60] } as const;
const DEFAULT_DURATION = { veo3: 8, muse: 10 } as const;

export interface VideoTurnStore {
  liveTurn: (threadId: string) => string | undefined;
  key: (threadId: string, turnId: string) => string;
  park: (key: string, video: Buffer) => Promise<void>;
}

export interface VideoRouteContext {
  method: string;
  path: string;
  res: ServerResponse;
  json: typeof json;
  readBody: () => Promise<unknown>;
  threadId: string;
  requireActive: () => void;
  personTurn: boolean;
  references?: ReferenceSources;
}

type Outcome = { status: number; body: { text: string } | { error: string } };
const refuse = (status: number, error: string): Outcome => ({ status, body: { error } });

export function createVideoToolRoutes(deps: VideoTurnStore & {
  config: () => ImageCredentials;
  dataDir: string;
  fetchImpl?: typeof fetch;
  daily?: ImageDailyCap;
  waitMs?: number;
  pollMs?: number;
}) {
  const daily = deps.daily ?? createImageDailyCap(deps.dataDir, { cap: VIDEO_DAILY_CAP, file: VIDEO_DAY_FILE });
  // Which conversation started each unfinished job: the only one that may collect it.
  const jobs = new Map<string, string>();
  const startedTurns = new Set<string>();

  async function run(raw: unknown, ctx: VideoRouteContext, signal: AbortSignal): Promise<Outcome> {
    ctx.requireActive();
    if (!ctx.personTurn) return refuse(403, VIDEO_MESSAGES.notPerson);
    const apiKey = deps.config().imageGen?.gensuiteKey?.trim();
    if (!apiKey) return refuse(409, VIDEO_MESSAGES.notSetUp);
    const turnId = deps.liveTurn(ctx.threadId);
    if (!turnId) return refuse(409, VIDEO_MESSAGES.noTurn);
    const turnKey = deps.key(ctx.threadId, turnId);
    const fetchImpl = deps.fetchImpl ?? fetch;

    const resume = resumeSchema.safeParse(raw);
    let jobId: string;
    if (resume.success) {
      jobId = resume.data.jobId;
      if (jobs.get(jobId) !== ctx.threadId) return refuse(404, VIDEO_MESSAGES.unknownJob);
    } else {
      const parsed = newVideoSchema.safeParse(raw);
      const duration = parsed.success ? parsed.data.durationSeconds ?? DEFAULT_DURATION[parsed.data.model] : 0;
      if (!parsed.success || !(DURATIONS[parsed.data.model] as readonly number[]).includes(duration)) {
        return refuse(400, `generate_video takes a prompt (1 to ${VIDEO_PROMPT_MAX_CHARS} characters), an optional aspect (16:9 or 9:16), model (veo3 or muse), durationSeconds (veo3: 4, 6, 8; muse: 10, 20, 30, 60), startImage, endImage and up to 3 referenceImages.`);
      }
      const problem = pictureProblem(parsed.data, duration);
      if (problem) return refuse(400, problem);
      if (startedTurns.has(turnKey)) return refuse(429, VIDEO_MESSAGES.onePerTurn);
      const { startImage, endImage, referenceImages, ...video } = parsed.data;
      const pictures: Partial<Pick<GensuiteVideoRequest, "startImage" | "endImage" | "references">> = {};
      if (startImage || referenceImages) {
        if (!ctx.references) return refuse(400, "Images cannot be read here.");
        for (const [name, reference] of [["startImage", startImage], ["endImage", endImage]] as const) {
          if (!reference) continue;
          const read = await readReferenceImage(reference, ctx.references);
          if (typeof read === "string") return refuse(400, read);
          pictures[name] = read;
        }
        if (referenceImages) {
          const read = await readReferenceImages(referenceImages, ctx.references);
          if (typeof read === "string") return refuse(400, read);
          pictures.references = read;
        }
      }
      if (!daily.reserve()) return refuse(429, VIDEO_MESSAGES.dailyCap(daily.cap));
      startedTurns.add(turnKey);
      let submitted = false;
      try {
        jobId = await submitGensuiteVideo(fetchImpl, apiKey, { ...video, ...pictures, durationSeconds: duration }, signal);
        submitted = true;
      } catch (error) {
        startedTurns.delete(turnKey);
        throw error;
      } finally {
        daily.settle(submitted);
      }
      jobs.set(jobId, ctx.threadId);
    }

    const result = await awaitGensuiteVideo(fetchImpl, apiKey, jobId, { waitMs: deps.waitMs ?? VIDEO_WAIT_MS, maxBytes: FILE_MAX_BYTES, pollMs: deps.pollMs, signal });
    if (result.state === "pending") return { status: 202, body: { text: VIDEO_MESSAGES.pending(jobId) } };
    jobs.delete(jobId);
    if (result.state === "failed") return refuse(502, VIDEO_MESSAGES.failed);
    ctx.requireActive();
    if (deps.liveTurn(ctx.threadId) !== turnId) return refuse(409, VIDEO_MESSAGES.noTurn);
    await deps.park(turnKey, result.bytes);
    return { status: 201, body: { text: VIDEO_MESSAGES.done } };
  }

  return {
    async internal(ctx: VideoRouteContext): Promise<typeof PASS | void> {
      if (ctx.method !== "POST" || ctx.path !== "/api/internal/videos/generate") return PASS;
      const call = new AbortController();
      ctx.res.once("close", () => { if (!ctx.res.writableEnded) call.abort(); });
      let outcome: Outcome;
      try {
        outcome = await run(await ctx.readBody(), ctx, call.signal);
      } catch (error) {
        // The message is ours or a parse error: an upstream body, which can repeat the key or a signed link, never gets here.
        const status = (error as { status?: unknown } | null)?.status;
        outcome = refuse(typeof status === "number" ? status : 502, error instanceof Error ? error.message.slice(0, 300) : "The video was not generated.");
      }
      ctx.json(ctx.res, outcome.status, outcome.body);
    },
  };
}
