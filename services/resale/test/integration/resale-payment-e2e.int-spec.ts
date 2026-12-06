import { randomUUID } from "node:crypto";
import request from "supertest";
import { newMessage, parseMessage, Topics } from "@ticketing/event-contracts";
import { startKafka } from "../../../ticket/test/support/kafka";
import {
  fixture as paymentFixture,
  Fixture as PaymentFixture,
} from "../../../payment/test/support/payment";
import { listingStack } from "../support/listing-stack";
import { sale } from "../support/purchase-stack";

async function eventually(check: () => Promise<boolean>, label: string): Promise<void> {
  const deadline = Date.now() + 45000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

/**
 * Resale + Payment + Ticket là ba ứng dụng thật, mỗi cái một Postgres riêng, nối với nhau chỉ qua một broker Kafka thật
 * (Outbox relay → topic → Inbox consumer). Không có tin nhắn nào được bơm tay trừ sự kiện lifecycle của Event service.
 */
describe("S-405/S-501 Resale + Payment + Ticket over real Kafka", () => {
  let broker: Awaited<ReturnType<typeof startKafka>>;
  let stack: Awaited<ReturnType<typeof listingStack>>;
  let pay: PaymentFixture;
  const seen: { topic: string; key: string; message: ReturnType<typeof parseMessage> }[] = [];
  let stopObserver: () => Promise<void>;

  beforeAll(async () => {
    broker = await startKafka();
    const admin = broker.kafka.admin();
    await admin.connect();
    try {
      await admin.createTopics({
        topics: [
          Topics.BOOKING_ORDERS,
          Topics.PAYMENT_EVENTS,
          Topics.EVENT_LIFECYCLE,
          Topics.RESALE_EVENTS,
          Topics.TICKET_EVENTS,
          Topics.AUDIT_EVENTS,
          `${Topics.BOOKING_ORDERS}.dlq`,
          `${Topics.PAYMENT_EVENTS}.dlq`,
          `${Topics.EVENT_LIFECYCLE}.dlq`,
          `${Topics.RESALE_EVENTS}.dlq`,
          `${Topics.TICKET_EVENTS}.dlq`,
        ].map((topic) => ({ topic, numPartitions: 1 })),
        waitForLeaders: true,
      });
    } finally {
      await admin.disconnect();
    }
    const brokers = broker.brokers.join(",");
    pay = await paymentFixture({
      PAYMENT_WORKERS_ENABLED: "true",
      KAFKA_BROKERS: brokers,
      REFUND_RATE_PER_SEC: 1000000,
    });
    stack = await listingStack(
      {
        RESALE_WORKERS_ENABLED: "true",
        KAFKA_BROKERS: brokers,
        RESALE_ORDER_SWEEP_POLL_MS: 100,
        RESALE_ESCROW_RELEASE_POLL_MS: 100,
      },
      { TICKET_WORKERS_ENABLED: "true", KAFKA_BROKERS: brokers },
    );
    const observer = broker.kafka.consumer({ groupId: `e2e-observer-${randomUUID()}` });
    await observer.connect();
    await observer.subscribe({
      topics: [Topics.PAYMENT_EVENTS, Topics.RESALE_EVENTS, Topics.TICKET_EVENTS],
      fromBeginning: true,
    });
    await observer.run({
      eachMessage: async ({ topic, message }) => {
        seen.push({
          topic,
          key: message.key!.toString(),
          message: parseMessage(JSON.parse(message.value!.toString())),
        });
      },
    });
    stopObserver = () => observer.disconnect();
  });
  afterAll(async () => {
    await stopObserver?.();
    await stack?.close();
    await pay?.close();
    await broker?.stop();
  });

  const count = (type: string, orderId: string) =>
    seen.filter(
      ({ message }) =>
        message.type === type &&
        (message.data as { resale_order_id?: string }).resale_order_id === orderId,
    ).length;

  /** Observer nhận trễ hơn consumer nên đợi số lượng ổn định thay vì đọc ngay. */
  const expectCount = async (type: string, orderId: string, expected: number) => {
    await eventually(async () => count(type, orderId) === expected, `${expected}x ${type}`);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(count(type, orderId)).toBe(expected);
  };

  /** Người mua tạo payment bằng API Payment thật; payable đến qua Kafka nên thử lại tới khi sẵn sàng. */
  async function payFor(buyerId: string, orderId: string): Promise<void> {
    const token = await pay.token(buyerId);
    const key = randomUUID();
    await eventually(async () => {
      const response = await request(pay.app.getHttpServer())
        .post("/v1/payments")
        .set("Authorization", `Bearer ${token}`)
        .set("Idempotency-Key", key)
        .send({ resale_order_id: orderId, provider: "MOCK" });
      if (response.status === 409 && response.body.code === "ORDER_NOT_READY") return false;
      expect(response.status).toBe(201);
      return true;
    }, "payable created from ResaleOrderAwaitingPayment");
  }

  it("buy → pay → escrow → ticket transfer → QR switch → release, with every message handled once", async () => {
    const current = await sale(stack);
    const order = await current.order();
    await payFor(current.buyerId, order.id);

    await eventually(
      async () => (await current.orderRow(order.id)).status === "COMPLETED",
      "order COMPLETED",
    );
    expect(await current.listingStatus()).toBe("SOLD");
    const escrow = await current.sql<{ status: string; amount_vnd: string; payment_id: string }>(
      "SELECT status,amount_vnd::text,payment_id FROM escrow_holds WHERE resale_order_id=$1",
      [order.id],
    );
    expect(escrow).toEqual([expect.objectContaining({ status: "HELD", amount_vnd: "120" })]);
    const payment = await pay.row(order.id);
    expect(payment).toMatchObject({ purpose: "RESALE", status: "SUCCEEDED", amount_vnd: "120" });
    expect(escrow[0].payment_id).toBe(payment.id);

    // Mỗi sự kiện của luồng chỉ xuất hiện một lần dù IPN mock được gửi trùng.
    await expectCount("PaymentSucceeded", order.id, 1);
    await expectCount("ResaleOrderAwaitingPayment", order.id, 1);
    await expectCount("ResaleCompleted", order.id, 1);
    await expectCount("TicketTransferred", order.id, 1);
    // Key Kafka theo hợp đồng: ResaleCompleted → listing_id, PaymentSucceeded → order id của payment.
    expect(
      seen.find(
        ({ message }) =>
          message.type === "ResaleCompleted" && message.data.resale_order_id === order.id,
      )!.key,
    ).toBe(current.listing.id);

    // Ticket thật: vé sang người mua, secret_version 2, người bán mất quyền, người mua có QR mới.
    const ticket = (
      await stack.ticket.repo.pool.query(
        "SELECT owner_user_id,status,secret_version FROM tickets WHERE id=$1",
        [current.listing.ticket_id],
      )
    ).rows[0];
    expect(ticket).toEqual({ owner_user_id: current.buyerId, status: "ACTIVE", secret_version: 2 });
    const ticketServer = stack.ticket.app.getHttpServer();
    await request(ticketServer)
      .get(`/v1/tickets/${current.listing.ticket_id}/token`)
      .auth(current.seller.token, { type: "bearer" })
      .expect(404);
    expect(
      (
        await request(ticketServer)
          .get(`/v1/tickets/${current.listing.ticket_id}/token`)
          .auth(current.buyerToken, { type: "bearer" })
          .expect(200)
      ).body.secret_version,
    ).toBe(2);

    // Event service báo sự kiện đã kết thúc hơn 24 giờ → worker giải ngân.
    const producer = broker.kafka.producer();
    await producer.connect();
    try {
      await producer.send({
        topic: Topics.EVENT_LIFECYCLE,
        acks: -1,
        messages: [
          {
            key: current.listing.event_id,
            value: JSON.stringify(
              newMessage("EventApproved", {
                event_id: current.listing.event_id,
                organizer_id: current.seller.order.tenant_id,
                title: "Synthetic",
                start_at: "2026-11-12T00:00:00.000Z",
                end_at: new Date(Date.now() - 48 * 3600_000).toISOString(),
                event_version: 1,
                ticket_classes: [],
                sale_phases: [],
              }),
            ),
          },
        ],
      });
    } finally {
      await producer.disconnect();
    }
    await eventually(
      async () =>
        (
          await current.sql<{ status: string }>(
            "SELECT status FROM escrow_holds WHERE resale_order_id=$1",
            [order.id],
          )
        )[0].status === "RELEASED",
      "escrow RELEASED",
    );
    await expectCount("ResaleEscrowReleased", order.id, 1);
  });

  it("late payment → ResaleRefundRequested → Payment refund → ResaleRefundCompleted → order REFUNDED, ticket untouched", async () => {
    const current = await sale(stack);
    const order = await current.order();
    // Chờ payable sang Payment rồi để đơn hết hạn phía Resale trước khi người mua trả tiền.
    await eventually(
      async () =>
        (await pay.repo.pool.query("SELECT 1 FROM payables WHERE ref_id=$1", [order.id]))
          .rowCount === 1,
      "payable in Payment",
    );
    await current.sql("UPDATE resale_orders SET expires_at=now()-interval '1 second' WHERE id=$1", [
      order.id,
    ]);
    await eventually(
      async () => (await current.orderRow(order.id)).status === "EXPIRED",
      "order EXPIRED",
    );
    await payFor(current.buyerId, order.id);

    await eventually(
      async () => (await current.orderRow(order.id)).status === "REFUNDED",
      "order REFUNDED",
    );
    const payment = await pay.row(order.id);
    expect(await current.orderRow(order.id)).toMatchObject({
      payment_id: payment.id,
      failure_code: "LATE_PAYMENT",
    });
    expect(
      (
        await pay.repo.pool.query(
          "SELECT status,reason,batch_id FROM refunds WHERE payment_id=$1",
          [payment.id],
        )
      ).rows,
    ).toEqual([{ status: "SUCCEEDED", reason: "LATE_PAYMENT", batch_id: null }]);
    await expectCount("ResaleRefundRequested", order.id, 1);
    await expectCount("ResaleRefundCompleted", order.id, 1);
    await expectCount("ResaleCompleted", order.id, 0);
    expect(
      await current.sql("SELECT status FROM resale_refunds WHERE payment_id=$1", [payment.id]),
    ).toEqual([{ status: "COMPLETED" }]);
    expect(
      await current.sql("SELECT 1 FROM escrow_holds WHERE resale_order_id=$1", [order.id]),
    ).toHaveLength(0);
    // Vé chưa chuyển quyền, listing vẫn bán được.
    expect(await current.listingStatus()).toBe("ACTIVE");
    expect(
      (
        await stack.ticket.repo.pool.query(
          "SELECT owner_user_id,secret_version FROM tickets WHERE id=$1",
          [current.listing.ticket_id],
        )
      ).rows[0],
    ).toEqual({ owner_user_id: current.seller.order.data.user_id, secret_version: 1 });
  });

  it("ticket unusable at transfer time → TicketTransferFailed → TRANSFER_FAILED refund → order REFUNDED, buyer never gets the ticket", async () => {
    const current = await sale(stack);
    // Vé bị thu hồi phía Ticket sau khi niêm yết, trước khi Resale biết (giả lập cửa sổ đua).
    await stack.ticket.repo.pool.query("UPDATE tickets SET status='REVOKED' WHERE id=$1", [
      current.listing.ticket_id,
    ]);
    const order = await current.order();
    await payFor(current.buyerId, order.id);

    await eventually(
      async () => (await current.orderRow(order.id)).status === "REFUNDED",
      "order REFUNDED",
    );
    const payment = await pay.row(order.id);
    expect(await current.orderRow(order.id)).toMatchObject({
      payment_id: payment.id,
      failure_code: "TRANSFER_FAILED",
    });
    expect(
      (
        await pay.repo.pool.query("SELECT status,reason FROM refunds WHERE payment_id=$1", [
          payment.id,
        ])
      ).rows,
    ).toEqual([{ status: "SUCCEEDED", reason: "TRANSFER_FAILED" }]);
    await expectCount("PaymentSucceeded", order.id, 1);
    await expectCount("ResaleCompleted", order.id, 1);
    await expectCount("TicketTransferFailed", order.id, 1);
    await expectCount("ResaleRefundRequested", order.id, 1);
    await expectCount("ResaleRefundCompleted", order.id, 1);
    await expectCount("TicketTransferred", order.id, 0);
    expect(
      await current.sql("SELECT status FROM escrow_holds WHERE resale_order_id=$1", [order.id]),
    ).toEqual([{ status: "REFUNDED" }]);
    expect(
      (
        await stack.ticket.repo.pool.query(
          "SELECT owner_user_id,secret_version FROM tickets WHERE id=$1",
          [current.listing.ticket_id],
        )
      ).rows[0],
    ).toEqual({ owner_user_id: current.seller.order.data.user_id, secret_version: 1 });
  });

  it("admin refunds a disputed sale → Payment refunds the buyer → Resale closes → Ticket revokes the buyer's ticket", async () => {
    const current = await sale(stack);
    const order = await current.order();
    await payFor(current.buyerId, order.id);
    await eventually(
      async () => (await current.orderRow(order.id)).status === "COMPLETED",
      "order COMPLETED",
    );
    const server = stack.resale.app.getHttpServer();
    const dispute = await request(server)
      .post(`/v1/resale-orders/${order.id}/disputes`)
      .auth(current.buyerToken, { type: "bearer" })
      .set("Idempotency-Key", randomUUID())
      .send({ reason: "Vé không vào được cổng" })
      .expect(201);
    const admin = await stack.ticket.token(randomUUID(), ["ADMIN"]);
    await request(server)
      .post(`/v1/admin/resale-disputes/${dispute.body.id}/resolve`)
      .auth(admin, { type: "bearer" })
      .send({ decision: "REFUND", resolution: "Hoàn tiền người mua" })
      .expect(201);

    await eventually(
      async () => (await current.orderRow(order.id)).status === "REFUNDED",
      "order REFUNDED",
    );
    const payment = await pay.row(order.id);
    expect(
      (
        await pay.repo.pool.query("SELECT status,reason FROM refunds WHERE payment_id=$1", [
          payment.id,
        ])
      ).rows,
    ).toEqual([{ status: "SUCCEEDED", reason: "ADMIN_DISPUTE" }]);
    expect(
      await current.sql("SELECT status FROM escrow_holds WHERE resale_order_id=$1", [order.id]),
    ).toEqual([{ status: "REFUNDED" }]);
    await eventually(
      async () =>
        (
          await stack.ticket.repo.pool.query("SELECT status FROM tickets WHERE id=$1", [
            current.listing.ticket_id,
          ])
        ).rows[0].status === "REFUNDED",
      "ticket revoked after the refund",
    );
    await expectCount("ResaleRefundRequested", order.id, 1);
    await expectCount("ResaleRefundCompleted", order.id, 1);
    await expectCount("ResaleEscrowReleased", order.id, 0);
    await request(stack.ticket.app.getHttpServer())
      .get(`/v1/tickets/${current.listing.ticket_id}/token`)
      .auth(current.buyerToken, { type: "bearer" })
      .expect(409);
  });
});
