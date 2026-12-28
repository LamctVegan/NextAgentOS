// TikToday's TikTok Shop API (https://developers.tiktoday.vn, shop v1): a third party between the person's shop and
// TikTok Shop. Shop data needs a paid TikToday plan. Money is a decimal string, order times are Unix seconds, analytics
// and finance bodies are TikTok Shop's own and undocumented here, so they are passed through.
// Its data rules forbid using buyer data for anything but that shop's orders, and the model provider sees whatever a
// bot reads, so buyer names, phones, addresses, messages and ids never leave this file.
import { testApiUrl } from "./test-api-url.ts";

export const TIKTODAY_API = "https://openapi.tiktoday.vn";
export const tiktodayApiUrl = (override: string | undefined) => testApiUrl(override, TIKTODAY_API);
export const ORDER_STATUSES = ["UNPAID", "ON_HOLD", "AWAITING_SHIPMENT", "PARTIALLY_SHIPPING", "AWAITING_COLLECTION", "IN_TRANSIT", "DELIVERED", "COMPLETED", "CANCELLED"] as const;

const TIMEOUT_MS = 30_000;
const MAX_SUMMARY_PAGES = 20;
const MAX_RESULT_CHARS = 60_000;
/** Vietnam has no daylight saving, and only Vietnamese shops can be linked. */
const VIETNAM_OFFSET_MS = 7 * 3600_000;

export class TikTodayError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "TikTodayError";
    this.status = status;
  }
}

export interface OrderFilter { from?: string; to?: string; status?: (typeof ORDER_STATUSES)[number]; pageSize?: number; pageToken?: string }

interface Answer { code?: string; message?: string; data?: any }

const REASONS: Record<string, string> = {
  paid_plan_required: "TikToday only gives shop data on a paid plan.",
  seller_permission: "The shop's authorization does not cover this data. The person can link the shop again with the right permissions.",
  shop_not_linked: "That shop is not linked. Use shops to see the linked ones, or link_shop.",
  reauthorization_required: "The shop's authorization ran out. Use link_shop so the person can approve it again.",
};

function refusal(status: number, answer: Answer): string {
  if (status === 401 || (status === 403 && !answer.code)) return "TikToday rejected the API key. The person can create a new one at tiktoday.vn/dashboard/account/api and save it in Settings → AI → Other services.";
  if (status === 429) return "TikToday's rate limit is reached (analytics: 30 requests a minute per shop). Wait a minute.";
  const reason = answer.data?.reason;
  return REASONS[reason] ?? `TikToday refused the request (${answer.data?.tiktok?.code ?? answer.code ?? status}): ${answer.data?.tiktok?.message ?? answer.message ?? "no reason given"}`;
}

/** Midnight in Vietnam at the start of `date`, in Unix seconds. */
export function vietnamMidnight(date: string): number {
  return (Date.parse(`${date}T00:00:00Z`) - VIETNAM_OFFSET_MS) / 1000;
}

const vietnamTime = (seconds: unknown) => typeof seconds === "number" && seconds > 0 ? `${new Date(seconds * 1000 + VIETNAM_OFFSET_MS).toISOString().slice(0, 16).replace("T", " ")} (VN)` : undefined;

/** Only the named fields, so a field the service adds later cannot carry buyer data through. */
function orderSummary(order: any) {
  return {
    id: order.id,
    status: order.status,
    created: vietnamTime(order.create_time),
    paid: vietnamTime(order.paid_time),
    total: order.payment?.total_amount,
    currency: order.payment?.currency,
    cashOnDelivery: order.is_cod,
    shipping: order.shipping_provider || undefined,
    tracking: order.tracking_number || undefined,
    cancelReason: order.cancel_reason || undefined,
    items: (order.line_items ?? []).map((item: any) => ({ product: item.product_name, sku: item.sku_name || item.seller_sku || undefined, price: item.sale_price })),
  };
}

function passed(data: unknown): unknown {
  return JSON.stringify(data ?? null).length > MAX_RESULT_CHARS ? { error: "The result is too large. Ask for a shorter date range or a smaller pageSize." } : data;
}

