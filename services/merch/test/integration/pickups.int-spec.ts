import { randomUUID } from "node:crypto";
import { merchApp, type MerchApp } from "../helpers/merch-app";
import { pickupEvents } from "../helpers/pickups";

const DESK = "/v1/pickup-desk";

describe("merch pickups (integration)", () => {
  let app: MerchApp;
  let emit: ReturnType<typeof pickupEvents>;
  beforeAll(async () => {
    app = await merchApp();
    emit = pickupEvents(app.db.pool);
  });
  afterEach(() => {
    app.events.state.status = null;
  });
  afterAll(() => app?.close());

  const as = async (organizerId?: string, roles = ["USER"], userId: string = randomUUID()) => {
    const bearer = `Bearer ${await app.token(organizerId, roles, userId)}`;
    return {
      userId,
      mine: (query: object = {}) =>
        app.http.get("/v1/pickups").query(query).set("Authorization", bearer),
      desk: (action: "lookup" | "hand-over", code: string, key: string = randomUUID()) =>
        app.http
          .post(`${DESK}/${action}`)
          .set("Authorization", bearer)
          .set("Idempotency-Key", key)
          .send({ code }),
    };
  };

  /** Đơn đã thanh toán gồm 2 áo của một ban tổ chức mới. */
  async function paidOrder() {
    const { organizerId, eventId, product, sku } = await app.organizer();
    const shirt = (await sku((await product()).id)).id;
    const buyer = await as();
    const order = { order_id: randomUUID(), user_id: buyer.userId, event_id: eventId };
    await emit.confirmed(order, [[shirt, 2]]);
    const pickup = (await buyer.mine().expect(200)).body.items[0];
    return { organizerId, eventId, shirt, buyer, order, pickup };
  }

  it("gives each paid merch order one code, visible to its buyer only", async () => {
    const { buyer, order, shirt, pickup } = await paidOrder();
    expect(pickup).toMatchObject({
      order_id: order.order_id,
      event_id: order.event_id,
      status: "PENDING",
      picked_up_at: null,
      qr_payload: `VENTIX-MERCH:${pickup.code}`,
      items: [{ sku_id: shirt, product_name: "Áo thun", attributes: { size: "M" }, quantity: 2 }],
    });

    await emit.confirmed(order, [[shirt, 2]]);
    const ticketsOnly = { ...order, order_id: randomUUID() };
    await emit.confirmed(ticketsOnly, []);
    expect((await buyer.mine().expect(200)).body.items).toEqual([pickup]);
    const byOrder = await buyer.mine({ order_id: ticketsOnly.order_id }).expect(200);
    expect(byOrder.body.items).toEqual([]);
    expect((await (await as()).mine().expect(200)).body.items).toEqual([]);
    await app.http.get("/v1/pickups").expect(401);
  });

  it("pages newest first", async () => {
    const { buyer, order, shirt, pickup } = await paidOrder();
    const second = { ...order, order_id: randomUUID() };
    await emit.confirmed(second, [[shirt, 1]]);
    const first = (await buyer.mine({ limit: 1 }).expect(200)).body;
    expect(first.items[0].order_id).toBe(second.order_id);
    const rest = (await buyer.mine({ limit: 1, cursor: first.next_cursor }).expect(200)).body;
    expect(rest).toEqual({ items: [pickup], next_cursor: null });
  });

  it("hands the order over once and replays the same request safely", async () => {
    const { organizerId, buyer, pickup } = await paidOrder();
    const desk = await as(organizerId, ["ORGANIZER"]);
    const typed = `${pickup.code.slice(0, 5).toLowerCase()}-${pickup.code.slice(5)}`;
    const seen = (await desk.desk("lookup", typed).expect(200)).body;
    expect(seen).toMatchObject({ id: pickup.id, status: "PENDING", items: pickup.items });
    expect(seen).not.toHaveProperty("code");

    const key = randomUUID();
    const done = (await desk.desk("hand-over", pickup.qr_payload, key).expect(200)).body;
    expect(done).toMatchObject({ status: "PICKED_UP", picked_up_at: expect.any(String) });
    expect((await desk.desk("hand-over", pickup.code, key).expect(200)).body).toEqual(done);

    const again = await desk.desk("hand-over", pickup.code).expect(409);
    expect(again.body.code).toBe("ALREADY_PICKED_UP");
    const other = await as(organizerId, ["ORGANIZER"]);
    await other.desk("hand-over", pickup.code, key).expect(409);
    expect((await buyer.mine().expect(200)).body.items[0]).toMatchObject({
      status: "PICKED_UP",
      picked_up_at: done.picked_up_at,
    });
    const { rows } = await app.db.pool.query("SELECT picked_up_by FROM pickups WHERE id = $1", [
      pickup.id,
    ]);
    expect(rows).toEqual([{ picked_up_by: desk.userId }]);
  });

  it("only serves the organizer and staff assigned to the event", async () => {
    const { organizerId, eventId, buyer, pickup } = await paidOrder();
    const stranger = await as(randomUUID(), ["ORGANIZER"]);
    expect((await stranger.desk("hand-over", pickup.code).expect(404)).body.code).toBe(
      "PICKUP_NOT_FOUND",
    );
    await buyer.desk("hand-over", pickup.code).expect(403);

    const staff = await as(organizerId, ["STAFF"]);
    app.events.assigned.set(staff.userId, [randomUUID()]);
    expect((await staff.desk("hand-over", pickup.code).expect(403)).body.code).toBe(
      "EVENT_NOT_ASSIGNED",
    );
    app.events.state.status = 500;
    await staff.desk("hand-over", pickup.code).expect(503);
    app.events.state.status = null;
    app.events.assigned.set(staff.userId, [eventId]);
    await staff.desk("hand-over", pickup.code).expect(200);
  });

  it("rejects bad codes and a missing idempotency key", async () => {
    const { organizerId, pickup } = await paidOrder();
    const desk = await as(organizerId, ["ORGANIZER"]);
    await desk.desk("lookup", "0000000000").expect(404);
    await desk.desk("lookup", '{"ticket_id":"x"}').expect(404);
    await desk.desk("lookup", "x".repeat(65)).expect(400);
    await desk.desk("hand-over", pickup.code, "not-a-uuid").expect(400);
  });

  it("cancels the code when the order is refunded, in either event order", async () => {
    const { organizerId, order, shirt, buyer, pickup } = await paidOrder();
    const desk = await as(organizerId, ["ORGANIZER"]);
    await emit.refunded(order.order_id);
    await emit.refunded(order.order_id);
    expect((await desk.desk("hand-over", pickup.code).expect(409)).body.code).toBe(
      "PICKUP_CANCELLED",
    );

    const early = { ...order, order_id: randomUUID() };
    await emit.refunded(early.order_id);
    await emit.confirmed(early, [[shirt, 1]]);
    expect((await buyer.mine().expect(200)).body.items).toEqual([
      expect.objectContaining({ id: pickup.id, status: "CANCELLED" }),
    ]);
  });

  it("keeps the handover record when a refund comes later", async () => {
    const { organizerId, order, buyer, pickup } = await paidOrder();
    const desk = await as(organizerId, ["ORGANIZER"]);
    await desk.desk("hand-over", pickup.code).expect(200);
    await emit.refunded(order.order_id);
    expect((await buyer.mine().expect(200)).body.items[0].status).toBe("PICKED_UP");
  });

  it("sends orders with unknown merchandise to the DLQ", async () => {
    const order = { order_id: randomUUID(), user_id: randomUUID(), event_id: randomUUID() };
    await expect(emit.confirmed(order, [[randomUUID(), 1]])).rejects.toThrow("unknown merchandise");
  });
});
