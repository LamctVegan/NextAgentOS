import { describe, expect, it } from "vitest";
import { createTikTodayInternalRoutes } from "./routes/tiktoday.ts";
import { createTikTodayClient, tiktodayApiUrl, TIKTODAY_API, vietnamMidnight } from "./tiktoday.ts";

const ORDER = {
  id: "1", status: "COMPLETED", create_time: 1_796_000_000, buyer_message: "call me", user_id: "buyer-9",
  recipient_address: { name: "Buyer Name", phone_number: "0900000000", full_address: "1 Street" },
  payment: { total_amount: "150000", currency: "VND" }, line_items: [{ product_name: "Kính", sale_price: "150000" }],
};

function fake(...answers: Array<[number, unknown]>) {
  const sent: Array<{ url: string; method?: string; headers: Record<string, string>; body?: any }> = [];
  const fetch = (async (url: string, init: RequestInit) => {
    sent.push({ url, method: init.method, headers: init.headers as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : undefined });
    const [status, answer] = answers[Math.min(sent.length, answers.length) - 1]!;
    return new Response(JSON.stringify(answer), { status });
  }) as unknown as typeof globalThis.fetch;
  return { sent, client: createTikTodayClient({ key: "ttk_live_test", fetch }) };
}

const page = (orders: unknown[], next = ""): [number, unknown] => [200, { code: "OK", data: { total_count: orders.length, next_page_token: next, orders } }];

describe("TikToday API", () => {
  it("never passes buyer data on", async () => {
    const { client } = fake(page([ORDER]));
    const text = JSON.stringify(await client.orders("7", {}));
    for (const secret of ["Buyer Name", "0900000000", "1 Street", "call me", "buyer-9"]) expect(text).not.toContain(secret);
    expect(text).toContain("150000");
  });

  it("adds up every page of the days asked for, in Vietnam time, leaving out cancelled and unpaid orders", async () => {
    const { sent, client } = fake(page([ORDER, { ...ORDER, status: "CANCELLED" }], "p2"), page([{ ...ORDER, status: "DELIVERED" }, { ...ORDER, status: "UNPAID" }]));
    const totals = await client.orderTotals("7", "2026-12-01", "2026-12-02");
    expect(totals).toMatchObject({ ordersCounted: 4, currency: "VND", paidAndNotCancelled: { orders: 2, orderValue: 300000 } });
    expect(totals).not.toHaveProperty("incomplete");
    expect(sent[0]).toMatchObject({ method: "POST", headers: { Authorization: "Bearer ttk_live_test" }, body: { create_time_ge: vietnamMidnight("2026-12-01"), create_time_lt: vietnamMidnight("2026-12-03") } });
    expect(new Date(vietnamMidnight("2026-12-01") * 1000).toISOString()).toBe("2026-11-30T17:00:00.000Z");
    expect(sent[1]!.url).toBe(`${TIKTODAY_API}/shop/v1/shops/7/orders/search?page_size=100&page_token=p2`);
  });

  it("says when there were more orders than it counted", async () => {
    const { sent, client } = fake(page([ORDER], "again"));
    expect(await client.orderTotals("7", "2026-12-01", "2026-12-01")).toHaveProperty("incomplete");
    expect(sent).toHaveLength(20);
  });

  it("explains refusals without answering 401, and takes only numeric ids", async () => {
    let answered: { status: number; body: any } | undefined;
    const ask = async (input: unknown, client: ReturnType<typeof createTikTodayClient>) => {
      await createTikTodayInternalRoutes({ client: () => client })({ method: "POST", path: "/api/internal/tiktoday", res: {}, botId: "bot", readBody: async () => input,
        json: (_res: unknown, status: number, body: unknown) => { answered = { status, body }; } } as never);
      return answered!;
    };
    const bad = fake([401, { code: "UNAUTHENTICATED" }]);
    expect(await ask({ action: "shops" }, bad.client)).toMatchObject({ status: 403, body: { error: expect.stringContaining("rejected the API key") } });
    const free = fake([403, { code: "PERMISSION_DENIED", data: { reason: "paid_plan_required" } }]);
    expect((await ask({ action: "shops" }, free.client)).body.error).toContain("paid plan");
    const none = fake(page([]));
    expect((await ask({ action: "orders", shopId: "7/../../links" }, none.client)).status).toBe(400);
    expect((await ask({ action: "unlink", shopId: "7" }, none.client)).status).toBe(400);
    expect(none.sent).toHaveLength(0);
  });

  it("sends the key nowhere but TikToday or a test server on this computer", () => {
    expect(tiktodayApiUrl("http://127.0.0.1:4000")).toBe("http://127.0.0.1:4000");
    expect(tiktodayApiUrl("https://evil.test")).toBe(TIKTODAY_API);
  });
});
