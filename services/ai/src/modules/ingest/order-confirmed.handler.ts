import type { ParsedMessage, SqlExecutor } from "@ticketing/outbox-inbox";
import type { CatalogClient } from "./catalog-client";
import { ingestEvent } from "./event-lifecycle.handler";

export type PurchaseResult = { recorded: number; skipped: "event-not-found" | null };

async function findEventItem(exec: SqlExecutor, eventId: string): Promise<string | null> {
  const rows = await exec.query<{ id: string }>(
    `SELECT id FROM items WHERE item_type = 'EVENT' AND ref_id = $1::uuid`,
    [eventId],
  );
  return rows[0]?.id ?? null;
}

/**
 * Handler cho `OrderConfirmed` (topic `booking.orders`): ghi tương tác PURCHASE cho item sự kiện và
 * cho từng product merch trong đơn. Unique `(order_id, item_id) WHERE kind='PURCHASE'` chặn ghi trùng
 * kể cả khi cùng một đơn được phát lại với message_id khác.
 * Chỉ lưu id (user_id, order_id), không lưu số tiền hay thông tin cá nhân.
 */
export async function handleOrderConfirmed(
  exec: SqlExecutor,
  catalog: CatalogClient,
  message: ParsedMessage,
): Promise<PurchaseResult | null> {
  if (message.type !== "OrderConfirmed") return null;
  const { order_id: orderId, user_id: userId, event_id: eventId, items } = message.data;

  let eventItemId = await findEventItem(exec, eventId);
  if (!eventItemId) {
    // Đơn đến trước khi sự kiện được ingest (hoặc dữ liệu cũ trước AI-02): nạp từ catalog.
    // Version 0: không đè lên bản mới hơn do EventApproved ghi sau đó.
    await ingestEvent(exec, catalog, eventId, 0);
    eventItemId = await findEventItem(exec, eventId);
    if (!eventItemId) return { recorded: 0, skipped: "event-not-found" };
  }

  const skuIds = items.filter((item) => item.item_type === "MERCH").map((item) => item.ref_id);
  const merchRows = skuIds.length
    ? await exec.query<{ id: string }>(
        `SELECT id FROM items
         WHERE item_type = 'MERCH' AND (metadata->'sku_ids') ?| $1::text[]`,
        [skuIds],
      )
    : [];
  const itemIds = [eventItemId, ...merchRows.map((row) => row.id)];

  const inserted = await exec.query<{ id: string }>(
    `INSERT INTO interactions (user_id, item_id, kind, order_id, created_at)
     SELECT $1::uuid, item_id, 'PURCHASE', $2::uuid, $3::timestamptz
     FROM unnest($4::uuid[]) AS item_id
     ON CONFLICT (order_id, item_id) WHERE kind = 'PURCHASE' DO NOTHING
     RETURNING id`,
    [userId, orderId, message.data.confirmed_at, itemIds],
  );
  return { recorded: inserted.length, skipped: null };
}
