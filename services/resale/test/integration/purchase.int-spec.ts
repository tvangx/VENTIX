import { randomUUID } from "node:crypto";
import request from "supertest";
import { newMessage, parseMessage } from "@ticketing/event-contracts";
import { listingStack } from "../support/listing-stack";
import { sale, Stack } from "../support/purchase-stack";

describe("S-405 purchase, escrow and ownership transfer", () => {
  let stack: Stack;
  beforeAll(async () => {
    stack = await listingStack();
  });
  afterAll(async () => {
    await stack?.close();
  });

  it("creates one idempotent order at the server price and reserves the listing", async () => {
    const current = await sale(stack, 110);
    const server = stack.resale.app.getHttpServer();
    await request(server).post(`/v1/listings/${current.listing.id}/purchase`).expect(401);
    await request(server)
      .post(`/v1/listings/${current.listing.id}/purchase`)
      .auth(current.buyerToken, { type: "bearer" })
      .expect(400);
    await current.purchase(randomUUID(), current.seller.token).expect(422);
    await current.purchase(randomUUID(), current.buyerToken, randomUUID()).expect(404);

    const key = randomUUID();
    const first = await current.purchase(key).expect(200);
    expect(first.headers["cache-control"]).toBe("private, no-store");
    expect(first.body).toMatchObject({
      listing_id: current.listing.id,
      ticket_id: current.listing.ticket_id,
      amount_vnd: "110",
      status: "AWAITING_PAYMENT",
    });
    expect((await current.purchase(key).expect(200)).body).toEqual(first.body);
    expect(
      (await current.purchase(key, current.buyerToken, randomUUID()).expect(404)).body.code,
    ).toBe("LISTING_NOT_FOUND");
    const events = await current.outbox("ResaleOrderAwaitingPayment", first.body.id);
    expect(events).toHaveLength(1);
    expect(parseMessage(events[0].payload)).toMatchObject({
      type: "ResaleOrderAwaitingPayment",
      data: {
        resale_order_id: first.body.id,
        listing_id: current.listing.id,
        buyer_id: current.buyerId,
        event_id: current.listing.event_id,
        amount_vnd: 110,
      },
    });
    // Người mua khác, hủy từ người bán và tìm kiếm đều thấy listing đã được giữ chỗ.
    const other = await stack.ticket.token(randomUUID());
    expect((await current.purchase(randomUUID(), other).expect(409)).body.code).toBe(
      "LISTING_RESERVED",
    );
    expect((await current.seller.cancel(current.listing.id).expect(409)).body.code).toBe(
      "LISTING_RESERVED",
    );
    const found = await request(server)
      .get("/v1/listings")
      .auth(other, { type: "bearer" })
      .query({ event_id: current.listing.event_id })
      .expect(200);
    expect(found.body.items).toHaveLength(0);
    // Chỉ người mua hoặc người bán đọc được đơn.
    await request(server)
      .get(`/v1/resale-orders/${first.body.id}`)
      .auth(current.buyerToken, { type: "bearer" })
      .expect(200);
    await request(server)
      .get(`/v1/resale-orders/${first.body.id}`)
      .auth(current.seller.token, { type: "bearer" })
      .expect(200);
    await request(server)
      .get(`/v1/resale-orders/${first.body.id}`)
      .auth(other, { type: "bearer" })
      .expect(404);
  });

  it("exposes ticket kind and seat references on listings", async () => {
    const current = await sale(stack);
    const ticket = (
      await stack.ticket.repo.pool.query<{ item_type: string; ref_id: string; seat_id: string }>(
        "SELECT item_type,ref_id,seat_id FROM tickets WHERE id=$1",
        [current.listing.ticket_id],
      )
    ).rows[0];
    const server = stack.resale.app.getHttpServer();
    const found = await request(server)
      .get("/v1/listings")
      .auth(current.buyerToken, { type: "bearer" })
      .query({ event_id: current.listing.event_id })
      .expect(200);
    expect(found.body.items).toHaveLength(1);
    expect(found.body.items[0]).toMatchObject({
      id: current.listing.id,
      item_type: "TICKET_SEAT",
      ref_id: ticket.ref_id,
      seat_id: ticket.seat_id,
    });
    const mine = await request(server)
      .get("/v1/listings/me")
      .auth(current.seller.token, { type: "bearer" })
      .expect(200);
    expect(mine.body.items[0]).toMatchObject({ item_type: "TICKET_SEAT", seat_id: ticket.seat_id });
  });

  it("holds escrow on payment, emits ResaleCompleted, and the Ticket transfer revokes the old QR", async () => {
    const current = await sale(stack);
    const order = await current.order();
    const payment = current.succeeded(order.id);
    expect(await current.pay(payment)).toBe("processed");
    expect(await current.pay(payment)).toBe("duplicate");
    expect(await current.pay({ ...payment, message_id: randomUUID() })).toBe("processed");

    expect(await current.orderRow(order.id)).toMatchObject({
      status: "PAID",
      payment_id: payment.data.payment_id,
    });
    expect(await current.listingStatus()).toBe("SOLD");
    const escrow = await current.sql(
      "SELECT status,amount_vnd::text,payment_id,seller_id,buyer_id FROM escrow_holds WHERE resale_order_id=$1",
      [order.id],
    );
    expect(escrow).toEqual([
      {
        status: "HELD",
        amount_vnd: "120",
        payment_id: payment.data.payment_id,
        seller_id: current.seller.order.data.user_id,
        buyer_id: current.buyerId,
      },
    ]);
    const completed = await current.outbox("ResaleCompleted");
    const mine = completed.filter(
      (row) => (row.payload.data as { resale_order_id: string }).resale_order_id === order.id,
    );
    expect(mine).toHaveLength(1);
    const message = parseMessage(mine[0].payload);
    expect(message).toMatchObject({
      type: "ResaleCompleted",
      trace_id: "s405-payment-trace",
      data: {
        listing_id: current.listing.id,
        ticket_id: current.listing.ticket_id,
        seller_id: current.seller.order.data.user_id,
        buyer_id: current.buyerId,
        amount_vnd: 120,
      },
    });
    // Cancel sau khi bán bị chặn.
    expect((await current.seller.cancel(current.listing.id).expect(409)).body.code).toBe(
      "LISTING_NOT_CANCELLABLE",
    );

    // Ticket nhận ResaleCompleted → chuyển quyền → TicketTransferred quay lại Resale.
    expect(await stack.ticket.deliver(mine[0].payload)).toBe("processed");
    const transferred = (
      await stack.ticket.repo.pool.query(
        "SELECT payload FROM outbox_events WHERE event_type='TicketTransferred' AND message_key=$1",
        [current.listing.ticket_id],
      )
    ).rows;
    expect(transferred).toHaveLength(1);
    expect(await stack.deliver(transferred[0].payload)).toBe("processed");
    expect(await stack.deliver(transferred[0].payload)).toBe("duplicate");
    expect((await current.orderRow(order.id)).status).toBe("COMPLETED");
    const state = (
      await stack.ticket.repo.pool.query(
        "SELECT owner_user_id,status,secret_version FROM tickets WHERE id=$1",
        [current.listing.ticket_id],
      )
    ).rows[0];
    expect(state).toEqual({ owner_user_id: current.buyerId, status: "ACTIVE", secret_version: 2 });
    // Người bán không còn xem được vé, người mua nhận QR mới (secret_version 2).
    const ticketServer = stack.ticket.app.getHttpServer();
    await request(ticketServer)
      .get(`/v1/tickets/${current.listing.ticket_id}/token`)
      .auth(current.seller.token, { type: "bearer" })
      .expect(404);
    const fresh = await request(ticketServer)
      .get(`/v1/tickets/${current.listing.ticket_id}/token`)
      .auth(current.buyerToken, { type: "bearer" })
      .expect(200);
    expect(fresh.body.secret_version).toBe(2);
    expect(
      (
        await stack.ticket.repo.pool.query(
          "SELECT 1 FROM ticket_secrets WHERE ticket_id=$1 AND version=1 AND revoked_at IS NOT NULL",
          [current.listing.ticket_id],
        )
      ).rowCount,
    ).toBe(1);
  });

  it("dead-letters inconsistent payments and never completes the order", async () => {
    const current = await sale(stack);
    const order = await current.order();
    expect(await current.pay(current.succeeded(order.id, { amount_vnd: 119 }))).toBe(
      "dead-lettered",
    );
    expect(await current.pay(current.succeeded(randomUUID()))).toBe("dead-lettered");
    expect(await current.pay(current.succeeded(order.id, {}, randomUUID()))).toBe("dead-lettered");
    expect(await current.pay(current.succeeded(order.id, { resale_order_id: undefined }))).toBe(
      "dead-lettered",
    );
    expect((await current.orderRow(order.id)).status).toBe("AWAITING_PAYMENT");
    // PaymentFailed và thanh toán đơn thường không đổi đơn resale.
    await current.pay(
      newMessage("PaymentFailed", {
        payment_id: randomUUID(),
        purpose: "RESALE" as const,
        resale_order_id: order.id,
        reason: "DECLINED",
      }),
    );
    await current.pay(
      current.succeeded(order.id, {
        purpose: "ORDER",
        order_id: randomUUID(),
        resale_order_id: undefined,
      }),
    );
    expect((await current.orderRow(order.id)).status).toBe("AWAITING_PAYMENT");
    expect(await current.listingStatus()).toBe("ACTIVE");
    expect(
      await current.sql("SELECT 1 FROM escrow_holds WHERE resale_order_id=$1", [order.id]),
    ).toHaveLength(0);

    // Thanh toán đúng, sau đó một thanh toán thứ hai khác payment_id cho cùng đơn (đã có escrow).
    expect(await current.pay(current.succeeded(order.id))).toBe("processed");
    // Thanh toán thứ hai không vào DLQ nữa: được hoàn riêng (xem resale-refund.int-spec).
    expect(await current.pay(current.succeeded(order.id))).toBe("processed");
    expect(
      await current.sql("SELECT 1 FROM escrow_holds WHERE resale_order_id=$1", [order.id]),
    ).toHaveLength(1);
  });

  it("does not revive an expired order: late payment becomes REFUND_REQUIRED and the listing can be sold again", async () => {
    const current = await sale(stack);
    const order = await current.order();
    await current.sql("UPDATE resale_orders SET expires_at=now()-interval '1 second' WHERE id=$1", [
      order.id,
    ]);
    const service = (await import("../../src/modules/orders/resale-order.service"))
      .ResaleOrderService;
    expect(await stack.resale.app.get(service).expireDue()).toBeGreaterThanOrEqual(1);
    expect((await current.orderRow(order.id)).status).toBe("EXPIRED");
    const late = current.succeeded(order.id);
    expect(await current.pay(late)).toBe("processed");
    expect(await current.orderRow(order.id)).toMatchObject({
      status: "REFUND_REQUIRED",
      payment_id: late.data.payment_id,
      failure_code: "LATE_PAYMENT",
    });
    expect(await current.listingStatus()).toBe("ACTIVE");
    expect(
      await current.sql("SELECT 1 FROM escrow_holds WHERE resale_order_id=$1", [order.id]),
    ).toHaveLength(0);
    const completed = (await current.outbox("ResaleCompleted")).filter(
      (row) => (row.payload.data as { resale_order_id: string }).resale_order_id === order.id,
    );
    expect(completed).toHaveLength(0);
    // Listing bán lại được cho người mua khác sau khi đơn hết hạn.
    await current.purchase(randomUUID(), await stack.ticket.token(randomUUID())).expect(200);
  });

  it("refunds-required when the ticket is revoked while an order awaits payment", async () => {
    const current = await sale(stack);
    const order = await current.order();
    const revoked = newMessage(
      "TicketRevoked",
      { ticket_id: current.listing.ticket_id, reason: "EVENT_CANCELLED" },
      { version: 1, tenant_id: current.seller.order.tenant_id },
    );
    expect(await stack.deliver(revoked)).toBe("processed");
    expect(await current.listingStatus()).toBe("CANCELLED");
    const payment = current.succeeded(order.id);
    expect(await current.pay(payment)).toBe("processed");
    expect(await current.orderRow(order.id)).toMatchObject({
      status: "REFUND_REQUIRED",
      failure_code: "LISTING_UNAVAILABLE",
    });
    expect(
      await current.sql("SELECT 1 FROM escrow_holds WHERE resale_order_id=$1", [order.id]),
    ).toHaveLength(0);
  });

  it("rolls back order, listing and escrow when the ResaleCompleted Outbox write fails", async () => {
    const current = await sale(stack);
    const order = await current.order();
    const payment = current.succeeded(order.id);
    await stack.resale.admin.query(
      "ALTER TABLE outbox_events ADD CONSTRAINT synthetic_sale_failure CHECK (event_type <> 'ResaleCompleted') NOT VALID",
    );
    try {
      expect(await current.pay(payment)).toBe("dead-lettered");
    } finally {
      await stack.resale.admin.query(
        "ALTER TABLE outbox_events DROP CONSTRAINT synthetic_sale_failure",
      );
    }
    expect((await current.orderRow(order.id)).status).toBe("AWAITING_PAYMENT");
    expect(await current.listingStatus()).toBe("ACTIVE");
    expect(
      await current.sql("SELECT 1 FROM escrow_holds WHERE resale_order_id=$1", [order.id]),
    ).toHaveLength(0);
    expect(await current.pay({ ...payment, message_id: randomUUID() })).toBe("processed");
    expect(await current.listingStatus()).toBe("SOLD");
  });

  it("rejects transfer confirmations that do not match the order", async () => {
    const current = await sale(stack);
    const order = await current.order();
    expect(await current.pay(current.succeeded(order.id))).toBe("processed");
    const transferred = (data: Record<string, unknown>) =>
      newMessage(
        "TicketTransferred",
        {
          ticket_id: current.listing.ticket_id,
          from_user_id: current.seller.order.data.user_id,
          to_user_id: current.buyerId,
          secret_version: 2,
          resale_order_id: order.id,
          ...data,
        },
        { tenant_id: current.seller.order.tenant_id },
      );
    expect(await stack.deliver(transferred({ to_user_id: randomUUID() }))).toBe("dead-lettered");
    expect(await stack.deliver(transferred({ resale_order_id: randomUUID() }))).toBe(
      "dead-lettered",
    );
    expect((await current.orderRow(order.id)).status).toBe("PAID");
    expect(await stack.deliver(transferred({}))).toBe("processed");
    expect((await current.orderRow(order.id)).status).toBe("COMPLETED");
  });
});
