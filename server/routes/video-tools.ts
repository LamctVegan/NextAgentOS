import type { ServerResponse } from "node:http";
import { z } from "zod";

import { FILE_MAX_BYTES } from "../attachments.ts";
import { VIDEO_PROMPT_MAX_CHARS } from "../drivers/agents-video-tools.ts";
import { awaitGensuiteVideo, submitGensuiteVideo, type GensuiteVideoModel, type GensuiteVideoRequest } from "../gensuite.ts";
import type { json } from "../harness/http.ts";
import { createImageDailyCap, type ImageDailyCap } from "../image-daily-cap.ts";
import { NOT_STARTED_STATUSES, type ImageCredentials } from "../image-generation.ts";
import { readReferenceImage, readReferenceImages, type ReferenceSources } from "../reference-images.ts";
import { awaitTokenCodexVideo, submitTokenCodexVideo, TOKENCODEX_MAX_REFERENCES, uploadTokenCodexImage, type TokenCodexVideoRequest } from "../tokencodex.ts";
import { PASS } from "./table.ts";

export const VIDEO_DAILY_CAP = 10;
export const VIDEO_DAY_FILE = "video-generation-day.json";
/** One call waits this long, then hands back the job id; engines cut a tool call off at about 16 minutes. */
export const VIDEO_WAIT_MS = 8 * 60_000;

export const VIDEO_MESSAGES = {
  notSetUp: "Video generation isn't set up on this computer. Ask the person to add a Gensuite or Token Codex API key in Settings → AI → Images (shown in Advanced mode).",
  noTurn: "This turn has not started yet or already ended, so the video could not be attached.",
  notPerson: "Videos are made only for a person's own message in a chat. This turn was started another way, so no video was made. Tell the person they can ask for the video in a chat.",
  onePerTurn: "This turn already started a video. Wait for it with its jobId, or send what you have.",
  unknownJob: "That jobId is not a video this conversation started.",
  dailyCap: (cap: number) => `Bots on this computer have made ${cap} videos today, the most allowed in one day, so no video was made. Tell the person it starts again after midnight.`,
  pending: (id: string) => `The video is still rendering. Call generate_video again with only {"jobId":"${id}"} to keep waiting.`,
  noFrames: "Token Codex takes referenceImages, not startImage or endImage.",
  failed: (service: string) => `${service} could not make this video. Its credits are refunded.`,
  done: (service: string) => `Video made by ${service}. It will be attached to this turn's reply when the turn ends.`,
  backup: (reason: string) => ` The backup service made it because the first one did not start: ${reason}. Tell the person.`,
} as const;

const newVideoSchema = z.object({
  prompt: z.string().trim().min(1).max(VIDEO_PROMPT_MAX_CHARS),
  aspect: z.enum(["16:9", "9:16", "1:1", "21:9", "4:3", "3:4"]).default("16:9"),
  model: z.enum(["muse", "veo3", "muse-video-2", "muse-2", "muse-video"]).optional(),
  durationSeconds: z.number().int().optional(),
  startImage: z.string().trim().min(1).max(1000).optional(),
  endImage: z.string().trim().min(1).max(1000).optional(),
  referenceImages: z.array(z.string().trim().min(1).max(1000)).min(1).max(TOKENCODEX_MAX_REFERENCES).optional(),
  service: z.enum(["tokencodex"]).optional(),
});

/** Which pictures the API takes together, in words a bot can act on; null when the request is fine. */
function pictureProblem(video: z.output<typeof newVideoSchema>, model: GensuiteVideoModel, duration: number): string | null {
  const { startImage, endImage, referenceImages } = video;
  if (model !== "veo3" && (startImage || endImage)) return `${model} takes referenceImages, not startImage or endImage.`;
  if (endImage && !startImage) return "endImage needs a startImage.";
  if (referenceImages && startImage) return "Use either referenceImages or startImage and endImage, not both.";
  if (referenceImages && model === "veo3" && duration !== 8) return "veo3 with referenceImages makes 8 second videos only.";
  return null;
}
const resumeSchema = z.object({ jobId: z.string().regex(/^[\w-]{1,100}$/) });
const DURATIONS: Record<GensuiteVideoModel, readonly number[]> = { veo3: [4, 6, 8], muse: [10], "muse-2": Array.from({ length: 27 }, (_, i) => i + 4), "muse-video": [4, 5, 6, 7, 8, 9, 10] };
const DEFAULT_DURATION: Record<GensuiteVideoModel, number> = { veo3: 8, muse: 10, "muse-2": 10, "muse-video": 10 };
const GENSUITE_MAX_REFERENCES: Record<GensuiteVideoModel, number> = { veo3: 3, muse: 5, "muse-2": 20, "muse-video": 5 };
// Gensuite has refused muse-2 above five pictures although it now lists twenty, so such a refusal may use the backup.
const GENSUITE_PROVEN_MAX_REFERENCES = 5;
const SERVICE = { gensuite: "Gensuite", tokencodex: "Token Codex" } as const;

