import { z } from "zod";
import type { Env } from "../config/env.schema";

const TIMEOUT_MS = 2000;
const MAX_PAGES = 10;

/** Phần đơn hàng nằm trong payload của thông báo `order-confirmed`. */
const OrderPayload = z.object({
  event_id: z.string(),
  ticket_amount_vnd: z.number(),
  merch_amount_vnd: z.number(),
  total_amount_vnd: z.number(),
  items: z.array(
    z.object({
      item_type: z.enum(["TICKET_SEAT", "TICKET_GA", "MERCH"]),
      ref_id: z.string(),
      quantity: z.number(),
      unit_price_vnd: z.number(),
    }),
  ),
});
type Order = z.infer<typeof OrderPayload>;

const EventView = z.object({
  title: z.string(),
  ticket_classes: z.array(z.object({ id: z.string(), name: z.string() })),
});
const ProductPage = z.object({
  items: z.array(
    z.object({
      name: z.string(),
      skus: z.array(z.object({ id: z.string(), attributes: z.record(z.string()) })),
    }),
  ),
  next_cursor: z.string().nullable(),
});

type Urls = Pick<Env, "EVENT_INTERNAL_URL" | "MERCH_INTERNAL_URL">;

export const vnd = (amount: number) => `${amount.toLocaleString("vi-VN")}đ`;

/**
 * Biên nhận dạng chữ. Sự kiện đơn hàng chỉ có mã món nên tên lấy từ API công khai của event và merch;
 * không lấy được thì dùng tên chung, vì khách cần nhận được email hơn là đủ tên. Rỗng khi thông báo
 * tạo trước khi có biên nhận.
 */
export async function receiptText(payload: unknown, urls: Urls): Promise<string> {
  const parsed = OrderPayload.safeParse(payload);
  if (!parsed.success) return "";
  const order = parsed.data;
  const hasMerch = order.items.some((item) => item.item_type === "MERCH");
  const [event, merch] = await Promise.all([
    fetchEvent(order.event_id, urls),
    hasMerch ? fetchSkuNames(order.event_id, urls) : new Map<string, string>(),
  ]);
  return [
    "BIÊN NHẬN",
    ...(event ? [`Sự kiện: ${event.title}`] : []),
    "",
    ...lines(order, (item) => {
      if (item.item_type === "TICKET_SEAT") return "Vé ghế ngồi";
      if (item.item_type === "MERCH") return merch.get(item.ref_id.toLowerCase()) ?? "Merch";
      const ticketClass = event?.ticket_classes.find(({ id }) => id === item.ref_id);
      if (!ticketClass) return "Vé";
      return /^vé(\s|$)/i.test(ticketClass.name) ? ticketClass.name : `Vé ${ticketClass.name}`;
    }),
    "",
    ...(hasMerch
      ? [`Tiền vé: ${vnd(order.ticket_amount_vnd)}`, `Tiền merch: ${vnd(order.merch_amount_vnd)}`]
      : []),
    `Tổng cộng: ${vnd(order.total_amount_vnd)}`,
    "",
    "Đây là biên nhận mua hàng, không phải hóa đơn VAT.",
    ...(hasMerch
      ? ["", "Nhận merch tại quầy của sự kiện: mở đơn hàng để lấy mã QR nhận hàng."]
      : []),
  ].join("\n");
}

/** Gộp các món cùng tên, cùng giá (mỗi ghế là một dòng trong đơn). */
function lines(order: Order, nameOf: (item: Order["items"][number]) => string): string[] {
  const groups = new Map<string, { name: string; price: number; quantity: number }>();
  // Vé trước, merch sau.
  const isMerch = (item: Order["items"][number]) => Number(item.item_type === "MERCH");
  for (const item of [...order.items].sort((a, b) => isMerch(a) - isMerch(b))) {
    const name = nameOf(item);
    const key = `${name}|${item.unit_price_vnd}`;
    const group = groups.get(key) ?? { name, price: item.unit_price_vnd, quantity: 0 };
    group.quantity += item.quantity;
    groups.set(key, group);
  }
  return [...groups.values()].map(
    ({ name, price, quantity }) =>
      `- ${name}: ${quantity} x ${vnd(price)} = ${vnd(quantity * price)}`,
  );
}

async function getJson<T>(url: URL, schema: z.ZodType<T>): Promise<T | null> {
  try {
    const response = await fetch(url, {
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return response.ok ? schema.parse(await response.json()) : null;
  } catch {
    return null;
  }
}

const fetchEvent = (eventId: string, urls: Urls) =>
  getJson(new URL(`/v1/events/${eventId}`, urls.EVENT_INTERNAL_URL), EventView);

async function fetchSkuNames(eventId: string, urls: Urls): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  let cursor: string | null = null;
  for (let i = 0; i < MAX_PAGES; i += 1) {
    const url = new URL("/v1/products", urls.MERCH_INTERNAL_URL);
    url.search = new URLSearchParams({
      event_id: eventId,
      limit: "100",
      ...(cursor ? { cursor } : {}),
    }).toString();
    const page: z.infer<typeof ProductPage> | null = await getJson(url, ProductPage);
    for (const product of page?.items ?? []) {
      for (const sku of product.skus) {
        names.set(
          sku.id.toLowerCase(),
          [product.name, ...Object.values(sku.attributes)].join(" · "),
        );
      }
    }
    cursor = page?.next_cursor ?? null;
    if (!cursor) break;
  }
  return names;
}
