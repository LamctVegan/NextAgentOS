import { describe, expect, it } from "vitest";
import { createPadletClient, padletApiUrl, PADLET_API } from "./padlet.ts";
import { createPadletInternalRoutes, padletClientFor } from "./routes/padlet.ts";
import { PASS } from "./routes/table.ts";

interface Sent { url: string; method?: string; headers: Record<string, string>; body?: any }

function fake(status: number, answer: unknown) {
  const sent: Sent[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    sent.push({ url, method: init.method, headers: init.headers as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : undefined });
    return new Response(JSON.stringify(answer), { status });
  }) as unknown as typeof globalThis.fetch;
  return { sent, client: createPadletClient({ key: "test-key", fetch }) };
}

async function route(input: unknown, client: ReturnType<typeof createPadletClient> | null) {
  let answered: { status: number; body: any } | undefined;
  const handled = await createPadletInternalRoutes({ client: () => client })({
    method: "POST", path: "/api/internal/padlet", res: {} as never, botId: "bot", threadId: "thread",
    json: ((_res: unknown, status: number, body: unknown) => { answered = { status, body }; }) as never,
    readBody: async () => input,
  } as never);
  return { handled, ...answered! };
}

describe("Padlet API", () => {
  it("adds a post with the key in X-Api-Key and a JSON:API body", async () => {
    const { sent, client } = fake(201, { data: { id: "post_1", attributes: { webUrl: { live: "https://padlet.com/x" } } } });
    expect(await client.addPost("boardid123456789", { subject: "Doanh thu", link: "https://example.com", color: "green", sectionId: "sec_1" })).toEqual({ id: "post_1", url: "https://padlet.com/x" });
    expect(sent[0]).toMatchObject({
      url: `${PADLET_API}/v1/boards/boardid123456789/posts`, method: "POST",
      headers: { "X-Api-Key": "test-key", "Content-Type": "application/vnd.api+json" },
      body: { data: { type: "post", attributes: { content: { subject: "Doanh thu", attachment: { url: "https://example.com" } }, color: "green" }, relationships: { section: { data: { id: "sec_1" } } } } },
    });
  });

  it("lists the person's boards", async () => {
    const { sent, client } = fake(200, { data: { attributes: { displayName: "Lam" } }, included: [{ id: "b1", type: "board", attributes: { title: "Dashboard", webUrl: { live: "https://padlet.com/b1" } } }, { id: "o1", type: "organization" }] });
    expect(await client.listBoards()).toEqual({ user: "Lam", boards: [{ id: "b1", title: "Dashboard", url: "https://padlet.com/b1" }] });
    expect(sent[0]!.url).toBe(`${PADLET_API}/v1/me?include=boards`);
  });

  it("escapes a comment into HTML", async () => {
    const { sent, client } = fake(201, { data: { id: "comment_1" } });
    await client.addComment("post_1", "<b> & \nline");
    expect(sent[0]!.body.data.attributes.htmlContent).toBe("&lt;b&gt; &amp; <br>line");
  });

  it("takes a board's link, and refuses an id that would change the request path", async () => {
    const { sent, client } = fake(200, { data: { id: "abc", attributes: {} } });
    expect((await route({ action: "read_board", boardId: "https://padlet.com/lam/dashboard-ban-hang-a1b2c3d4e5f6g7h8" }, client)).status).toBe(200);
    expect(sent[0]!.url).toBe(`${PADLET_API}/v1/boards/a1b2c3d4e5f6g7h8?include=posts,sections`);
    for (const boardId of ["../me", "a/b", "x?include=all", "https://evil.test/a1b2c3d4e5f6g7h8"]) {
      expect((await route({ action: "read_board", boardId }, client)).status, boardId).toBe(400);
    }
    expect(sent).toHaveLength(1);
  });

  it("explains a refused key without answering 401, which means an expired capability", async () => {
    const { client } = fake(401, { errors: [{ status: "401", code: "INVALID_API_KEY" }] });
    const answer = await route({ action: "list_boards" }, client);
    expect(answer.status).toBe(403);
    expect(answer.body.error).toContain("rejected the API key");
    expect(answer.body.error).not.toContain("test-key");
  });

  it("is refused without a key and leaves other paths alone", async () => {
    expect((await route({ action: "list_boards" }, null)).status).toBe(403);
    expect(padletClientFor("  ", PADLET_API)).toBeNull();
    expect(await createPadletInternalRoutes({ client: () => null })({ method: "POST", path: "/api/internal/x/search" } as never)).toBe(PASS);
  });

  it("sends the key nowhere but Padlet or a test server on this computer", () => {
    expect(padletApiUrl("http://127.0.0.1:4000")).toBe("http://127.0.0.1:4000");
    for (const url of [undefined, "https://evil.test", "http://127.0.0.1.evil.test:80", "http://127.0.0.1:4000@evil.test"]) expect(padletApiUrl(url)).toBe(PADLET_API);
  });
});
