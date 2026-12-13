import { randomUUID } from "node:crypto";
import { merchApp, type MerchApp } from "../helpers/merch-app";
import { pickupEvents } from "../helpers/pickups";

describe("merch pickups (concurrency)", () => {
  let app: MerchApp;
  let emit: ReturnType<typeof pickupEvents>;
  beforeAll(async () => {
    app = await merchApp();
    emit = pickupEvents(app.db.pool);
  });
  afterAll(() => app?.close());

  async function shop() {
    const { organizerId, eventId, product, sku } = await app.organizer();
    const shirt = (await sku((await product()).id)).id;
    const order = () => ({ order_id: randomUUID(), user_id: randomUUID(), event_id: eventId });
    return { organizerId, shirt, order };
  }

  it("50 desks hand over the same order: exactly one succeeds", async () => {
    const { organizerId, shirt, order } = await shop();
    const paid = order();
    await emit.confirmed(paid, [[shirt, 1]]);
    const { rows } = await app.db.pool.query("SELECT code FROM pickups WHERE order_id = $1", [
      paid.order_id,
    ]);
    const bearer = `Bearer ${await app.token(organizerId)}`;
    const replies = await Promise.all(
      Array.from({ length: 50 }, () =>
        app.http
          .post("/v1/pickup-desk/hand-over")
          .set("Authorization", bearer)
          .set("Idempotency-Key", randomUUID())
          .send({ code: rows[0].code }),
      ),
    );
    const statuses = replies.map((reply) => reply.status);
    expect(statuses.filter((status) => status === 200)).toHaveLength(1);
    expect(statuses.filter((status) => status === 409)).toHaveLength(49);
  });

  it("50 orders confirmed and refunded at once never leave a usable code", async () => {
    const { shirt, order } = await shop();
    const orders = Array.from({ length: 50 }, order);
    await Promise.all(
      orders.flatMap((item) => [emit.confirmed(item, [[shirt, 1]]), emit.refunded(item.order_id)]),
    );
    const { rows } = await app.db.pool.query(
      "SELECT count(*)::int AS usable FROM pickups WHERE order_id = ANY($1::uuid[]) AND status = 'PENDING'",
      [orders.map((item) => item.order_id)],
    );
    expect(rows).toEqual([{ usable: 0 }]);
  });
});
