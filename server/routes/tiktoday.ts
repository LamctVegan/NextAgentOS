// The internal call behind the agents server's tiktok_shop tool. It runs inside index.ts's /api/internal/ block, after
// the capability bearer is checked, and re-checks the key and the bot's switch on every call. Nothing here changes the
// shop: the one POST besides order search asks for a link the owner has to approve.
import { z } from "zod";
import { createTikTodayClient, ORDER_STATUSES, TikTodayError, type TikTodayClient } from "../tiktoday.ts";
import type { HelperToolContext } from "./helper-tools.ts";
import { PASS } from "./table.ts";

export interface TikTodayDeps {
  client: (botId: string) => TikTodayClient | null;
}

// Ids go into the request path, so only digits are accepted.
const id = z.string().regex(/^\d{1,32}$/, "must be a numeric id from a tiktok_shop result");
const day = z.iso.date();
const pageToken = z.string().max(2000).optional();
const body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("shops") }),
  z.object({ action: z.literal("link_shop") }),
  z.object({ action: z.literal("orders"), shopId: id, from: day.optional(), to: day.optional(), status: z.enum(ORDER_STATUSES).optional(), pageSize: z.number().int().min(1).max(50).optional(), pageToken }),
  z.object({ action: z.literal("order"), shopId: id, orderIds: z.array(id).min(1).max(20) }),
  z.object({ action: z.literal("order_totals"), shopId: id, from: day, to: day }),
  z.object({ action: z.literal("performance"), shopId: id, from: day, to: day, daily: z.boolean().default(false) }),
  z.object({ action: z.literal("top_products"), shopId: id, from: day, to: day, pageSize: z.number().int().min(1).max(50).default(10) }),
  z.object({ action: z.literal("statements"), shopId: id, pageToken }),
  z.object({ action: z.literal("unsettled"), shopId: id, pageToken }),
  z.object({ action: z.literal("order_finance"), shopId: id, orderId: id }),
]);

function run(client: TikTodayClient, input: z.infer<typeof body>) {
  switch (input.action) {
    case "shops": return client.shops();
    case "link_shop": return client.linkShop();
    case "orders": return client.orders(input.shopId, input);
    case "order": return client.order(input.shopId, input.orderIds);
    case "order_totals": return client.orderTotals(input.shopId, input.from, input.to);
    case "performance": return client.performance(input.shopId, input.from, input.to, input.daily);
    case "top_products": return client.topProducts(input.shopId, input.from, input.to, input.pageSize);
    case "statements": return client.statements(input.shopId, input.pageToken);
    case "unsettled": return client.unsettled(input.shopId, input.pageToken);
    case "order_finance": return client.orderFinance(input.shopId, input.orderId);
  }
}

export function createTikTodayInternalRoutes(deps: TikTodayDeps) {
  return async (ctx: HelperToolContext): Promise<typeof PASS | void> => {
    if (ctx.method !== "POST" || ctx.path !== "/api/internal/tiktoday") return PASS;
    const parsed = body.safeParse((await ctx.readBody()) ?? {});
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return ctx.json(ctx.res, 400, { error: `tiktok_shop: ${issue?.path.join(".") || "input"}: ${issue?.message ?? "invalid"}` });
    }
    const client = deps.client(ctx.botId);
    if (!client) return ctx.json(ctx.res, 403, { error: "TikTok Shop is not available to this bot. The person can add a TikToday API key in Settings → AI → Other services." });
    try {
      return ctx.json(ctx.res, 200, await run(client, parsed.data));
    } catch (error) {
      if (!(error instanceof TikTodayError)) throw error;
      // 401 means an expired capability on internal routes.
      return ctx.json(ctx.res, error.status === 401 ? 403 : error.status, { error: error.message });
    }
  };
}

export function tikTodayClientFor(key: string | undefined, apiUrl: string): TikTodayClient | null {
  return key?.trim() ? createTikTodayClient({ key: key.trim(), baseUrl: apiUrl }) : null;
}
