// The agents catalog's padlet tool, mounted only when the person saved a Padlet API key.
import type { ToolCallContext, ToolCallResult } from "./agents-call.ts";
import type { Json } from "./agents-client.ts";

export const PADLET_TOOL_NAMES: ReadonlySet<string> = new Set(["padlet"]);

export async function callPadletTool(args: Json, context: ToolCallContext): Promise<ToolCallResult> {
  const { ok, body } = await context.client.apiResponse("/api/internal/padlet", { method: "POST", body: JSON.stringify(args) });
  return ok ? { text: JSON.stringify(body) } : { text: String(body.error ?? "Padlet did not work. Try again shortly."), isError: true };
}

export const PADLET_TOOL_DEFINITIONS = [
  {
    name: "padlet",
    description:
      "Work with the person's Padlet boards through their API key, for example to keep a dashboard. list_boards, read_board (boardId or the board's link: sections and posts), add_post (boardId, with subject, body or link; optional sectionId and color), add_comment (postId, text), react (postId), read_attachment (postId: poll results), create_board (instructions describing the board; Padlet's AI builds it) then board_status (statusKey). Posts cannot be edited or deleted. Anyone who can open a board sees what you post.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        action: { type: "string", enum: ["list_boards", "read_board", "add_post", "add_comment", "react", "read_attachment", "create_board", "board_status"] },
        boardId: { type: "string", maxLength: 500 },
        sectionId: { type: "string", maxLength: 64 },
        postId: { type: "string", maxLength: 64 },
        subject: { type: "string", maxLength: 500 },
        body: { type: "string", maxLength: 10000 },
        link: { type: "string", maxLength: 2000 },
        color: { type: "string", enum: ["red", "orange", "green", "blue", "purple"] },
        text: { type: "string", maxLength: 2000 },
        value: { type: "integer", minimum: -1, maximum: 100, description: "react: 1 to like (the default); stars 0 to 5; vote 1 or -1." },
        instructions: { type: "string", maxLength: 2000 },
        role: { type: "string", maxLength: 100, description: "create_board: who the board is for." },
        statusKey: { type: "string", maxLength: 64 },
      },
      required: ["action"],
    },
  },
];
