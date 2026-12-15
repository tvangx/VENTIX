// Đơn hàng lịch sử theo đúng saga thật:
//   booking_db: orders CONFIRMED + order_items + seat_allocations SOLD + ticket_class_stock.sold
//   payment_db: payables + payments SUCCEEDED (VNPAY) + payment_transactions + PaymentSucceeded (Outbox)
//   merch_db:   stock_reservations RESERVED (merch-service commit khi nhận OrderConfirmed)
//   booking_db: OrderConfirmed (Outbox, occurred_at = lúc thanh toán)
// Consumer thật dựng phần còn lại: vé + secret mã hóa (ticket), doanh thu + sổ cái (finance),
// mã nhận merch (merch), thông báo (notification), lượt mua cho gợi ý (ai).
// Đơn bỏ dở (EXPIRED/CANCELLED, thanh toán lỗi) chỉ ghi DB, không phát sự kiện.
import { createHash } from "node:crypto";
import {
  MINUTE,
  detId,
  drainOutbox,
  info,
  insertMany,
  iso,
  message,
  outbox,
  q,
  tx,
  waitFor,
} from "../lib/core.mjs";

const sha = (text) => createHash("sha256").update(text).digest("hex");
const ymd = (date) => {
  const d = new Date(date.getTime() + 7 * 3600_000);
  return d.toISOString().replace(/[-:T]/g, "").slice(0, 14);
};

function redirectUrl(order) {
  const ref = order.paymentId.replace(/-/g, "");
  const params = new URLSearchParams({
    vnp_Amount: String(order.total * 100),
    vnp_Command: "pay",
    vnp_CreateDate: ymd(order.createdAt),
    vnp_CurrCode: "VND",
    vnp_ExpireDate: ymd(new Date(order.createdAt.getTime() + 15 * MINUTE)),
    vnp_Locale: "vn",
    vnp_OrderInfo: `Thanh toan ${ref}`,
    vnp_OrderType: "other",
    vnp_ReturnUrl: "http://localhost:5173/payments/return",
    vnp_TxnRef: ref,
    vnp_Version: "2.1.0",
  });
  return `https://sandbox.vnpaytest.vn/paymentv2/vpcpay.html?${params}`;
}

export const ticketCount = (orders) =>
  orders.reduce(
    (a, o) => a + o.items.filter((i) => i.type !== "MERCH").reduce((b, i) => b + i.quantity, 0),
    0,
  );

/** Chờ các consumer dựng projection sự kiện trước khi phát đơn (finance cần giá ghế đã đồng bộ). */
export async function waitForCatalogProjections(plan) {
  const live = plan.events.filter((e) => e.status === "PUBLISHED" || e.status === "CANCELLED");
  const seated = live.filter((e) => e.seatMap).length;
  await drainOutbox("event");
  const count = async (db, sql) => (await q(db, sql))[0].n;
  await waitFor("booking nhận snapshot + giá ghế", async () => {
    const n = await count("booking", "SELECT count(*)::int n FROM event_snapshots");
    const ready = await count(
      "booking",
      "SELECT count(*)::int n FROM event_snapshots WHERE seat_map_version>0 AND pricing_ready",
    );
    return n === live.length && ready === seated;
  });
  await waitFor("finance nhận events_ref + giá ghế", async () => {
    const n = await count("finance", "SELECT count(*)::int n FROM events_ref");
    const ready = await count(
      "finance",
      "SELECT count(*)::int n FROM events_ref WHERE pricing_ready",
    );
    return n === live.length && ready === live.length;
  });
  for (const [db, table] of [
    ["ticket", "ticket_events"],
    ["resale", "resale_events"],
    ["payment", "refund_events"],
  ]) {
    await waitFor(
      `${db} nhận ${table}`,
      async () => (await count(db, `SELECT count(*)::int n FROM ${table}`)) === live.length,
    );
  }
  info(`projection sẵn sàng ở booking/finance/ticket/resale/payment cho ${live.length} sự kiện`);
}

