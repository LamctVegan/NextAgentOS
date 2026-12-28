// Padlet's public REST API (https://docs.padlet.dev, v1): JSON:API bodies and an X-Api-Key header. Keys come from a paid
// plan and reach only boards their owner administers. 250 requests a minute per IP.

import { testApiUrl } from "./test-api-url.ts";

export const PADLET_API = "https://api.padlet.dev";
export const PADLET_COLORS = ["red", "orange", "green", "blue", "purple"] as const;
const MEDIA_TYPE = "application/vnd.api+json";
const TIMEOUT_MS = 30_000;
const MAX_LISTED_POSTS = 100;
const MAX_LISTED_TEXT = 500;

export class PadletError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "PadletError";
    this.status = status;
  }
}

export interface PadletPost {
  subject?: string;
  body?: string;
  link?: string;
  color?: (typeof PADLET_COLORS)[number];
  sectionId?: string;
}

interface Resource { id?: string; type?: string; attributes?: Record<string, any>; relationships?: Record<string, any> }
interface Document { data?: Resource; included?: Resource[]; errors?: Array<{ code?: string; title?: string; detail?: string }> }

export const padletApiUrl = (override: string | undefined) => testApiUrl(override, PADLET_API);

function refusal(status: number, document: Document): string {
  const error = document.errors?.[0];
  if (error?.code === "INVALID_API_KEY") return "Padlet rejected the API key. The person can copy it again from padlet.com/dashboard/settings/developers into Settings → AI → Other services.";
  if (error?.code === "NOT_PAYING_USER") return "Padlet's API needs a paid Padlet plan.";
  if (status === 429) return "Padlet's limit of 250 requests a minute is used up. Wait a minute.";
  const said = [error?.title, error?.detail].filter(Boolean).join(": ");
  return `Padlet refused the request (${error?.code ?? status})${said ? `: ${said}` : ""}`;
}

const clip = (value: unknown) => typeof value === "string" && value.length > MAX_LISTED_TEXT ? `${value.slice(0, MAX_LISTED_TEXT)}…` : value || undefined;
const related = (resource: Resource, name: string): string | undefined => resource.relationships?.[name]?.data?.id;

function boardSummary(board: Resource) {
  return { id: board.id, title: board.attributes?.title, description: clip(board.attributes?.description), url: board.attributes?.webUrl?.live };
}

export function createPadletClient(options: { key: string; baseUrl?: string; fetch?: typeof fetch }) {
  const send = options.fetch ?? fetch;
  const call = async (path: string, body?: { type: string; attributes: Record<string, unknown>; relationships?: unknown }): Promise<Document> => {
    let response: Response;
    try {
      response = await send(`${options.baseUrl ?? PADLET_API}/v1${path}`, {
        method: body ? "POST" : "GET",
        headers: { "X-Api-Key": options.key, Accept: MEDIA_TYPE, ...(body ? { "Content-Type": MEDIA_TYPE } : {}) },
        ...(body ? { body: JSON.stringify({ data: body }) } : {}),
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new PadletError(502, body ? "Padlet did not answer. The change may or may not have been made: read the board before trying again." : "Padlet did not answer. Try again shortly.");
    }
    const document = (await response.json().catch(() => ({}))) as Document;
    if (!response.ok) throw new PadletError(response.status, refusal(response.status, document));
    return document;
  };

  return {
    async listBoards() {
      const document = await call("/me?include=boards");
      return { user: document.data?.attributes?.displayName, boards: (document.included ?? []).filter((item) => item.type === "board").map(boardSummary) };
    },
    async readBoard(boardId: string) {
      const document = await call(`/boards/${boardId}?include=posts,sections`);
      const included = document.included ?? [];
      const posts = included.filter((item) => item.type === "post");
      return {
        ...boardSummary(document.data ?? {}),
        sections: included.filter((item) => item.type === "section").map((item) => ({ id: item.id, title: item.attributes?.title })),
        postCount: posts.length,
        posts: posts.slice(-MAX_LISTED_POSTS).map((item) => ({
          id: item.id,
          sectionId: related(item, "section"),
          subject: clip(item.attributes?.content?.subject),
          body: clip(item.attributes?.content?.body),
          link: item.attributes?.content?.attachment?.url || undefined,
          color: item.attributes?.color || undefined,
        })),
      };
    },
    async addPost(boardId: string, post: PadletPost) {
      const document = await call(`/boards/${boardId}/posts`, {
        type: "post",
        attributes: {
          content: {
            ...(post.subject ? { subject: post.subject } : {}),
            ...(post.body ? { body: post.body } : {}),
            ...(post.link ? { attachment: { url: post.link } } : {}),
          },
          ...(post.color ? { color: post.color } : {}),
        },
        ...(post.sectionId ? { relationships: { section: { data: { id: post.sectionId } } } } : {}),
      });
      return { id: document.data?.id, url: document.data?.attributes?.webUrl?.live };
    },
    async addComment(postId: string, text: string) {
      const escaped = text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("\n", "<br>");
      const document = await call(`/posts/${postId}/comments`, { type: "comment", attributes: { htmlContent: escaped } });
      return { id: document.data?.id };
    },
    async react(postId: string, value: number) {
      const document = await call(`/posts/${postId}/reactions`, { type: "reaction", attributes: { value } });
      return { id: document.data?.id };
    },
    async readAttachment(postId: string) {
      return (await call(`/posts/${postId}/attachmentData`)).data?.attributes ?? {};
    },
    async createBoard(instructions: string, role: string) {
      const document = await call("/ai-recipe-boards", { type: "ai_recipe_board", attributes: { boardCreationInstructions: instructions, role } });
      const statusKey = String(document.data?.attributes?.statusUrl ?? "").split("/").pop();
      return { statusKey, next: "Padlet builds the board in 30 seconds to 3 minutes. Call board_status with this statusKey." };
    },
    async boardStatus(statusKey: string) {
      const attributes = (await call(`/ai-recipe-boards/status/${statusKey}`)).data?.attributes;
      return { status: attributes?.status, ...(attributes?.board ? { board: boardSummary(attributes.board) } : {}) };
    },
  };
}

export type PadletClient = ReturnType<typeof createPadletClient>;
