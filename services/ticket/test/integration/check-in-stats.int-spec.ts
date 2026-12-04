import { randomUUID } from "node:crypto";
import request from "supertest";
import { fixture } from "../support/ticket";
import { scanFixture } from "../support/checkin";

describe("I-151 organizer check-in stats", () => {
  let context: Awaited<ReturnType<typeof fixture>>;
  beforeAll(async () => {
    context = await fixture();
  });
  afterAll(async () => {
    await context?.close();
  });

  const stats = (eventId: string, token: string) =>
    request(context.app.getHttpServer())
      .get(`/v1/organizer/events/${eventId}/check-in-stats`)
      .auth(token, { type: "bearer" });

  it("counts a scanned ticket, excludes REVOKED/REFUNDED, and enforces tenant access", async () => {
    const setup = await scanFixture(context);
    const eventId = setup.order.data.event_id;

    // Đơn mẫu có 1 vé ghế + 3 vé GA = 4 vé ACTIVE.
    const before = await stats(eventId, setup.managerToken).expect(200);
    expect(before.body).toEqual({ event_id: eventId, checked_in: 0, total: 4 });
    expect(before.headers["cache-control"]).toBe("private, no-store");

    expect((await setup.scan(await setup.input()).expect(200)).body.result).toBe("ACCEPTED");
    expect((await stats(eventId, setup.managerToken).expect(200)).body).toEqual({
      event_id: eventId,
      checked_in: 1,
      total: 4,
    });

    await context.repo.pool.query("UPDATE tickets SET status='REVOKED' WHERE id=$1", [
      setup.ticketIds[2],
    ]);
    await context.repo.pool.query("UPDATE tickets SET status='REFUNDED' WHERE id=$1", [
      setup.ticketIds[3],
    ]);
    expect((await stats(eventId, setup.managerToken).expect(200)).body).toEqual({
      event_id: eventId,
      checked_in: 1,
      total: 2,
    });

    const otherOrganizer = await context.token(randomUUID(), ["ORGANIZER"], randomUUID());
    expect((await stats(eventId, otherOrganizer).expect(403)).body.code).toBe("TENANT_MISMATCH");

    const admin = await context.token(randomUUID(), ["ADMIN"]);
    expect((await stats(eventId, admin).expect(200)).body.checked_in).toBe(1);

    const staff = await context.token(setup.staffId, ["STAFF"], setup.organizerId);
    await stats(eventId, staff).expect(403);
    await request(context.app.getHttpServer())
      .get(`/v1/organizer/events/${eventId}/check-in-stats`)
      .expect(401);
  });

  it("returns 404 for an unknown event and 400 for a malformed id", async () => {
    const admin = await context.token(randomUUID(), ["ADMIN"]);
    expect((await stats(randomUUID(), admin).expect(404)).body.code).toBe("EVENT_NOT_FOUND");
    await stats("not-a-uuid", admin).expect(400);
  });
});