export function createTikTodayClient(options: { key: string; baseUrl?: string; fetch?: typeof fetch }) {
  const send = options.fetch ?? fetch;
  const call = async (method: "GET" | "POST", path: string, query: Record<string, string | number | undefined> = {}, body?: object): Promise<any> => {
    const search = new URLSearchParams(Object.entries(query).flatMap(([name, value]) => value === undefined ? [] : [[name, String(value)]])).toString();
    let response: Response;
    try {
      response = await send(`${options.baseUrl ?? TIKTODAY_API}/shop/v1${path}${search ? `?${search}` : ""}`, {
        method,
        headers: { Authorization: `Bearer ${options.key}`, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new TikTodayError(502, "TikToday did not answer. Try again shortly.");
    }
    const answer = (await response.json().catch(() => ({}))) as Answer;
    if (!response.ok) throw new TikTodayError(response.status, refusal(response.status, answer));
    return answer.data;
  };

  const searchOrders = (shopId: string, filter: OrderFilter) => call("POST", `/shops/${shopId}/orders/search`,
    { page_size: filter.pageSize ?? 20, page_token: filter.pageToken },
    {
      ...(filter.status ? { order_status: filter.status } : {}),
      ...(filter.from ? { create_time_ge: vietnamMidnight(filter.from) } : {}),
      ...(filter.to ? { create_time_lt: vietnamMidnight(filter.to) + 86_400 } : {}),
    });

  return {
    shops: () => call("GET", "/shops"),
    /** The link the shop's owner opens and approves on TikTok Shop themselves. */
    linkShop: () => call("POST", "/links", {}, {}),
    async orders(shopId: string, filter: OrderFilter) {
      const data = await searchOrders(shopId, filter);
      return { totalCount: data?.total_count, nextPageToken: data?.next_page_token || undefined, orders: (data?.orders ?? []).map(orderSummary) };
    },
    async order(shopId: string, orderIds: string[]) {
      const data = await call("GET", `/shops/${shopId}/orders`, { ids: orderIds.join(",") });
      return { orders: (data?.orders ?? []).map(orderSummary), notFound: data?.not_found_ids ?? [] };
    },
    /** Every order created from `from` to `to`, both days included, added up here so no model has to. */
    async orderTotals(shopId: string, from: string, to: string) {
      const byStatus: Record<string, { orders: number; value: number }> = {};
      let pageToken: string | undefined;
      let currency: string | undefined;
      let counted = 0;
      let pages = 0;
      do {
        const data = await searchOrders(shopId, { from, to, pageSize: 100, pageToken });
        for (const order of data?.orders ?? []) {
          const entry = byStatus[order.status] ??= { orders: 0, value: 0 };
          entry.orders += 1;
          entry.value += Number(order.payment?.total_amount) || 0;
          currency ??= order.payment?.currency;
          counted += 1;
        }
        pageToken = data?.next_page_token || undefined;
      } while (pageToken && ++pages < MAX_SUMMARY_PAGES);
      const sold = Object.entries(byStatus).filter(([status]) => status !== "UNPAID" && status !== "CANCELLED");
      return {
        from, to, currency, ordersCounted: counted, byStatus,
        paidAndNotCancelled: { orders: sold.reduce((sum, [, entry]) => sum + entry.orders, 0), orderValue: sold.reduce((sum, [, entry]) => sum + entry.value, 0) },
        note: "orderValue is what buyers pay, not the shop's net income; use finance actions for settlements.",
        ...(pageToken ? { incomplete: "There are more orders than were counted. Ask for a shorter date range." } : {}),
      };
    },
    async performance(shopId: string, from: string, to: string, daily: boolean) {
      const end = new Date(Date.parse(`${to}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
      return passed(await call("GET", `/shops/${shopId}/analytics/performance`, { start_date_ge: from, end_date_lt: end, granularity: daily ? "1D" : "ALL" }));
    },
    async topProducts(shopId: string, from: string, to: string, pageSize: number) {
      const end = new Date(Date.parse(`${to}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
      return passed(await call("GET", `/shops/${shopId}/analytics/products`, { start_date_ge: from, end_date_lt: end, page_size: pageSize }));
    },
    async statements(shopId: string, pageToken?: string) {
      return passed(await call("GET", `/shops/${shopId}/finance/statements`, { sort_field: "statement_time", sort_order: "DESC", page_size: 20, page_token: pageToken }));
    },
    async unsettled(shopId: string, pageToken?: string) {
      return passed(await call("GET", `/shops/${shopId}/finance/unsettled`, { sort_field: "order_create_time", sort_order: "DESC", page_size: 20, page_token: pageToken }));
    },
    async orderFinance(shopId: string, orderId: string) {
      return passed(await call("GET", `/shops/${shopId}/finance/orders/${orderId}/transactions`));
    },
  };
}

export type TikTodayClient = ReturnType<typeof createTikTodayClient>;
