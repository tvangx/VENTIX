import { randomUUID } from "node:crypto";
import request from "supertest";
import { parseMessage } from "@ticketing/event-contracts";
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

  it("dead-letters inconsistent sales without changing ownership", async () => {
    const setup = await transferFixture(context);
    const other = await transferFixture(context);
    const cases: [string, ReturnType<typeof setup.completed>][] = [
      ["unknown listing", setup.completed({ listing_id: randomUUID() })],
      ["another seller", setup.completed({ seller_id: randomUUID() })],
      ["unknown ticket", setup.completed({ ticket_id: randomUUID() })],
      ["listing of another ticket", setup.completed({ listing_id: other.listingId })],
      ["buyer is the seller", setup.completed({ buyer_id: setup.sellerId })],
      ["tenant mismatch", setup.completed({}, randomUUID())],
    ];
    for (const [label, message] of cases)
      expect([label, await context.deliver(message)]).toEqual([label, "dead-lettered"]);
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
  });

  it("refuses a released freeze, a conflicting business key and a ticket that is no longer frozen", async () => {
    const released = await transferFixture(context);
    await released.freeze(true).expect(200);
    expect(await context.deliver(released.completed())).toBe("dead-lettered");
    expect((await released.state()).owner_user_id).toBe(released.sellerId);

    const sold = await transferFixture(context);
    const first = sold.completed();
    expect(await context.deliver(first)).toBe("processed");
    // Cùng listing nhưng khác đơn hoặc khác người mua: xung đột khóa nghiệp vụ.
    expect(await context.deliver(sold.completed())).toBe("dead-lettered");
    expect(
      await context.deliver({
        ...first,
        message_id: randomUUID(),
        data: { ...first.data, buyer_id: randomUUID() },
      }),
    ).toBe("dead-lettered");
    expect((await sold.state()).owner_user_id).toBe(first.data.buyer_id);

    const checked = await transferFixture(context);
    await context.repo.pool.query("UPDATE tickets SET status='REVOKED' WHERE id=$1", [
      checked.ticketId,
    ]);
    expect(await context.deliver(checked.completed())).toBe("dead-lettered");
    expect((await checked.state()).owner_user_id).toBe(checked.sellerId);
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
