import { newMessage } from "@ticketing/event-contracts";
import {
  OutboxService,
  PermanentError,
  type ParsedMessage,
  type SqlExecutor,
} from "@ticketing/outbox-inbox";

type OrderMessage<T extends ParsedMessage["type"]> = Extract<ParsedMessage, { type: T }>;

const outbox = new OutboxService();

/** Giữ, trừ hoặc nhả kho merch theo vòng đời đơn hàng (ADR-0009). */
export async function handleOrder(exec: SqlExecutor, message: ParsedMessage): Promise<void> {
  if (message.type === "OrderCreated") await reserve(exec, message);
  else if (message.type === "OrderConfirmed") await commit(exec, message);
  else if (message.type === "OrderExpired" || message.type === "OrderCancelled") {
    await release(exec, message.data.order_id);
  }
}

/** Giữ đủ mọi SKU của đơn hoặc không giữ gì. */
async function reserve(exec: SqlExecutor, message: OrderMessage<"OrderCreated">): Promise<void> {
  const { order_id, items, expires_at } = message.data;
  const wanted = new Map<string, number>();
  for (const item of items) {
    if (item.item_type !== "MERCH") continue;
    const skuId = item.ref_id.toLowerCase();
    wanted.set(skuId, (wanted.get(skuId) ?? 0) + item.quantity);
  }
  // Đơn đã hết hạn: OrderExpired có thể đã xử lý rồi, giữ lúc này thì không còn gì nhả ra.
  if (wanted.size === 0 || Date.parse(expires_at) <= Date.now()) return;

  const skuIds = [...wanted.keys()].sort();
  const stock = await exec.query<{ sku_id: string; available: number }>(
    `SELECT sku_id, on_hand - reserved AS available FROM inventory
     WHERE sku_id = ANY($1::uuid[]) ORDER BY sku_id FOR UPDATE`,
    [skuIds],
  );
  const existing = await exec.query(
    "SELECT 1 FROM stock_reservations WHERE order_id = $1::uuid LIMIT 1",
    [order_id],
  );
  if (existing.length > 0) return;

  const available = new Map(stock.map((row) => [row.sku_id, row.available]));
  const short = skuIds.find((id) => (available.get(id) ?? 0) < (wanted.get(id) ?? 0));
  if (short) {
    await outbox.add(
      exec,
      newMessage(
        "StockRejected",
        { order_id, sku_id: short, reason: "OUT_OF_STOCK" },
        { trace_id: message.trace_id },
      ),
      short,
    );
    return;
  }

  const reservations = skuIds.map((id) => ({ sku_id: id, quantity: wanted.get(id) ?? 0 }));
  await exec.query(
    `WITH held AS (
       INSERT INTO stock_reservations (id, order_id, sku_id, quantity, expires_at, updated_at)
       SELECT gen_random_uuid(), $1::uuid, sku_id, quantity, $4::timestamptz, now()
       FROM unnest($2::uuid[], $3::int[]) AS item(sku_id, quantity)
       RETURNING sku_id, quantity
     )
     UPDATE inventory SET reserved = reserved + held.quantity, version = version + 1, updated_at = now()
     FROM held WHERE inventory.sku_id = held.sku_id`,
    [order_id, skuIds, reservations.map((item) => item.quantity), expires_at],
  );
  await outbox.add(
    exec,
    newMessage("StockReserved", { order_id, reservations }, { trace_id: message.trace_id }),
    skuIds[0],
  );
}

/** Đơn đã trả tiền: hàng đang giữ rời kho. */
async function commit(exec: SqlExecutor, message: OrderMessage<"OrderConfirmed">): Promise<void> {
  const { order_id, items } = message.data;
  if (!items.some((item) => item.item_type === "MERCH")) return;
  await lockStock(exec, order_id);
  const sold = await exec.query<{ sku_id: string }>(
    `WITH sold AS (
       UPDATE stock_reservations SET status = 'COMMITTED', updated_at = now()
       WHERE order_id = $1::uuid AND status = 'RESERVED' RETURNING sku_id, quantity
     ), taken AS (
       UPDATE inventory SET on_hand = on_hand - sold.quantity, reserved = reserved - sold.quantity,
         version = version + 1, updated_at = now()
       FROM sold WHERE inventory.sku_id = sold.sku_id
     )
     INSERT INTO stock_movements (id, sku_id, delta, reason, ref_id)
     SELECT gen_random_uuid(), sku_id, -quantity, 'SALE', $1::uuid FROM sold RETURNING sku_id`,
    [order_id],
  );
  if (sold.length === 0) {
    const committed = await exec.query(
      "SELECT 1 FROM stock_reservations WHERE order_id = $1::uuid AND status = 'COMMITTED' LIMIT 1",
      [order_id],
    );
    // Khách đã trả tiền mà không có hàng giữ: đưa vào DLQ để người vận hành xử lý.
    if (committed.length === 0) throw new PermanentError("Confirmed order has no reserved stock");
    return;
  }
  await outbox.add(
    exec,
    newMessage("StockCommitted", { order_id }, { trace_id: message.trace_id }),
    sold.map((row) => row.sku_id).sort()[0],
  );
}

async function release(exec: SqlExecutor, orderId: string): Promise<void> {
  await lockStock(exec, orderId);
  await exec.query(
    `WITH released AS (
       UPDATE stock_reservations SET status = 'RELEASED', updated_at = now()
       WHERE order_id = $1::uuid AND status = 'RESERVED' RETURNING sku_id, quantity
     )
     UPDATE inventory SET reserved = reserved - released.quantity, version = version + 1, updated_at = now()
     FROM released WHERE inventory.sku_id = released.sku_id`,
    [orderId],
  );
}

/** Mọi nơi khóa tồn kho theo thứ tự sku_id để hai đơn chung hàng không deadlock. */
async function lockStock(exec: SqlExecutor, orderId: string): Promise<void> {
  await exec.query(
    `SELECT sku_id FROM inventory
     WHERE sku_id IN (SELECT sku_id FROM stock_reservations WHERE order_id = $1::uuid)
     ORDER BY sku_id FOR UPDATE`,
    [orderId],
  );
}
