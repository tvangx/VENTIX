import { randomUUID } from "node:crypto";
import request from "supertest";
import { newMessage, parseMessage } from "@ticketing/event-contracts";
import { fixture } from "../support/ticket";
import { transferFixture, internalKey } from "../support/resale-transfer";

describe("S-405 resale ownership transfer", () => {
  let context: Awaited<ReturnType<typeof fixture>>;
  beforeAll(async () => {
    context = await fixture({ INTERNAL_API_KEY: internalKey });
  });
  afterAll(async () => {
    await context?.close();
  });

  it("moves the ticket to the buyer, bumps secret_version, revokes the old QR and issues a new one", async () => {
    const setup = await transferFixture(context);
    const oldQr = await setup.input(setup.ticketId);
    const sale = setup.completed();
    expect(await context.deliver(sale)).toBe("processed");
    expect(await setup.state()).toEqual({
      owner_user_id: sale.data.buyer_id,
      status: "ACTIVE",
      secret_version: 2,
    });
    const secrets = (
      await context.repo.pool.query<{ version: number; revoked: boolean }>(
        "SELECT version,revoked_at IS NOT NULL AS revoked FROM ticket_secrets WHERE ticket_id=$1 ORDER BY version",
        [setup.ticketId],
      )
    ).rows;
    expect(secrets).toEqual([
      { version: 1, revoked: true },
      { version: 2, revoked: false },
    ]);
    expect(
      (
        await context.repo.pool.query("SELECT status FROM ticket_freezes WHERE id=$1", [
          setup.listingId,
        ])
      ).rows[0].status,
    ).toBe("TRANSFERRED");
    const ledger = await context.repo.pool.query(
      "SELECT from_user_id,to_user_id,previous_secret_version,secret_version,resale_order_id FROM ticket_transfers WHERE ticket_id=$1",
      [setup.ticketId],
    );
    expect(ledger.rows).toEqual([
      {
        from_user_id: setup.sellerId,
        to_user_id: sale.data.buyer_id,
        previous_secret_version: 1,
        secret_version: 2,
        resale_order_id: sale.data.resale_order_id,
      },
    ]);
    const outbox = await context.repo.pool.query(
      "SELECT payload FROM outbox_events WHERE event_type='TicketTransferred' AND message_key=$1",
      [setup.ticketId],
    );
    expect(outbox.rowCount).toBe(1);
    const published = parseMessage(outbox.rows[0].payload);
    expect(published).toMatchObject({
      type: "TicketTransferred",
      trace_id: "s405-transfer-trace",
      data: {
        ticket_id: setup.ticketId,
        from_user_id: setup.sellerId,
        to_user_id: sale.data.buyer_id,
        secret_version: 2,
        resale_order_id: sale.data.resale_order_id,
      },
    });

    // Người bán không còn quyền, người mua nhận QR mới theo secret_version 2.
    const server = context.app.getHttpServer();
    await request(server)
      .get(`/v1/tickets/${setup.ticketId}/token`)
      .auth(await context.token(setup.sellerId), { type: "bearer" })
      .expect(404);
    const token = await request(server)
      .get(`/v1/tickets/${setup.ticketId}/token`)
      .auth(await context.token(sale.data.buyer_id), { type: "bearer" })
      .expect(200);
    expect(token.body.secret_version).toBe(2);
    // Check-in: QR cũ (secret_version 1) bị từ chối, QR mới được chấp nhận.
    expect((await setup.scan(oldQr).expect(200)).body.result).toBe("INVALID");
    expect((await setup.scan(await setup.input(setup.ticketId)).expect(200)).body.result).toBe(
      "ACCEPTED",
    );
  });

  it("is idempotent for a repeated message id and for a repeated business key under a new message id", async () => {
    const setup = await transferFixture(context);
    const sale = setup.completed();
    expect(await context.deliver(sale)).toBe("processed");
    expect(await context.deliver(sale)).toBe("duplicate");
    expect(await context.deliver({ ...sale, message_id: randomUUID() })).toBe("processed");
    expect((await setup.state()).secret_version).toBe(2);
    const counts = await context.repo.pool.query(
      `SELECT (SELECT count(*) FROM ticket_transfers WHERE ticket_id=$1::uuid)::int AS transfers,
       (SELECT count(*) FROM outbox_events WHERE event_type='TicketTransferred' AND message_key=$1::text)::int AS events,
       (SELECT count(*) FROM ticket_secrets WHERE ticket_id=$1::uuid)::int AS secrets`,
      [setup.ticketId],
    );
    expect(counts.rows[0]).toEqual({ transfers: 1, events: 1, secrets: 2 });
  });

  it("reports a business failure once, never transfers afterwards, and dead-letters integrity anomalies", async () => {
    const setup = await transferFixture(context);
    const other = await transferFixture(context);
    const failures = async (orderId: string) =>
      (
        await context.repo.pool.query(
          "SELECT payload FROM outbox_events WHERE event_type='TicketTransferFailed' AND payload->'data'->>'resale_order_id'=$1",
          [orderId],
        )
      ).rows;
    const cases: [string, ReturnType<typeof setup.completed>, string][] = [
      ["unknown listing", setup.completed({ listing_id: randomUUID() }), "BINDING_MISMATCH"],
      ["another seller", setup.completed({ seller_id: randomUUID() }), "BINDING_MISMATCH"],
      ["unknown ticket", setup.completed({ ticket_id: randomUUID() }), "TICKET_NOT_FOUND"],
      [
        "listing of another ticket",
        setup.completed({ listing_id: other.listingId }),
        "BINDING_MISMATCH",
      ],
    ];
    for (const [label, message, reason] of cases) {
      expect([label, await context.deliver(message)]).toEqual([label, "processed"]);
      const sent = await failures(message.data.resale_order_id);
      expect([label, sent]).toEqual([label, [expect.anything()]]);
      expect(parseMessage(sent[0].payload)).toMatchObject({
        type: "TicketTransferFailed",
        trace_id: "s405-transfer-trace",
        data: {
          resale_order_id: message.data.resale_order_id,
          listing_id: message.data.listing_id,
          ticket_id: message.data.ticket_id,
          reason,
        },
      });
      // Gửi lại (message_id mới): không phát lần hai.
      expect(await context.deliver({ ...message, message_id: randomUUID() })).toBe("processed");
      expect(await failures(message.data.resale_order_id)).toHaveLength(1);
    }
    // Lỗi toàn vẹn dữ liệu vẫn vào DLQ, không phát sự kiện.
    for (const message of [
      setup.completed({ buyer_id: setup.sellerId }),
      setup.completed({}, randomUUID()),
    ]) {
      expect(await context.deliver(message)).toBe("dead-lettered");
      expect(await failures(message.data.resale_order_id)).toHaveLength(0);
    }
    expect(await setup.state()).toEqual({
      owner_user_id: setup.sellerId,
      status: "FROZEN",
      secret_version: 1,
    });
    expect((await other.state()).owner_user_id).toBe(other.sellerId);
    expect(
      (
        await context.repo.pool.query("SELECT 1 FROM ticket_transfers WHERE ticket_id=$1", [
          setup.ticketId,
        ])
      ).rowCount,
    ).toBe(0);
    await expect(context.repo.pool.query("DELETE FROM ticket_transfer_failures")).rejects.toThrow();
  });

  it("never transfers an order that was already reported as failed", async () => {
    const setup = await transferFixture(context);
    const sale = setup.completed();
    await context.repo.pool.query("UPDATE tickets SET status='REVOKED' WHERE id=$1", [
      setup.ticketId,
    ]);
    expect(await context.deliver(sale)).toBe("processed");
    // Vé "sống lại" (giả lập sửa dữ liệu): đơn đã báo thất bại vẫn không được chuyển quyền.
    await context.repo.pool.query("UPDATE tickets SET status='FROZEN' WHERE id=$1", [
      setup.ticketId,
    ]);
    expect(await context.deliver({ ...sale, message_id: randomUUID() })).toBe("processed");
    expect((await setup.state()).owner_user_id).toBe(setup.sellerId);
    expect(
      (
        await context.repo.pool.query(
          "SELECT 1 FROM outbox_events WHERE event_type='TicketTransferred' AND message_key=$1",
          [setup.ticketId],
        )
      ).rowCount,
    ).toBe(0);
  });

  it("rolls back owner, secrets and ledger when the Outbox write fails, then succeeds on retry", async () => {
    const setup = await transferFixture(context);
    const sale = setup.completed();
    await context.admin.query(
      "ALTER TABLE outbox_events ADD CONSTRAINT synthetic_transfer_failure CHECK (event_type <> 'TicketTransferred') NOT VALID",
    );
    try {
      expect(await context.deliver(sale)).toBe("dead-lettered");
    } finally {
      await context.admin.query(
        "ALTER TABLE outbox_events DROP CONSTRAINT synthetic_transfer_failure",
      );
    }
    expect(await setup.state()).toEqual({
      owner_user_id: setup.sellerId,
      status: "FROZEN",
      secret_version: 1,
    });
    expect(
      (
        await context.repo.pool.query(
          "SELECT 1 FROM ticket_secrets WHERE ticket_id=$1 AND (version>1 OR revoked_at IS NOT NULL)",
          [setup.ticketId],
        )
      ).rowCount,
    ).toBe(0);
    expect(
      (
        await context.repo.pool.query("SELECT 1 FROM ticket_transfers WHERE ticket_id=$1", [
          setup.ticketId,
        ])
      ).rowCount,
    ).toBe(0);
    expect(await context.deliver({ ...sale, message_id: randomUUID() })).toBe("processed");
    expect((await setup.state()).secret_version).toBe(2);
  });

  it("records no failure when the TicketTransferFailed Outbox write fails, then reports it on retry", async () => {
    const setup = await transferFixture(context);
    const sale = setup.completed({ listing_id: randomUUID() });
    await context.admin.query(
      "ALTER TABLE outbox_events ADD CONSTRAINT synthetic_failure_event CHECK (event_type <> 'TicketTransferFailed') NOT VALID",
    );
    try {
      expect(await context.deliver(sale)).toBe("dead-lettered");
    } finally {
      await context.admin.query(
        "ALTER TABLE outbox_events DROP CONSTRAINT synthetic_failure_event",
      );
    }
    expect(
      (
        await context.repo.pool.query(
          "SELECT 1 FROM ticket_transfer_failures WHERE resale_order_id=$1",
          [sale.data.resale_order_id],
        )
      ).rowCount,
    ).toBe(0);
    expect(await context.deliver({ ...sale, message_id: randomUUID() })).toBe("processed");
    expect(
      (
        await context.repo.pool.query(
          "SELECT 1 FROM ticket_transfer_failures WHERE resale_order_id=$1",
          [sale.data.resale_order_id],
        )
      ).rowCount,
    ).toBe(1);
  });

  it("a failed sale never strands a ticket that could be unfrozen, and never touches another listing's freeze", async () => {
    const binding = async (id: string) =>
      (
        await context.repo.pool.query<{ status: string }>(
          "SELECT status FROM ticket_freezes WHERE id=$1",
          [id],
        )
      ).rows[0].status;

    // Freeze đã nhả: vé đã ACTIVE từ lúc nhả, thất bại không đổi gì.
    const released = await transferFixture(context);
    await released.freeze(true).expect(200);
    expect(await context.deliver(released.completed())).toBe("processed");
    expect(await released.state()).toMatchObject({
      status: "ACTIVE",
      owner_user_id: released.sellerId,
    });
    expect(await binding(released.listingId)).toBe("RELEASED");

    // Đơn trỏ tới listing của vé khác: freeze hợp lệ của listing đó không bị đụng tới.
    const victim = await transferFixture(context);
    const foreign = released.completed({ listing_id: victim.listingId });
    expect(await context.deliver(foreign)).toBe("processed");
    expect(await victim.state()).toMatchObject({
      status: "FROZEN",
      owner_user_id: victim.sellerId,
    });
    expect(await binding(victim.listingId)).toBe("FROZEN");
    const sold = victim.completed();
    expect(await context.deliver(sold)).toBe("processed");
    expect((await victim.state()).owner_user_id).toBe(sold.data.buyer_id);

    // Sự kiện đã hủy: vé giữ FROZEN theo ADR-0016 (không tự mở khóa); nhả freeze không đổi quy tắc đó.
    const cancelled = await transferFixture(context);
    expect(
      await context.deliver(
        newMessage(
          "EventCancelled",
          {
            event_id: cancelled.order.data.event_id,
            organizer_id: cancelled.order.tenant_id!,
            reason: "synthetic",
          },
          { tenant_id: cancelled.order.tenant_id },
        ),
      ),
    ).toBe("processed");
    expect(await context.deliver(cancelled.completed())).toBe("processed");
    expect(await cancelled.state()).toMatchObject({
      status: "FROZEN",
      owner_user_id: cancelled.sellerId,
    });
    await cancelled.freeze(true).expect(200);
    expect(await cancelled.state()).toMatchObject({ status: "FROZEN" });
    expect(await binding(cancelled.listingId)).toBe("RELEASED");
  });

  describe("revocation after a resale refund", () => {
    const refunded = (orderId: string, tenant?: string) =>
      newMessage(
        "ResaleRefundCompleted",
        {
          refund_id: randomUUID(),
          payment_id: randomUUID(),
          resale_order_id: orderId,
          amount_vnd: 120,
        },
        { trace_id: "s501-refund-trace", tenant_id: tenant },
      );
    const revocations = async (ticketId: string) =>
      (
        await context.repo.pool.query(
          "SELECT payload FROM outbox_events WHERE event_type='TicketRevoked' AND message_key=$1",
          [ticketId],
        )
      ).rows;

    it("revokes the buyer's ticket exactly once and kills its secrets", async () => {
      const setup = await transferFixture(context);
      const sale = setup.completed();
      expect(await context.deliver(sale)).toBe("processed");
      const refund = refunded(sale.data.resale_order_id, setup.order.tenant_id);
      expect(await context.deliver(refund)).toBe("processed");
      expect(await context.deliver(refund)).toBe("duplicate");
      expect(await context.deliver({ ...refund, message_id: randomUUID() })).toBe("processed");
      expect(await setup.state()).toMatchObject({
        owner_user_id: sale.data.buyer_id,
        status: "REFUNDED",
      });
      expect(
        (
          await context.repo.pool.query(
            "SELECT 1 FROM ticket_secrets WHERE ticket_id=$1 AND revoked_at IS NULL",
            [setup.ticketId],
          )
        ).rowCount,
      ).toBe(0);
      const sent = await revocations(setup.ticketId);
      expect(sent).toHaveLength(1);
      expect(parseMessage(sent[0].payload)).toMatchObject({
        type: "TicketRevoked",
        trace_id: "s501-refund-trace",
        data: { ticket_id: setup.ticketId, reason: "REFUNDED" },
      });
      await request(context.app.getHttpServer())
        .get(`/v1/tickets/${setup.ticketId}/token`)
        .auth(await context.token(sale.data.buyer_id), { type: "bearer" })
        .expect(409);
    });

    it("leaves tickets alone when there is nothing to revoke", async () => {
      // Đơn chưa từng chuyển quyền (thanh toán muộn, chuyển quyền thất bại).
      const none = await transferFixture(context);
      expect(await context.deliver(refunded(randomUUID()))).toBe("processed");
      expect((await none.state()).status).toBe("FROZEN");
      // Vé đã bán tiếp cho người khác: không thu hồi của chủ mới.
      const resold = await transferFixture(context);
      const sale = resold.completed();
      await context.deliver(sale);
      await context.repo.pool.query("UPDATE tickets SET owner_user_id=$2 WHERE id=$1", [
        resold.ticketId,
        randomUUID(),
      ]);
      expect(await context.deliver(refunded(sale.data.resale_order_id))).toBe("processed");
      expect((await resold.state()).status).toBe("ACTIVE");
      // Vé đã check-in giữ nguyên.
      const used = await transferFixture(context);
      const usedSale = used.completed();
      await context.deliver(usedSale);
      await context.repo.pool.query("UPDATE tickets SET status='CHECKED_IN' WHERE id=$1", [
        used.ticketId,
      ]);
      expect(await context.deliver(refunded(usedSale.data.resale_order_id))).toBe("processed");
      expect((await used.state()).status).toBe("CHECKED_IN");
      for (const id of [none.ticketId, resold.ticketId, used.ticketId])
        expect(await revocations(id)).toHaveLength(0);
    });

    it("rolls back the revocation when the Outbox write fails", async () => {
      const setup = await transferFixture(context);
      const sale = setup.completed();
      await context.deliver(sale);
      const refund = refunded(sale.data.resale_order_id);
      await context.admin.query(
        "ALTER TABLE outbox_events ADD CONSTRAINT synthetic_revoke_refund CHECK (event_type <> 'TicketRevoked') NOT VALID",
      );
      try {
        expect(await context.deliver(refund)).toBe("dead-lettered");
      } finally {
        await context.admin.query(
          "ALTER TABLE outbox_events DROP CONSTRAINT synthetic_revoke_refund",
        );
      }
      expect((await setup.state()).status).toBe("ACTIVE");
      expect(await context.deliver({ ...refund, message_id: randomUUID() })).toBe("processed");
      expect((await setup.state()).status).toBe("REFUNDED");
    });
  });

  it("keeps the transfer ledger append-only and refuses freeze calls on a transferred listing", async () => {
    const setup = await transferFixture(context);
    expect(await context.deliver(setup.completed())).toBe("processed");
    await expect(
      context.repo.pool.query("UPDATE ticket_transfers SET to_user_id=$1 WHERE ticket_id=$2", [
        randomUUID(),
        setup.ticketId,
      ]),
    ).rejects.toThrow();
    await expect(
      context.repo.pool.query("DELETE FROM ticket_transfers WHERE ticket_id=$1", [setup.ticketId]),
    ).rejects.toThrow();
    for (const release of [false, true])
      expect((await setup.freeze(release).expect(409)).body.code).toBe("FREEZE_TRANSFERRED");
  });
});
