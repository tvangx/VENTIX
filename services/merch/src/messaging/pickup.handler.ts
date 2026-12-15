import { PermanentError, type ParsedMessage, type SqlExecutor } from "@ticketing/outbox-inbox";
import { newPickupCode } from "../modules/pickups/pickup-code";

type Confirmed = Extract<ParsedMessage, { type: "OrderConfirmed" }>["data"];

/** Tạo mã nhận merch khi đơn đã thanh toán, hủy mã khi đơn được hoàn tiền. */
export async function handlePickup(exec: SqlExecutor, message: ParsedMessage): Promise<void> {
  if (message.type === "OrderConfirmed") await open(exec, message.data);
  else if (message.type === "RefundCompleted") await cancel(exec, message.data.order_id);
}

/** Hai topic xử lý song song: cùng một đơn thì lần lượt, để không bỏ sót việc hoàn tiền. */
async function lockOrder(exec: SqlExecutor, orderId: string): Promise<void> {
  await exec.query(
    "SELECT pg_advisory_xact_lock(hashtextextended('pickup:' || $1::uuid::text, 0))::text",
    [orderId],
  );
}

async function open(exec: SqlExecutor, order: Confirmed): Promise<void> {
  const quantities = new Map<string, number>();
  for (const item of order.items) {
    if (item.item_type !== "MERCH") continue;
    const skuId = item.ref_id.toLowerCase();
    quantities.set(skuId, (quantities.get(skuId) ?? 0) + item.quantity);
  }
  if (quantities.size === 0) return;
  await lockOrder(exec, order.order_id);

  const skuIds = [...quantities.keys()];
  const owners = await exec.query<{ organizer_id: string }>(
    `SELECT p.organizer_id FROM skus s JOIN products p ON p.id = s.product_id
     WHERE s.id = ANY($1::uuid[])`,
    [skuIds],
  );
  const organizerId = owners[0]?.organizer_id;
  if (!organizerId || owners.length !== skuIds.length) {
    throw new PermanentError("Confirmed order has unknown merchandise");
  }
  const [pickup] = await exec.query<{ id: string }>(
    `INSERT INTO pickups (order_id, user_id, event_id, organizer_id, code)
     SELECT $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5
     WHERE NOT EXISTS (SELECT 1 FROM refunded_orders WHERE order_id = $1::uuid)
     ON CONFLICT (order_id) DO NOTHING RETURNING id`,
    [order.order_id, order.user_id, order.event_id, organizerId, newPickupCode()],
  );
  if (!pickup) return;
  await exec.query(
    `INSERT INTO pickup_items (pickup_id, sku_id, quantity)
     SELECT $1::uuid, item.sku_id, item.quantity
     FROM unnest($2::uuid[], $3::int[]) AS item(sku_id, quantity)`,
    [pickup.id, skuIds, [...quantities.values()]],
  );
}

/** Đã phát hàng rồi thì giữ nguyên trạng thái để còn đối chiếu. */
async function cancel(exec: SqlExecutor, orderId: string): Promise<void> {
  await lockOrder(exec, orderId);
  await exec.query(
    "INSERT INTO refunded_orders (order_id) VALUES ($1::uuid) ON CONFLICT DO NOTHING",
    [orderId],
  );
  await exec.query(
    `UPDATE pickups SET status = 'CANCELLED', updated_at = now()
     WHERE order_id = $1::uuid AND status = 'PENDING'`,
    [orderId],
  );
}