type Service = keyof typeof SERVICE;
interface VideoJob { threadId: string; service: Service; note: string }

/** What each service would be asked for, or null when that service cannot make this video. */
function plan(video: z.output<typeof newVideoSchema>) {
  const { model, aspect, durationSeconds } = video;
  const frames = Boolean(video.startImage || video.endImage);
  const wide = aspect !== "16:9" && aspect !== "9:16";

  let gensuite: { model: GensuiteVideoModel; aspect: "16:9" | "9:16"; durationSeconds: number } | null = null;
  if (video.service !== "tokencodex" && model !== "muse-video-2" && !wide) {
    // muse makes 10 seconds and five pictures at most; muse-2 does the rest at twice the price.
    const fitsMuse = (durationSeconds ?? 10) === 10 && (video.referenceImages?.length ?? 0) <= GENSUITE_MAX_REFERENCES.muse;
    const own = model ?? (fitsMuse ? "muse" : "muse-2");
    const duration = durationSeconds ?? DEFAULT_DURATION[own];
    if (DURATIONS[own].includes(duration) && (video.referenceImages?.length ?? 0) <= GENSUITE_MAX_REFERENCES[own]) gensuite = { model: own, aspect: aspect as "16:9" | "9:16", durationSeconds: duration };
  }

  let tokencodex: Omit<TokenCodexVideoRequest, "prompt"> | null = null;
  const duration = durationSeconds ?? 10;
  if (model !== "veo3" && !frames && duration >= 4 && duration <= 30) {
    tokencodex = { model: "muse-video-2", aspect, durationSeconds: duration };
  }
  return { gensuite, tokencodex, frames };
}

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
  const jobs = new Map<string, VideoJob>();
  const startedTurns = new Set<string>();

  async function run(raw: unknown, ctx: VideoRouteContext, signal: AbortSignal): Promise<Outcome> {
    ctx.requireActive();
    if (!ctx.personTurn) return refuse(403, VIDEO_MESSAGES.notPerson);
    const keys: Record<Service, string | undefined> = {
      gensuite: deps.config().imageGen?.gensuiteKey?.trim(),
      tokencodex: deps.config().imageGen?.tokencodexKey?.trim(),
    };
    if (!keys.gensuite && !keys.tokencodex) return refuse(409, VIDEO_MESSAGES.notSetUp);
    const turnId = deps.liveTurn(ctx.threadId);
    if (!turnId) return refuse(409, VIDEO_MESSAGES.noTurn);
    const turnKey = deps.key(ctx.threadId, turnId);
    const fetchImpl = deps.fetchImpl ?? fetch;

    const resume = resumeSchema.safeParse(raw);
    let jobId: string;
    let job: VideoJob;
    if (resume.success) {
      jobId = resume.data.jobId;
      const known = jobs.get(jobId);
      if (known?.threadId !== ctx.threadId) return refuse(404, VIDEO_MESSAGES.unknownJob);
      job = known;
    } else {
      const parsed = newVideoSchema.safeParse(raw);
      const shape = `generate_video takes a prompt (1 to ${VIDEO_PROMPT_MAX_CHARS} characters), an optional aspect (16:9 or 9:16; muse-video-2 also 1:1, 21:9, 4:3, 3:4), model (muse, muse-2, muse-video, veo3, muse-video-2), durationSeconds (veo3: 4, 6, 8; muse: 10; muse-video: 4 to 10; muse-2 and muse-video-2: 4 to 30), startImage, endImage, referenceImages (up to 20; muse and muse-video up to 5, veo3 up to 3) and service (tokencodex).`;
      if (!parsed.success) return refuse(400, shape);
      const planned = plan(parsed.data);
      const first = keys.gensuite ? planned.gensuite : null;
      const second = keys.tokencodex ? planned.tokencodex : null;
      if (!first && !second) {
        const asked = parsed.data.model;
        const onlyTokenCodex = asked === "muse-video-2" || parsed.data.service === "tokencodex";
        if (planned.frames && (onlyTokenCodex || !keys.gensuite)) return refuse(400, VIDEO_MESSAGES.noFrames);
        const manyPictures = (parsed.data.referenceImages?.length ?? 0) > GENSUITE_MAX_REFERENCES.muse;
        const keyMissing = onlyTokenCodex || manyPictures ? !keys.tokencodex : asked !== undefined && !keys.gensuite;
        return keyMissing ? refuse(409, VIDEO_MESSAGES.notSetUp) : refuse(400, shape);
      }
      if (first) {
        const problem = pictureProblem(parsed.data, first.model, first.durationSeconds);
        if (problem) return refuse(400, problem);
      }
      if (startedTurns.has(turnKey)) return refuse(429, VIDEO_MESSAGES.onePerTurn);
      const { prompt, startImage, endImage, referenceImages } = parsed.data;
      const pictures: Partial<Pick<GensuiteVideoRequest, "startImage" | "endImage" | "references">> = {};
      if (startImage || endImage || referenceImages) {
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
        const backup = async (note: string) => {
          const images: string[] = [];
          for (const picture of pictures.references ?? []) images.push(await uploadTokenCodexImage(fetchImpl, keys.tokencodex!, picture, signal));
          return { id: await submitTokenCodexVideo(fetchImpl, keys.tokencodex!, { prompt, ...second!, images }, signal), service: "tokencodex" as const, note };
        };
        let started: { id: string; service: Service; note: string };
        if (!first) {
          started = await backup("");
        } else {
          try {
            started = { id: await submitGensuiteVideo(fetchImpl, keys.gensuite!, { prompt, ...first, ...pictures }, signal), service: "gensuite", note: "" };
          } catch (error) {
            // Only an answer that refused before any work may be retried elsewhere; anything else could bill twice.
            const status = (error as { status?: unknown } | null)?.status;
            if (!second || !(error instanceof Error) || typeof status !== "number") throw error;
            const tooMuch = (status === 400 || status === 413) && (pictures.references?.length ?? 0) > GENSUITE_PROVEN_MAX_REFERENCES;
            if (!tooMuch && !NOT_STARTED_STATUSES.has(status)) throw error;
            started = await backup(VIDEO_MESSAGES.backup(error.message));
          }
        }
        jobId = started.id;
        job = { threadId: ctx.threadId, service: started.service, note: started.note };
        submitted = true;
      } catch (error) {
        startedTurns.delete(turnKey);
        throw error;
      } finally {
        daily.settle(submitted);
      }
      jobs.set(jobId, job);
    }

    const key = keys[job.service];
    if (!key) return refuse(409, VIDEO_MESSAGES.notSetUp);
    const wait = job.service === "gensuite" ? awaitGensuiteVideo : awaitTokenCodexVideo;
    const result = await wait(fetchImpl, key, jobId, { waitMs: deps.waitMs ?? VIDEO_WAIT_MS, maxBytes: FILE_MAX_BYTES, pollMs: deps.pollMs, signal });
    if (result.state === "pending") return { status: 202, body: { text: VIDEO_MESSAGES.pending(jobId) } };
    jobs.delete(jobId);
    if (result.state === "failed") return refuse(502, VIDEO_MESSAGES.failed(SERVICE[job.service]));
    ctx.requireActive();
    if (deps.liveTurn(ctx.threadId) !== turnId) return refuse(409, VIDEO_MESSAGES.noTurn);
    await deps.park(turnKey, result.bytes);
    return { status: 201, body: { text: VIDEO_MESSAGES.done(SERVICE[job.service]) + job.note } };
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
