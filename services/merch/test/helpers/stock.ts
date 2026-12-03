import { randomUUID } from "node:crypto";
import { newMessage, parseMessage } from "@ticketing/event-contracts";
import { pgDatabase } from "@ticketing/outbox-inbox";
import type { Pool } from "pg";
import { handleOrder } from "../../src/messaging/stock.handler";
import { CATEGORY } from "./merch-app";

type Items = [skuId: string, quantity: number][];

/** Tạo SKU thẳng trong DB và gửi sự kiện đơn hàng vào handler, mỗi sự kiện một transaction. */
export function stockFixture(pool: Pool) {
  const db = pgDatabase(pool);
  const send = (message: unknown) =>
    db.transaction((exec) => handleOrder(exec, parseMessage(message)));

  return {
    async sku(onHand: number): Promise<string> {
      const productId = randomUUID();
      const skuId = randomUUID();
      await pool.query(
        `INSERT INTO products (id, organizer_id, event_id, category_id, name, updated_at)
         VALUES ($1, gen_random_uuid(), gen_random_uuid(), $2, 'Áo', now())`,
        [productId, CATEGORY],
      );
      await pool.query(
        `INSERT INTO skus (id, product_id, sku_code, price_vnd, updated_at) VALUES ($1::uuid, $2, $3, 1000, now())`,
        [skuId, productId, skuId],
      );
      await pool.query("INSERT INTO inventory (sku_id, on_hand) VALUES ($1, $2)", [skuId, onHand]);
      return skuId;
    },
    async stock(skuId: string): Promise<{ on_hand: number; reserved: number }> {
      const { rows } = await pool.query(
        "SELECT on_hand, reserved FROM inventory WHERE sku_id = $1",
        [skuId],
      );
      return rows[0];
    },
    async events(orderId: string): Promise<{ type: string; data: unknown }[]> {
      const { rows } = await pool.query(
        "SELECT payload FROM outbox_events WHERE payload->'data'->>'order_id' = $1 ORDER BY created_at",
        [orderId],
      );
      return rows.map(({ payload }) => ({ type: payload.type, data: payload.data }));
    },
    created: (orderId: string, items: Items, expiresInMs = 60_000) =>
      send(
        newMessage("OrderCreated", {
          order_id: orderId,
          user_id: randomUUID(),
          event_id: randomUUID(),
          items: [
            { item_type: "TICKET_GA", ref_id: randomUUID(), quantity: 1, unit_price_vnd: 0 },
            ...items.map(([ref_id, quantity]) => ({
              item_type: "MERCH" as const,
              ref_id,
              quantity,
              unit_price_vnd: 0,
            })),
          ],
          ticket_amount_vnd: 0,
          merch_amount_vnd: 0,
          total_amount_vnd: 0,
          expires_at: new Date(Date.now() + expiresInMs).toISOString(),
        }),
      ),
    confirmed: (orderId: string, items: Items) =>
      send(
        newMessage("OrderConfirmed", {
          order_id: orderId,
          user_id: randomUUID(),
          event_id: randomUUID(),
          payment_id: randomUUID(),
          items: items.map(([ref_id, quantity]) => ({
            order_item_id: randomUUID(),
            item_type: "MERCH" as const,
            ref_id,
            quantity,
            unit_price_vnd: 0,
          })),
          ticket_amount_vnd: 0,
          merch_amount_vnd: 0,
          total_amount_vnd: 0,
          confirmed_at: new Date().toISOString(),
        }),
      ),
    expired: (orderId: string) =>
      send(newMessage("OrderExpired", { order_id: orderId, event_id: randomUUID() })),
    cancelled: (orderId: string) =>
      send(
        newMessage("OrderCancelled", {
          order_id: orderId,
          event_id: randomUUID(),
          reason: "USER_CANCELLED",
        }),
      ),
  };
}
