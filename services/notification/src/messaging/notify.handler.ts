import type { ParsedMessage, SqlExecutor } from "@ticketing/outbox-inbox";

/** Tạo thông báo từ sự kiện đơn hàng và vé. Mỗi đơn chỉ báo một lần cho mỗi loại, dù có nhiều vé. */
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
        total: `${message.data.total_amount_vnd.toLocaleString("vi-VN")}đ`,
      });
    case "TicketIssued":
      return create(exec, message, "tickets-issued", message.data.owner_user_id);
    case "ResalePayoutPaid":
      // Mỗi payout báo một lần cho mỗi kênh; khóa dedupe theo payout_id.
      return createFor(
        exec,
        message.occurred_at,
        "resale-payout-paid",
        message.data.seller_id,
        message.data.payout_id,
        {
          amount: `${message.data.amount_vnd.toLocaleString("vi-VN")}đ`,
        },
        { payout_id: message.data.payout_id, resale_order_id: message.data.resale_order_id },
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
  values: Record<string, string> = {},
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
  values: Record<string, string>,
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
