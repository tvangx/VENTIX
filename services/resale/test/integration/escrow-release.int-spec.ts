import { randomUUID } from "node:crypto";
import request from "supertest";
import { newMessage } from "@ticketing/event-contracts";
import { EscrowService } from "../../src/modules/escrow/escrow.service";
import { listingStack } from "../support/listing-stack";
import { sale, settle, Stack } from "../support/purchase-stack";

describe("S-501 escrow release and disputes", () => {
  let stack: Stack;
  let service: EscrowService;
  beforeAll(async () => {
    stack = await listingStack();
    service = stack.resale.app.get(EscrowService);
  });
  afterAll(async () => {
    await stack?.close();
  });
  const server = () => stack.resale.app.getHttpServer();
  const approved = (eventId: string, endAt: string, version: number) =>
    newMessage("EventApproved", {
      event_id: eventId,
      organizer_id: randomUUID(),
      title: "Synthetic",
      start_at: "2026-11-12T00:00:00.000Z",
      end_at: endAt,
      event_version: version,
      ticket_classes: [],
      sale_phases: [],
    });

  it("releases 24 hours after the event ends, once, with an audit record", async () => {
    const current = await sale(stack);
    const done = await settle(stack, current);
    await service.releaseDue();
    expect((await done.escrow()).status).toBe("HELD");
    await done.endEvent(23);
    await service.releaseDue();
    expect((await done.escrow()).status).toBe("HELD");
    await done.endEvent(25, 2);
    await service.releaseDue();
    expect(await done.escrow()).toMatchObject({
      status: "RELEASED",
      release_reason: "EVENT_ENDED",
    });
    expect(await service.releaseDue()).toBe(0);
    const audits = (await current.outbox("AuditRecorded")).filter(
      (row) =>
        (row.payload.data as { action: string; after_state: { resale_order_id: string } })
          .action === "RESALE_ESCROW_RELEASED" &&
        (row.payload.data as { after_state: { resale_order_id: string } }).after_state
          .resale_order_id === done.order.id,
    );
    expect(audits).toHaveLength(1);
  });

  it("does not release an order whose ticket transfer is still pending", async () => {
    const current = await sale(stack);
    const order = await current.order();
    await current.pay(current.succeeded(order.id));
    await current.sql(
      "INSERT INTO resale_events (id,end_at,event_version) VALUES ($1,now()-interval '48 hours',1) ON CONFLICT (id) DO NOTHING",
      [current.listing.event_id],
    );
    await service.releaseDue();
    expect(
      (
        await current.sql("SELECT status FROM escrow_holds WHERE resale_order_id=$1", [order.id])
      )[0],
    ).toEqual({ status: "HELD" });
  });

  it("releases on the buyer's check-in even before the event ends", async () => {
    const current = await sale(stack);
    const done = await settle(stack, current);
    await service.releaseDue();
    expect((await done.escrow()).status).toBe("HELD");
    const checkIn = newMessage(
      "TicketCheckedIn",
      {
        ticket_id: current.listing.ticket_id,
        event_id: current.listing.event_id,
        gate_id: randomUUID(),
        scanned_at: new Date().toISOString(),
        offline: false,
      },
      { tenant_id: current.seller.order.tenant_id },
    );
    expect(await stack.deliver(checkIn)).toBe("processed");
    expect(await stack.deliver(checkIn)).toBe("duplicate");
    expect((await done.escrow()).buyer_checked_in_at).not.toBeNull();
    await service.releaseDue();
    expect(await done.escrow()).toMatchObject({
      status: "RELEASED",
      release_reason: "BUYER_CHECKED_IN",
    });
  });

  it("learns the end time from event.lifecycle, ignores stale versions and never releases cancelled events by time", async () => {
    const current = await sale(stack);
    const done = await settle(stack, current);
    const eventId = current.listing.event_id;
    const past = new Date(Date.now() - 30 * 3600_000).toISOString();
    expect(await stack.deliver(approved(eventId, past, 3), "event.lifecycle")).toBe("processed");
    const future = new Date(Date.now() + 30 * 3600_000).toISOString();
    expect(await stack.deliver(approved(eventId, future, 2), "event.lifecycle")).toBe("processed");
    expect(
      (
        await current.sql<{ end_at: Date }>("SELECT end_at FROM resale_events WHERE id=$1", [
          eventId,
        ])
      )[0].end_at.toISOString(),
    ).toBe(past);
    await stack.deliver(
      newMessage("EventCancelled", {
        event_id: eventId,
        organizer_id: randomUUID(),
        reason: "synthetic",
      }),
      "event.lifecycle",
    );
    await service.releaseDue();
    expect((await done.escrow()).status).toBe("HELD");
  });

  it("an open dispute blocks release until an ADMIN resolves it", async () => {
    const current = await sale(stack);
    const done = await settle(stack, current);
    await done.endEvent(48);
    const open = (
      key = randomUUID(),
      reason = "Vé không vào được cổng",
      token = current.buyerToken,
    ) =>
      request(server())
        .post(`/v1/resale-orders/${done.order.id}/disputes`)
        .auth(token, { type: "bearer" })
        .set("Idempotency-Key", key)
        .send({ reason });
    const key = randomUUID();
    const first = await open(key).expect(201);
    expect(first.body).toMatchObject({
      resale_order_id: done.order.id,
      status: "OPEN",
      decision: null,
    });
    expect((await open(key).expect(201)).body.id).toBe(first.body.id);
    expect((await open(key, "khác").expect(409)).body.code).toBe("IDEMPOTENCY_KEY_REUSED");
    expect((await open().expect(409)).body.code).toBe("DISPUTE_ALREADY_OPEN");
    await open(randomUUID(), "x", await stack.ticket.token(randomUUID())).expect(404);
    await request(server())
      .post(`/v1/resale-orders/${done.order.id}/disputes`)
      .auth(current.buyerToken, { type: "bearer" })
      .send({ reason: "x" })
      .expect(400);
    expect((await done.escrow()).disputed).toBe(true);
    await service.releaseDue();
    expect((await done.escrow()).status).toBe("HELD");

    const user = await stack.ticket.token(randomUUID());
    await request(server())
      .get("/v1/admin/resale-disputes")
      .auth(user, { type: "bearer" })
      .expect(403);
    const admin = await stack.ticket.token(randomUUID(), ["ADMIN"]);
    const listed = await request(server())
      .get("/v1/admin/resale-disputes")
      .auth(admin, { type: "bearer" })
      .query({ status: "OPEN" })
      .expect(200);
    expect(listed.body.items.map((item: { id: string }) => item.id)).toContain(first.body.id);
    const resolve = (body: Record<string, unknown>, token = admin, id = first.body.id) =>
      request(server())
        .post(`/v1/admin/resale-disputes/${id}/resolve`)
        .auth(token, { type: "bearer" })
        .send(body);
    await resolve({ decision: "RELEASE", resolution: "ok" }, user).expect(403);
    await resolve({ decision: "REFUND", resolution: "ok" }).expect(400);
    await resolve(
      { decision: "RELEASE", resolution: "ok" },
      await stack.ticket.token(randomUUID(), ["ADMIN"], randomUUID()),
    ).expect(404);
    const resolved = await resolve({
      decision: "RELEASE",
      resolution: "Đã kiểm tra, vé hợp lệ",
    }).expect(201);
    expect(resolved.body).toMatchObject({ status: "RESOLVED", decision: "RELEASE" });
    expect(await done.escrow()).toMatchObject({
      status: "RELEASED",
      release_reason: "ADMIN",
      disputed: false,
    });
    expect(
      (await resolve({ decision: "RELEASE", resolution: "Đã kiểm tra, vé hợp lệ" }).expect(201))
        .body.id,
    ).toBe(first.body.id);
    expect((await resolve({ decision: "RELEASE", resolution: "khác" }).expect(409)).body.code).toBe(
      "DISPUTE_NOT_OPEN",
    );
    expect((await open().expect(409)).body.code).toBe("ESCROW_NOT_HELD");
  });

  it("rolls back a release when its audit record cannot be written", async () => {
    const current = await sale(stack);
    const done = await settle(stack, current);
    await done.endEvent(48);
    await stack.resale.admin.query(
      "ALTER TABLE outbox_events ADD CONSTRAINT synthetic_release_failure CHECK (event_type <> 'AuditRecorded' OR payload->'data'->>'action' <> 'RESALE_ESCROW_RELEASED') NOT VALID",
    );
    try {
      await expect(service.releaseDue()).rejects.toThrow();
    } finally {
      await stack.resale.admin.query(
        "ALTER TABLE outbox_events DROP CONSTRAINT synthetic_release_failure",
      );
    }
    expect((await done.escrow()).status).toBe("HELD");
    await service.releaseDue();
    expect((await done.escrow()).status).toBe("RELEASED");
  });
});
