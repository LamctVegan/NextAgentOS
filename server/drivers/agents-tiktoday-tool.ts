// The agents catalog's tiktok_shop tool, mounted only when the person saved a TikToday API key.
import { ORDER_STATUSES } from "../tiktoday.ts";
import type { ToolCallContext, ToolCallResult } from "./agents-call.ts";
import type { Json } from "./agents-client.ts";

export const TIKTODAY_TOOL_NAMES: ReadonlySet<string> = new Set(["tiktok_shop"]);

export async function callTikTodayTool(args: Json, context: ToolCallContext): Promise<ToolCallResult> {
  const { ok, body } = await context.client.apiResponse("/api/internal/tiktoday", { method: "POST", body: JSON.stringify(args) });
  return ok ? { text: JSON.stringify(body) } : { text: String(body.error ?? "TikTok Shop did not answer. Try again shortly."), isError: true };
}

export const TIKTODAY_TOOL_DEFINITIONS = [
  {
    name: "tiktok_shop",
    description:
      "Read the person's TikTok Shop through TikToday: orders and revenue. Read-only; buyer details are never returned. shops first (gives shopId); link_shop returns a link the owner opens to connect a shop. order_totals (from, to) counts and adds up orders for you: use it for revenue, do not add up pages yourself. orders (optional from, to, status, pageToken), order (orderIds), performance (from, to, daily), top_products (from, to), statements, unsettled, order_finance (orderId). Dates are YYYY-MM-DD in Vietnam, both ends included.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        action: { type: "string", enum: ["shops", "link_shop", "orders", "order", "order_totals", "performance", "top_products", "statements", "unsettled", "order_finance"] },
        shopId: { type: "string", maxLength: 32 },
        orderId: { type: "string", maxLength: 32 },
        orderIds: { type: "array", maxItems: 20, items: { type: "string", maxLength: 32 } },
        from: { type: "string", maxLength: 10 },
        to: { type: "string", maxLength: 10 },
        status: { type: "string", enum: [...ORDER_STATUSES] },
        daily: { type: "boolean", description: "performance: one row per day." },
        pageSize: { type: "integer", minimum: 1, maximum: 50 },
        pageToken: { type: "string", maxLength: 2000 },
      },
      required: ["action"],
    },
  },
];
