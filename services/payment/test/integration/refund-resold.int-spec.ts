import { randomUUID } from "node:crypto";
import request from "supertest";
import { fixture, Fixture } from "../support/payment";

describe("B-02 refund of an ORDER whose tickets were resold", () => {
  let f: Fixture;
  const admin = randomUUID();
  beforeAll(async () => {
    f = await fixture();
  });
  afterAll(async () => {
    await f?.close();
  });
  afterEach(() => f.ticket.setMode("ok"));

  async function paid() {
    const s = await f.seed();
    expect((await f.post(s.user, s.order, randomUUID())).status).toBe(201);
    await f.worker.tick();
    return s;
  }
  const refund = async (order: string, key = randomUUID()) =>
    request(f.app.getHttpServer())
      .post("/v1/admin/refunds")
      .set("Authorization", `Bearer ${await f.token(admin, ["ADMIN"])}`)
      .set("Idempotency-Key", key)
      .send({ order_id: order, reason: "admin refund" });
  const refundCount = async (order: string) =>
    (
      await f.repo.pool.query(
        "SELECT 1 FROM refunds r JOIN payments p ON p.id=r.payment_id WHERE p.ref_id=$1",
        [order],
      )
    ).rowCount;
  const completedEvents = async () =>
    (
      await f.repo.pool.query(
        "SELECT 1 FROM outbox_events WHERE event_type IN ('RefundCompleted','ResaleRefundCompleted')",
      )
    ).rowCount;

  it("rejects with 409 REFUND_BLOCKED_RESOLD_TICKET when a ticket was transferred by resale", async () => {
    const s = await paid();
    f.ticket.block(s.order, [{ ticket_id: randomUUID(), state: "TRANSFERRED" }]);
    const before = await completedEvents();
    const res = await refund(s.order);
    expect(res.status).toBe(409);
    expect(res.headers["content-type"]).toContain("application/problem+json");
    expect(res.body.code).toBe("REFUND_BLOCKED_RESOLD_TICKET");
    expect(res.body.detail ?? res.body.message).toContain("đã được bán lại");
    expect(await refundCount(s.order)).toBe(0);
    expect(await completedEvents()).toBe(before);
    expect((await f.row(s.order)).status).toBe("SUCCEEDED");
    // Gọi lại cùng yêu cầu vẫn bị chặn, không tạo gì.
    expect((await refund(s.order)).status).toBe(409);
    expect(await refundCount(s.order)).toBe(0);
  });

  it("also blocks while a ticket of the order is still listed for resale", async () => {
    const s = await paid();
    f.ticket.block(s.order, [{ ticket_id: randomUUID(), state: "LISTED" }]);
    const res = await refund(s.order);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("REFUND_BLOCKED_RESOLD_TICKET");
    expect(await refundCount(s.order)).toBe(0);
  });

  it("fails closed with 503 when ticket-service is down or answers garbage", async () => {
    const s = await paid();
    f.ticket.setMode("down");
    const down = await refund(s.order);
    expect(down.status).toBe(503);
    expect(down.body.code).toBe("REFUND_CHECK_UNAVAILABLE");
    f.ticket.setMode("bad");
    expect((await refund(s.order)).body.code).toBe("REFUND_CHECK_UNAVAILABLE");
    expect(await refundCount(s.order)).toBe(0);
  });

  it("refunds normally once nothing is resold, and replays never ask ticket-service again", async () => {
    const s = await paid();
    f.ticket.block(s.order, [{ ticket_id: randomUUID(), state: "LISTED" }]);
    expect((await refund(s.order)).status).toBe(409);
    f.ticket.unblock(s.order);
    const key = randomUUID();
    const first = await refund(s.order, key);
    expect(first.status).toBe(201);
    expect(await refundCount(s.order)).toBe(1);
    const asked = f.ticket.calls.length;
    f.ticket.setMode("down");
    const replay = await refund(s.order, key);
    expect(replay.status).toBe(201);
    expect(replay.body).toEqual(first.body);
    // Khóa khác nhưng refund đã tồn tại: trả bản ghi cũ, không gọi ticket-service.
    const other = await refund(s.order);
    expect(other.status).toBe(201);
    expect(other.body.id).toBe(first.body.id);
    expect(f.ticket.calls.length).toBe(asked);
    expect(await refundCount(s.order)).toBe(1);
  });
});
