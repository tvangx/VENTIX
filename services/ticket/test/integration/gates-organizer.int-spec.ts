import { randomUUID } from "node:crypto";
import request from "supertest";
import { fixture } from "../support/ticket";
import { gateFixture } from "../support/gates";

describe("organizer gate overview and bulk ticket assignment", () => {
  let context: Awaited<ReturnType<typeof fixture>>;
  beforeAll(async () => {
    context = await fixture();
  });
  afterAll(async () => {
    await context?.close();
  });

  const overview = (
    setup: Awaited<ReturnType<typeof gateFixture>>,
    query: Record<string, string> = {},
    token = setup.managerToken,
  ) =>
    request(setup.server)
      .get("/v1/gates")
      .query({ event_id: setup.order.data.event_id, ...query })
      .auth(token, { type: "bearer" });

  it("lists gates with staff and counts, then assigns exactly the remaining tickets once", async () => {
    const setup = await gateFixture(context);
    const unassigned = setup.ticketIds.length - 2;
    expect(unassigned).toBeGreaterThan(0);
    const before = await overview(setup).expect(200);
    expect(before.body).toEqual({
      items: [{ ...setup.gate, staff_user_ids: [setup.staffId], ticket_count: 2 }],
      next_cursor: null,
      unassigned_ticket_count: unassigned,
    });
    expect(before.headers["cache-control"]).toBe("private, no-store");

    const key = randomUUID();
    const first = await setup.post(`/${setup.gate.id}/tickets/unassigned`, {}, key).expect(201);
    expect(first.body).toEqual({ gate_id: setup.gate.id, assigned_count: unassigned });
    const replay = await setup.post(`/${setup.gate.id}/tickets/unassigned`, {}, key).expect(201);
    expect(replay.body).toEqual(first.body);
    const again = await setup.post(`/${setup.gate.id}/tickets/unassigned`, {}).expect(201);
    expect(again.body.assigned_count).toBe(0);

    const after = await overview(setup).expect(200);
    expect(after.body.items[0].ticket_count).toBe(setup.ticketIds.length);
    expect(after.body.unassigned_ticket_count).toBe(0);
  });

  it("never gives one ticket to two gates when both are assigned at the same time", async () => {
    const setup = await gateFixture(context);
    const south = (
      await setup.post("", { event_id: setup.order.data.event_id, name: "South" }).expect(201)
    ).body as { id: string };
    const results = await Promise.all(
      [setup.gate.id, south.id].map((id) =>
        setup.post(`/${id}/tickets/unassigned`, {}).expect(201),
      ),
    );
    expect(results[0].body.assigned_count + results[1].body.assigned_count).toBe(
      setup.ticketIds.length - 2,
    );
    const page = (await overview(setup, { limit: "1" }).expect(200)).body;
    expect(page.items).toHaveLength(1);
    const rest = (await overview(setup, { cursor: page.next_cursor }).expect(200)).body;
    expect(page.items[0].ticket_count + rest.items[0].ticket_count).toBe(setup.ticketIds.length);
  });

  it("refuses staff and other tenants", async () => {
    const setup = await gateFixture(context);
    const other = await context.token(randomUUID(), ["ORGANIZER"], randomUUID());
    await overview(setup, {}, setup.staffToken).expect(403);
    await overview(setup, {}, other).expect(403);
    await setup.post(`/${setup.gate.id}/tickets/unassigned`, {}, randomUUID(), other).expect(403);
    await setup
      .post(`/${setup.gate.id}/tickets/unassigned`, {}, randomUUID(), setup.staffToken)
      .expect(403);
    await overview(setup, { event_id: randomUUID() }).expect(409);
  });
});
