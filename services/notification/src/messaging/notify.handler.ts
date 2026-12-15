import type { ParsedMessage, SqlExecutor } from "@ticketing/outbox-inbox";
import { vnd } from "./receipt";

const ORGANIZER_PAYOUT_TEMPLATES = {
  APPROVED: "organizer-payout-approved",
  HELD: "organizer-payout-held",
  HOLD_RELEASED: "organizer-payout-hold-released",
  REJECTED: "organizer-payout-rejected",
  CANCELLED: "organizer-payout-cancelled",
  PAID: "organizer-payout-paid",
} as const;

/**
 * Tạo thông báo từ sự kiện đơn hàng, vé, sàn bán lại và payout/clawback của Ban tổ chức. Mỗi đơn chỉ báo một lần cho mỗi loại, dù có
 * nhiều vé.
 */
export async function handleMessage(exec: SqlExecutor, message: ParsedMessage): Promise<void> {
  switch (message.type) {
    case "OrderCreated":
      await exec.query(
        "INSERT INTO order_owners (order_id, user_id) VALUES ($1::uuid, $2::uuid) ON CONFLICT DO NOTHING",
        [message.data.order_id, message.data.user_id],
      );
      return;
    case "OrderConfirmed":
      return create(exec, message, "order-confirmed", message.data.user_id, {
        total: vnd(message.data.total_amount_vnd),
        // Để ghép biên nhận lúc gửi email (receipt.ts).
        ticket_amount_vnd: message.data.ticket_amount_vnd,
        merch_amount_vnd: message.data.merch_amount_vnd,
        total_amount_vnd: message.data.total_amount_vnd,
        items: message.data.items.map(({ item_type, ref_id, quantity, unit_price_vnd }) => ({
          item_type,
          ref_id,
          quantity,
          unit_price_vnd,
        })),
      });
    case "TicketIssued":
      return create(exec, message, "tickets-issued", message.data.owner_user_id);
    case "ResaleCompleted": {
      // Người bán và người mua mỗi người một thông báo, cùng khóa chống trùng theo đơn resale.
      const { resale_order_id, listing_id, ticket_id, amount_vnd } = message.data;
      const refs = { resale_order_id, listing_id, ticket_id };
      const values = { amount: vnd(amount_vnd) };
      const at = message.occurred_at;
      await createFor(
        exec,
        at,
        "resale-sold",
        message.data.seller_id,
        resale_order_id,
        values,
        refs,
      );
      await createFor(
        exec,
        at,
        "resale-bought",
        message.data.buyer_id,
        resale_order_id,
        values,
        refs,
      );
      return;
    }
    case "ResalePayoutPaid":
      // Mỗi payout báo một lần cho mỗi kênh; khóa dedupe theo payout_id.
      return createFor(
        exec,
        message.occurred_at,
        "resale-payout-paid",
        message.data.seller_id,
        message.data.payout_id,
        {
          amount: vnd(message.data.amount_vnd),
        },
        { payout_id: message.data.payout_id, resale_order_id: message.data.resale_order_id },
      );
    case "ResalePayoutHeld":
      // Dedupe theo từng lần tạm giữ (hold_id), vì một payout có thể bị giữ, tiếp tục, rồi giữ lại.
      return createFor(
        exec,
        message.occurred_at,
        "resale-payout-held",
        message.data.seller_id,
        message.data.hold_id,
        { amount: vnd(message.data.amount_vnd) },
        { payout_id: message.data.payout_id, resale_order_id: message.data.resale_order_id },
      );
    case "ResalePayoutResumed":
      return createFor(
        exec,
        message.occurred_at,
        "resale-payout-resumed",
        message.data.seller_id,
        message.data.resume_id,
        { amount: vnd(message.data.amount_vnd) },
        { payout_id: message.data.payout_id, resale_order_id: message.data.resale_order_id },
      );
    case "ResalePayoutRejected":
      return createFor(
        exec,
        message.occurred_at,
        "resale-payout-rejected",
        message.data.seller_id,
        message.data.payout_id,
        { amount: vnd(message.data.amount_vnd) },
        { payout_id: message.data.payout_id, resale_order_id: message.data.resale_order_id },
      );
    case "ResalePayoutAccountRequired":
      // Mỗi payout nhắc đúng một lần.
      return createFor(
        exec,
        message.occurred_at,
        "resale-payout-account-required",
        message.data.seller_id,
        message.data.payout_id,
        { amount: vnd(message.data.amount_vnd) },
        { payout_id: message.data.payout_id, resale_order_id: message.data.resale_order_id },
      );
    case "OrganizerPayoutStatusChanged": {
      // Khử trùng theo từng lần chuyển (transition_id); một payout có thể giữ/tiếp tục nhiều lần.
      const d = message.data;
      return createFor(
        exec,
        message.occurred_at,
        ORGANIZER_PAYOUT_TEMPLATES[d.transition],
        d.recipient_user_id,
        d.transition_id,
        { amount: vnd(d.payout_amount_vnd), event: d.event_title ?? "sự kiện của bạn" },
        { payout_id: d.payout_id, event_id: d.event_id },
      );
    }
    case "OrganizerClawbackCreated":
      return createFor(
        exec,
        message.occurred_at,
        "organizer-clawback-created",
        message.data.recipient_user_id,
        message.data.clawback_id,
        {
          amount: vnd(message.data.amount_vnd),
          event: message.data.event_title ?? "sự kiện của bạn",
        },
        { payout_id: message.data.payout_id, event_id: message.data.event_id },
      );
    case "OrderExpired":
    case "OrderCancelled": {
      const [owner] = await exec.query<{ user_id: string }>(
        "SELECT user_id FROM order_owners WHERE order_id = $1::uuid",
        [message.data.order_id],
      );
      const code = message.type === "OrderExpired" ? "order-expired" : "order-cancelled";
      if (owner) await create(exec, message, code, owner.user_id);
    }
  }
}

/** Một thông báo cho mỗi kênh có mẫu nội dung. */
async function create(
  exec: SqlExecutor,
  message: { occurred_at: string; data: { order_id: string; event_id: string } },
  code: string,
  userId: string,
  values: Record<string, unknown> = {},
): Promise<void> {
  const { order_id, event_id } = message.data;
  await createFor(exec, message.occurred_at, code, userId, order_id, values, {
    order_id,
    event_id,
  });
}

async function createFor(
  exec: SqlExecutor,
  occurredAt: string,
  code: string,
  userId: string,
  dedupeRef: string,
  values: Record<string, unknown>,
  refs: Record<string, string>,
): Promise<void> {
  await exec.query(
    `INSERT INTO notifications (id, user_id, template_id, channel, payload, status, dedupe_key, created_at)
     SELECT gen_random_uuid(), $2::uuid, id, channel, $3::jsonb,
       CASE channel WHEN 'EMAIL' THEN 'PENDING' ELSE 'SENT' END,
       concat_ws(':', code, $4::uuid, channel), $5::timestamptz
     FROM templates WHERE code = $1
     ON CONFLICT (dedupe_key) DO NOTHING`,
    [code, userId, JSON.stringify({ ...refs, ...values }), dedupeRef, occurredAt],
  );
}
