import { randomUUID } from "node:crypto";
import { newMessage, parseMessage } from "@ticketing/event-contracts";
import { pgDatabase } from "@ticketing/outbox-inbox";
import type { Pool } from "pg";
import { handlePickup } from "../../src/messaging/pickup.handler";

type Line = [skuId: string, quantity: number];

export interface ConfirmedOrder {
  order_id: string;
  user_id: string;
  event_id: string;
}

/** Gửi sự kiện đơn hàng và hoàn tiền vào handler, mỗi sự kiện một transaction. */
export function pickupEvents(pool: Pool) {
  const db = pgDatabase(pool);
  const send = (message: unknown) =>
    db.transaction((exec) => handlePickup(exec, parseMessage(message)));
  return {
    confirmed: (order: ConfirmedOrder, merch: Line[]) =>
      send(
        newMessage("OrderConfirmed", {
          ...order,
          payment_id: randomUUID(),
          items: [
            { type: "TICKET_GA" as const, ref: randomUUID(), quantity: 1 },
            ...merch.map(([ref, quantity]) => ({ type: "MERCH" as const, ref, quantity })),
          ].map(({ type, ref, quantity }) => ({
            order_item_id: randomUUID(),
            item_type: type,
            ref_id: ref,
            quantity,
            unit_price_vnd: 0,
          })),
          ticket_amount_vnd: 0,
          merch_amount_vnd: 0,
          total_amount_vnd: 0,
          confirmed_at: new Date().toISOString(),
        }),
      ),
    refunded: (orderId: string) =>
      send(
        newMessage("RefundCompleted", {
          refund_id: randomUUID(),
          payment_id: randomUUID(),
          order_id: orderId,
          amount_vnd: 0,
        }),
      ),
  };
}
