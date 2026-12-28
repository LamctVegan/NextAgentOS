// The internal call behind the agents server's padlet tool. It runs inside index.ts's /api/internal/ block, after the
// capability bearer is checked, and re-checks the key and the bot's switch on every call.
import { z } from "zod";
import { createPadletClient, PADLET_COLORS, PadletError, type PadletClient } from "../padlet.ts";
import type { HelperToolContext } from "./helper-tools.ts";
import { PASS } from "./table.ts";

export interface PadletDeps {
  client: (botId: string) => PadletClient | null;
}

// Ids go into the request path, so nothing that could change the path is accepted.
const id = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, "must be an id from a padlet result");
const boardId = z.union([id, z.string().regex(/^https:\/\/padlet\.com\/[^?#]*[-/][A-Za-z0-9]{16,22}\/?$/).transform((url) => url.replace(/\/$/, "").split(/[-/]/).pop()!)]);
const body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("list_boards") }),
  z.object({ action: z.literal("read_board"), boardId }),
  z.object({
    action: z.literal("add_post"), boardId, sectionId: id.optional(), color: z.enum(PADLET_COLORS).optional(),
    subject: z.string().max(500).optional(), body: z.string().max(10_000).optional(), link: z.url({ protocol: /^https?$/ }).optional(),
  }),
  z.object({ action: z.literal("add_comment"), postId: id, text: z.string().trim().min(1).max(2000) }),
  z.object({ action: z.literal("react"), postId: id, value: z.number().int().min(-1).max(100).default(1) }),
  z.object({ action: z.literal("read_attachment"), postId: id }),
  z.object({ action: z.literal("create_board"), instructions: z.string().trim().min(1).max(2000), role: z.string().trim().min(1).max(100).default("business owner") }),
  z.object({ action: z.literal("board_status"), statusKey: id }),
]);

function run(client: PadletClient, input: z.infer<typeof body>) {
  switch (input.action) {
    case "list_boards": return client.listBoards();
    case "read_board": return client.readBoard(input.boardId);
    case "add_post": {
      if (!input.subject && !input.body && !input.link) throw new PadletError(400, "add_post needs a subject, a body or a link.");
      return client.addPost(input.boardId, input);
    }
    case "add_comment": return client.addComment(input.postId, input.text);
    case "react": return client.react(input.postId, input.value);
    case "read_attachment": return client.readAttachment(input.postId);
    case "create_board": return client.createBoard(input.instructions, input.role);
    case "board_status": return client.boardStatus(input.statusKey);
  }
}

export function createPadletInternalRoutes(deps: PadletDeps) {
  return async (ctx: HelperToolContext): Promise<typeof PASS | void> => {
    if (ctx.method !== "POST" || ctx.path !== "/api/internal/padlet") return PASS;
    const parsed = body.safeParse((await ctx.readBody()) ?? {});
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return ctx.json(ctx.res, 400, { error: `padlet: ${issue?.path.join(".") || "input"}: ${issue?.message ?? "invalid"}` });
    }
    const client = deps.client(ctx.botId);
    if (!client) return ctx.json(ctx.res, 403, { error: "Padlet is not available to this bot. The person can add a Padlet API key in Settings → AI → Other services." });
    try {
      return ctx.json(ctx.res, 200, await run(client, parsed.data));
    } catch (error) {
      if (!(error instanceof PadletError)) throw error;
      // 401 means an expired capability on internal routes.
      return ctx.json(ctx.res, error.status === 401 ? 403 : error.status, { error: error.message });
    }
  };
}

export function padletClientFor(key: string | undefined, apiUrl: string): PadletClient | null {
  return key?.trim() ? createPadletClient({ key: key.trim(), baseUrl: apiUrl }) : null;
}
