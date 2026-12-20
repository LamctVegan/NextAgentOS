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
      "Create one video from a text description with the person's Gensuite account; it is attached to your reply when the turn ends, so do not describe or link it again. Each video costs the person many credits: make one only when they asked for a video. Rendering takes minutes. If the answer gives a jobId because it is not ready, call again with only that jobId to keep waiting; never start a second video for the same request.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        prompt: { type: "string", minLength: 1, maxLength: VIDEO_PROMPT_MAX_CHARS, description: "What happens in the video, in English: subject, action, camera, setting. Required unless jobId is given." },
        aspect: { type: "string", enum: ["16:9", "9:16"], description: "Shape; 16:9 when omitted." },
        model: { type: "string", enum: ["muse", "veo3"], description: "muse when omitted; it follows pictures given as referenceImages. veo3 only when the person asks for it: it takes a first and last frame." },
        durationSeconds: { type: "integer", enum: [4, 6, 8, 10, 20, 30, 60], description: "muse takes 10, 20, 30 or 60 (10 when omitted). veo3 takes 4, 6 or 8 (8 when omitted), and longer ones cost several times more: only when the person asked for that length." },
        startImage: { type: "string", maxLength: 1000, description: "veo3 only. The first frame: a path in your working folder, attached:N (Nth image of the person's latest message with images) or made:N (Nth image you made most recently)." },
        endImage: { type: "string", maxLength: 1000, description: "veo3 only, with startImage. The last frame, named the same way." },
        referenceImages: { type: "array", maxItems: 3, items: { type: "string", maxLength: 1000 }, description: "Pictures to follow, named the same way. Not with startImage; veo3 then makes 8 seconds." },
        jobId: { type: "string", maxLength: 100, description: "A video this conversation already started." },
      },
    },
  },
];