export async function seedOrders(plan) {
  const confirmed = plan.orders.filter((o) => o.status === "CONFIRMED");
  const abandoned = plan.orders.filter((o) => o.status !== "CONFIRMED");

  // ---- booking_db ----
  await tx("booking", async (client) => {
    await insertMany(
      client,
      "orders",
      plan.orders.map((o) => ({
        id: o.id,
        user_id: o.buyer.id,
        event_id: o.event.id,
        status: o.status,
        ticket_amount_vnd: o.ticketAmount,
        merch_amount_vnd: o.merchAmount,
        total_amount_vnd: o.total,
        idempotency_key: detId(`checkout:${o.id}`),
        expires_at: new Date(o.createdAt.getTime() + 15 * MINUTE),
        version: 2,
        created_at: o.createdAt,
        updated_at: o.paidAt ?? new Date(o.createdAt.getTime() + 15 * MINUTE),
      })),
    );
    await insertMany(
      client,
      "order_items",
      plan.orders.flatMap((o) =>
        o.items.map((i) => ({
          id: i.id,
          order_id: o.id,
          item_type: i.type,
          ref_id: i.refId,
          quantity: i.quantity,
          unit_price_vnd: i.unitPrice,
          created_at: o.createdAt,
        })),
      ),
    );
    await insertMany(
      client,
      "seat_allocations",
      plan.orders.flatMap((o) =>
        o.items
          .filter((i) => i.type === "TICKET_SEAT")
          .map((i) => ({
            id: detId(`alloc:${i.id}`),
            order_id: o.id,
            event_id: o.event.id,
            seat_id: i.refId,
            state: o.status === "CONFIRMED" ? "SOLD" : "RELEASED",
            created_at: o.createdAt,
            updated_at: o.paidAt ?? new Date(o.createdAt.getTime() + 15 * MINUTE),
            version: 1,
          })),
      ),
    );
    const soldByClass = new Map();
    for (const o of confirmed)
      for (const i of o.items)
        if (i.type !== "MERCH")
          soldByClass.set(i.classId, (soldByClass.get(i.classId) ?? 0) + i.quantity);
    for (const [classId, sold] of soldByClass) {
      const res = await client.query(
        "UPDATE ticket_class_stock SET sold=sold+$2, version=version+1, updated_at=now() WHERE class_id=$1 AND sold+$2<=total",
        [classId, sold],
      );
      if (res.rowCount !== 1) throw new Error(`ticket_class_stock thiếu/vượt cho hạng ${classId}`);
    }
  });
  info(`booking: ${confirmed.length} đơn CONFIRMED, ${abandoned.length} đơn bỏ dở/hết hạn`);

  // ---- merch_db: giữ hàng cho đơn có merch ----
  const merchOrders = confirmed.filter((o) => o.merchAmount > 0);
  await tx("merch", async (client) => {
    const reservations = merchOrders.flatMap((o) =>
      o.items
        .filter((i) => i.type === "MERCH")
        .map((i) => ({
          id: detId(`reservation:${o.id}:${i.refId}`),
          order_id: o.id,
          sku_id: i.refId,
          quantity: i.quantity,
          status: "RESERVED",
          expires_at: new Date(Date.now() + 6 * 3600_000),
          created_at: o.createdAt,
          updated_at: o.createdAt,
        })),
    );
    await insertMany(client, "stock_reservations", reservations);
    await client.query(
      `UPDATE inventory i SET reserved = i.reserved + r.q, version = i.version + 1
       FROM (SELECT sku_id, sum(quantity)::int q FROM stock_reservations WHERE status='RESERVED' GROUP BY sku_id) r
       WHERE r.sku_id = i.sku_id`,
    );
  });
  info(`merch: giữ hàng cho ${merchOrders.length} đơn có merch`);

  // ---- payment_db ----
  await tx("payment", async (client) => {
    await insertMany(
      client,
      "payables",
      plan.orders.map((o) => ({
        id: detId(`payable:${o.id}`),
        purpose: "ORDER",
        ref_id: o.id,
        user_id: o.buyer.id,
        event_id: o.event.id,
        amount_vnd: o.total,
        expires_at: new Date(o.createdAt.getTime() + 15 * MINUTE),
        status:
          o.status === "CONFIRMED" ? "READY" : o.status === "CANCELLED" ? "CANCELLED" : "EXPIRED",
        created_at: o.createdAt,
        updated_at: o.paidAt ?? new Date(o.createdAt.getTime() + 15 * MINUTE),
        version: 0,
      })),
    );
    const withPayment = plan.orders.filter((o) => o.status === "CONFIRMED" || o.failedPayment);
    await insertMany(
      client,
      "payments",
      withPayment.map((o) => {
        const succeeded = o.status === "CONFIRMED";
        return {
          id: o.paymentId,
          purpose: "ORDER",
          ref_id: o.id,
          user_id: o.buyer.id,
          event_id: o.event.id,
          provider: "VNPAY",
          amount_vnd: o.total,
          status: succeeded ? "SUCCEEDED" : "FAILED",
          idempotency_key: detId(`pay-key:${o.id}`),
          request_hash: sha(`seed-demo:${o.id}`),
          redirect_url: redirectUrl(o),
          expires_at: new Date(o.createdAt.getTime() + 15 * MINUTE),
          paid_at: succeeded ? o.paidAt : null,
          trace_id: detId(`trace:${o.id}`),
          created_at: new Date(o.createdAt.getTime() + 20_000),
          updated_at: o.paidAt ?? new Date(o.createdAt.getTime() + 4 * MINUTE),
          version: 1,
        };
      }),
    );
    await insertMany(
      client,
      "payment_transactions",
      withPayment.map((o) => {
        const succeeded = o.status === "CONFIRMED";
        return {
          id: detId(`txn:${o.id}`),
          payment_id: o.paymentId,
          provider_txn_id: `VNPAY:${o.txnNo}`,
          kind: "PAY",
          signature_valid: true,
          raw_payload: {
            response: succeeded ? "00/00" : "24/02",
            succeeded,
            provider_txn_id: o.txnNo,
            bank_code: o.bank,
          },
          received_at: o.paidAt ?? new Date(o.createdAt.getTime() + 4 * MINUTE),
          created_at: o.paidAt ?? new Date(o.createdAt.getTime() + 4 * MINUTE),
        };
      }),
    );
    for (const o of confirmed) {
      const msg = message(
        "PaymentSucceeded",
        {
          payment_id: o.paymentId,
          purpose: "ORDER",
          order_id: o.id,
          amount_vnd: o.total,
          provider: "VNPAY",
          provider_txn_id: o.txnNo,
          paid_at: iso(o.paidAt),
        },
        { at: o.paidAt, tenant: o.event.organizerId },
      );
      await outbox(client, msg, o.id);
    }
  });
  info(`payment: ${confirmed.length} thanh toán VNPay thành công, PaymentSucceeded đã vào outbox`);

  await drainOutbox("payment");
  await waitFor(
    "finance ghi nhận cổng thanh toán của mọi payment",
    async () =>
      (await q("finance", "SELECT count(*)::int n FROM payment_providers"))[0].n >=
      confirmed.length,
    { timeoutMs: 600_000 },
  );

  // ---- OrderConfirmed ----
  await tx("booking", async (client) => {
    for (const o of confirmed) {
      const at = new Date(o.paidAt.getTime() + 2000);
      const msg = message(
        "OrderConfirmed",
        {
          order_id: o.id,
          user_id: o.buyer.id,
          event_id: o.event.id,
          payment_id: o.paymentId,
          items: [...o.items]
            .sort((a, b) => a.id.localeCompare(b.id))
            .map((i) => ({
              order_item_id: i.id,
              item_type: i.type,
              ref_id: i.refId,
              quantity: i.quantity,
              unit_price_vnd: i.unitPrice,
            })),
          ticket_amount_vnd: o.ticketAmount,
          merch_amount_vnd: o.merchAmount,
          total_amount_vnd: o.total,
          confirmed_at: iso(at),
        },
        { at, tenant: o.event.organizerId },
      );
      await outbox(client, msg, o.id);
    }
  });
  info(`booking: ${confirmed.length} OrderConfirmed đã vào outbox; chờ consumer xử lý...`);
  await drainOutbox("booking");

  const tickets = ticketCount(confirmed);
  await waitFor(
    `ticket phát đủ ${tickets} vé`,
    async () => (await q("ticket", "SELECT count(*)::int n FROM tickets"))[0].n >= tickets,
    { timeoutMs: 900_000, everyMs: 3000 },
  );
  await waitFor(
    "finance ghi doanh thu cho mọi đơn",
    async () =>
      (await q("finance", "SELECT count(*)::int n FROM finance_orders"))[0].n >= confirmed.length,
    { timeoutMs: 900_000, everyMs: 3000 },
  );
  await waitFor(
    "merch commit kho + tạo mã nhận hàng",
    async () =>
      (await q("merch", "SELECT count(*)::int n FROM pickups"))[0].n >= merchOrders.length,
    { timeoutMs: 600_000, everyMs: 3000 },
  );
  info(
    `đã phát ${tickets} vé, ghi doanh thu ${confirmed.length} đơn, ${merchOrders.length} mã nhận merch`,
  );
}

