import { randomUUID } from "node:crypto";
import request from "supertest";
import { fixture } from "../support/ticket";
import { transferFixture, internalKey } from "../support/resale-transfer";

describe("B-02 internal order resale state", () => {
  let context: Awaited<ReturnType<typeof fixture>>;
  beforeAll(async () => {
    context = await fixture({ INTERNAL_API_KEY: internalKey });
  });
  afterAll(async () => {
    await context?.close();
  });
  const get = (orderId: string, key: string | null = internalKey) => {
    const req = request(context.app.getHttpServer()).get(
      `/v1/internal/orders/${orderId}/resale-state`,
    );
    return key === null ? req : req.set("X-Internal-Key", key);
  };

  it("requires the internal key and a UUID", async () => {
    await get(randomUUID(), null).expect(401);
    await get(randomUUID(), "wrong").expect(401);
    await get("not-a-uuid").expect(400);
  });

  it("returns an empty list for an order nobody listed", async () => {
    const setup = await transferFixture(context);
    const orderId = setup.order.data.order_id;
    const other = (await get(randomUUID()).expect(200)).body;
    expect(other.tickets).toEqual([]);
    expect((await get(orderId).expect(200)).body.tickets).toEqual([
      { ticket_id: setup.ticketId, state: "LISTED" },
    ]);
    // Gỡ tin đăng: vé về lại ACTIVE, không còn chặn.
    await setup.freeze(true).expect(200);
    expect((await get(orderId).expect(200)).body.tickets).toEqual([]);
  });

  it("reports a ticket as TRANSFERRED once the resale completed, and stays idempotent", async () => {
    const setup = await transferFixture(context);
    const orderId = setup.order.data.order_id;
    expect(await context.deliver(setup.completed())).toBe("processed");
    const first = (await get(orderId).expect(200)).body;
    expect(first).toEqual({
      order_id: orderId,
      tickets: [{ ticket_id: setup.ticketId, state: "TRANSFERRED" }],
    });
    expect((await get(orderId).expect(200)).body).toEqual(first);
  });
});
