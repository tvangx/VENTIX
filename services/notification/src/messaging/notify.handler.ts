import type { ParsedMessage, SqlExecutor } from "@ticketing/outbox-inbox";

const vnd = (amount: number) => `${amount.toLocaleString("vi-VN")}đ`;

/**
 * Tạo thông báo từ sự kiện đơn hàng, vé và sàn bán lại. Mỗi đơn chỉ báo một lần cho mỗi loại, dù có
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
      });
    case "TicketIssued":
      return create(exec, message, "tickets-issued", message.data.owner_user_id);
    case "ResaleCompleted": {
      // Người bán và người mua mỗi người một thông báo, cùng khóa chống trùng theo đơn resale.
      const { resale_order_id, listing_id, ticket_id, amount_vnd } = message.data;
      const values = { resale_order_id, listing_id, ticket_id, amount: vnd(amount_vnd) };
      await insert(exec, "resale-sold", message.data.seller_id, resale_order_id, values, message);
      await insert(exec, "resale-bought", message.data.buyer_id, resale_order_id, values, message);
      return;
    }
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

/** Thông báo về một đơn hàng: payload có mã đơn và sự kiện cho link và nội dung. */
function create(
  exec: SqlExecutor,
  message: { occurred_at: string; data: { order_id: string; event_id: string } },
  code: string,
  userId: string,
  values: Record<string, string> = {},
): Promise<void> {
  const { order_id, event_id } = message.data;
  return insert(exec, code, userId, order_id, { order_id, event_id, ...values }, message);
}

/** Một thông báo cho mỗi kênh có mẫu nội dung; `refId` cùng mã mẫu chống tạo trùng. */
async function insert(
  exec: SqlExecutor,
  code: string,
  userId: string,
  refId: string,
  payload: Record<string, string>,
  message: { occurred_at: string },
): Promise<void> {
  await exec.query(
    `INSERT INTO notifications (id, user_id, template_id, channel, payload, status, dedupe_key, created_at)
     SELECT gen_random_uuid(), $2::uuid, id, channel, $3::jsonb,
       CASE channel WHEN 'EMAIL' THEN 'PENDING' ELSE 'SENT' END,
       concat_ws(':', code, $4::uuid, channel), $5::timestamptz
     FROM templates WHERE code = $1
     ON CONFLICT (dedupe_key) DO NOTHING`,
    [code, userId, JSON.stringify(payload), refId, message.occurred_at],
  );
}