/** Sự kiện bị hủy: hoàn tiền toàn bộ đơn (refund SUCCEEDED) → RefundCompleted, rồi EventCancelled. */
export async function seedCancellation(plan) {
  for (const event of plan.events.filter((e) => e.status === "CANCELLED")) {
    const orders = plan.orders.filter((o) => o.event === event && o.status === "CONFIRMED");
    const batchId = detId(`refund-batch:${event.key}`);
    const refundedAt = new Date(event.cancelledAt.getTime() + 26 * 3600_000);
    await tx("payment", async (client) => {
      // Đánh dấu trước refund_events đã hủy ở version 4: EventCancelled đến sau không tạo lô hoàn tiền thứ hai.
      await client.query(
        "UPDATE refund_events SET cancelled=true, event_version=4, updated_at=$2, version=version+1 WHERE id=$1",
        [event.id, event.cancelledAt],
      );
      await insertMany(client, "refund_batches", [
        {
          id: batchId,
          event_id: event.id,
          reason: "EVENT_CANCELLED",
          status: "PENDING",
          created_by: "00000000-0000-4000-8000-000000000001",
          created_at: event.cancelledAt,
          updated_at: refundedAt,
          version: 1,
          automatic: true,
        },
      ]);
      await insertMany(
        client,
        "refunds",
        orders.map((o, i) => ({
          id: detId(`refund:${o.id}`),
          payment_id: o.paymentId,
          batch_id: batchId,
          amount_vnd: o.total,
          reason: "EVENT_CANCELLED",
          status: "SUCCEEDED",
          attempts: 1,
          provider_refund_id: `VNPAY-RF:${o.txnNo}`,
          created_at: event.cancelledAt,
          updated_at: new Date(refundedAt.getTime() + i * 20_000),
          sent_at: new Date(refundedAt.getTime() + i * 20_000),
          trace_id: `refund:${event.key}`,
          version: 2,
        })),
      );
      for (const [i, o] of orders.entries()) {
        const at = new Date(refundedAt.getTime() + i * 20_000);
        o.refundedAt = at;
        const msg = message(
          "RefundCompleted",
          {
            refund_id: detId(`refund:${o.id}`),
            payment_id: o.paymentId,
            order_id: o.id,
            amount_vnd: o.total,
            batch_id: batchId,
          },
          { at, tenant: event.organizerId },
        );
        await outbox(client, msg, o.id);
      }
    });
    await tx("event", async (client) => {
      const msg = message(
        "EventCancelled",
        {
          event_id: event.id,
          organizer_id: event.organizerId,
          reason: event.cancelReason,
          event_version: 4,
        },
        { at: event.cancelledAt, tenant: event.organizerId, version: 2 },
      );
      await outbox(client, msg, event.id);
    });
    await drainOutbox("payment");
    await drainOutbox("event");
    await waitFor(`hoàn tiền ${orders.length} đơn của "${event.title}"`, async () => {
      const booking = (
        await q(
          "booking",
          "SELECT count(*)::int n FROM orders WHERE event_id=$1 AND status='REFUNDED'",
          [event.id],
        )
      )[0].n;
      const tickets = (
        await q(
          "ticket",
          "SELECT count(*)::int n FROM tickets WHERE event_id=$1 AND status NOT IN ('REFUNDED')",
          [event.id],
        )
      )[0].n;
      return booking === orders.length && tickets === 0;
    });
    info(
      `"${event.title}": hủy, hoàn ${orders.length} đơn (${orders.reduce((a, o) => a + o.total, 0).toLocaleString("vi-VN")}đ)`,
    );
  }
}
