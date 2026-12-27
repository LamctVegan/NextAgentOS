import type { ToolCallContext, ToolCallResult } from "./agents-call.ts";
import type { Json } from "./agents-client.ts";

export const VIDEO_PROMPT_MAX_CHARS = 5000;
export const VIDEO_TOOL_NAMES: ReadonlySet<string> = new Set(["generate_video"]);

export async function callVideoTool(args: Json, context: ToolCallContext): Promise<ToolCallResult> {
  const { ok, body } = await context.client.apiResponse("/api/internal/videos/generate", {
    method: "POST",
    body: JSON.stringify({ fromBotId: context.botId, fromThreadId: context.threadId, ...args }),
  });
  return ok ? { text: String(body.text ?? "") } : { text: String(body.error ?? "The video was not generated."), isError: true };
}

export const VIDEO_TOOL_DEFINITIONS = [
  {
    name: "generate_video",
    description:
      "Create one video from a text description with the person's Gensuite or Token Codex account; it is attached to your reply when the turn ends, so do not describe or link it again. Each video costs the person many credits: make one only when they asked for a video. Rendering takes minutes. If the answer gives a jobId because it is not ready, call again with only that jobId to keep waiting; never start a second video for the same request.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        prompt: { type: "string", minLength: 1, maxLength: VIDEO_PROMPT_MAX_CHARS, description: "What happens in the video, in English: subject, action, camera, setting. When people speak among others, give each line in the person's language with its seconds, one speaker at a time, and state that only the speaker's lips move: everyone else keeps their mouth closed, never mouths along, and reacts with eyes, nods and closed-lip smiles. Required unless jobId is given." },
        aspect: { type: "string", enum: ["16:9", "9:16", "1:1", "21:9", "4:3", "3:4"], description: "Shape; 16:9 when omitted. Shapes other than 16:9 and 9:16 need muse-video-2." },
        model: { type: "string", enum: ["muse", "veo3", "muse-video-2", "muse-2", "muse-video"], description: "Leave out unless the person names one: the app then uses Gensuite muse for 10 seconds with up to 5 pictures, Gensuite muse-2 (Muse 2 Max) for other lengths or more pictures, and falls back to Token Codex by itself. Gensuite is the main service, also for muse-2; Token Codex is the backup, so never describe Gensuite as the backup. muse follows pictures given as referenceImages. veo3 takes a first and last frame. muse-2 costs twice as much as muse. muse-video is Gensuite's Muse 2 Standard, 4 to 10 seconds with up to 5 pictures and the cheapest of the three: use it when the person asks for Standard or the cheaper one. muse-video-2 is Token Codex's only model, so it also stands in for muse and muse-2. Every muse model takes referenceImages but no startImage or endImage." },
        service: { type: "string", enum: ["tokencodex"], description: "Only when the person asks for Token Codex by name: skips Gensuite. Not with veo3, startImage or endImage." },
        durationSeconds: { type: "integer", minimum: 4, maximum: 30, description: "10 when omitted. muse makes 10 only on Gensuite; muse-2 and muse-video-2 take 4 to 30, muse-video 4 to 10. veo3 takes 4, 6 or 8 (8 when omitted), and longer ones cost several times more: only when the person asked for that length." },
        startImage: { type: "string", maxLength: 1000, description: "veo3 only. The first frame: a path in your working folder, attached:N (Nth image of the person's latest message with images) or made:N (Nth image you made most recently)." },
        endImage: { type: "string", maxLength: 1000, description: "veo3 only, with startImage. The last frame, named the same way." },
        referenceImages: { type: "array", maxItems: 20, items: { type: "string", maxLength: 1000 }, description: "Pictures to follow, named the same way. Up to 20 (muse and muse-video: 5; veo3: 3), so give every picture the person sent; more than 5 are made by muse-2 or Token Codex. In the prompt call them @Image1, @Image2 and so on, in the order listed here, and say what each one is. Not with startImage; veo3 then makes 8 seconds." },
        jobId: { type: "string", maxLength: 100, description: "A video this conversation already started." },
      },
    },
  },
];
