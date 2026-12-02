import { randomBytes, randomUUID } from "node:crypto";
import { EVENTS, VENUES, eventInput, organizerApp, venueInput } from "../helpers/organizer-app";

describe("#115 per-seat overrides", () => {
  const internalApiKey = randomBytes(32).toString("hex");
  let app: Awaited<ReturnType<typeof organizerApp>>;
  let organizer: string;
  let admin: string;

  beforeAll(async () => {
    app = await organizerApp({ internalApiKey });
    organizer = await app.token(randomUUID());
    admin = await app.token(undefined, ["ADMIN"]);
  });

  afterAll(async () => app?.close());

  function post(url: string, dto: object, token = organizer) {
    return app.http
      .post(url)
      .auth(token, { type: "bearer" })
      .set("Idempotency-Key", randomUUID())
      .send(dto);
  }

  async function fixture() {
    const venue = await post(VENUES, venueInput).expect(201);
    const event = await post(EVENTS, eventInput(String(venue.body.id))).expect(201);
    const id = String(event.body.id);
    const url = `${EVENTS}/${id}`;
    const create = async (name: string, capacity: number) => {
      const body = { name, price_vnd: 100000, capacity, kind: "SEATED" };
      return String((await post(`${url}/ticket-classes`, body).expect(201)).body.id);
    };
    const standard = await create("Standard", 3);
    const vip = await create("VIP", 1);
    await post(`${url}/sale-phases`, {
      starts_at: "2029-12-01T00:00:00Z",
      ends_at: "2030-01-01T18:00:00Z",
      admit_rate: 3,
      per_user_limit: 2,
    }).expect(201);
    const layout = (vipClass = vip) => ({
      zones: [
        {
          name: "Main",
          blocks: [
            {
              name: "A",
              rows: [
                {
                  label: "R",
                  seats: 6,
                  ticket_class_id: standard,
                  numbering: { start: 101 },
                  gaps: [3],
                  removed: [2],
                  overrides: [
                    { index: 3, ticket_class_id: vipClass, label: "VIP-1" },
                    { index: 4, blocked: "WHEELCHAIR", offset: [0, 4] },
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
    return { id, url, standard, vip, layout };
  }

  async function publish(id: string, url: string) {
    await post(`${url}/submit`, { version: 0 }).expect(200);
    await post(
      `/v1/admin/events/${id}/decision`,
      { version: 1, decision: "APPROVED" },
      admin,
    ).expect(200);
    return post(`${url}/publish`, { version: 2 });
  }

  async function seatRows(eventId: string) {
    const result = await app.db.pool.query(
      "SELECT id,seat_no,ticket_class_id,seat_label,blocked_reason FROM seats WHERE event_id=$1 ORDER BY seat_no",
      [eventId],
    );
    return result.rows as {
      id: string;
      seat_no: number;
      ticket_class_id: string;
      seat_label: string | null;
      blocked_reason: string | null;
    }[];
  }

  it("generates seats from the row rules and sells only the unblocked ones", async () => {
    const { id, url, standard, vip, layout } = await fixture();
    await post(`${url}/seat-maps`, { layout: layout() }).expect(201);
    const rows = await seatRows(id);
    expect(rows.map((s) => [s.seat_no, s.ticket_class_id, s.seat_label, s.blocked_reason])).toEqual(
      [
        [101, standard, null, null],
        [103, vip, "VIP-1", null],
        [104, standard, null, "WHEELCHAIR"],
        [105, standard, null, null],
        [106, standard, null, null],
      ],
    );
    await app.http
      .get(`${url}/seat-maps/1`)
      .auth(organizer, { type: "bearer" })
      .expect(200)
      .expect(({ body }) => expect(body.layout).toEqual(layout()));

    // Số lượng vé (3 + 1) khớp số ghế bán được, dù sơ đồ có 5 ghế.
    expect((await publish(id, url)).status).toBe(200);
    const sellable = rows
      .filter((s) => !s.blocked_reason)
      .map((s) => s.id)
      .sort();

    const open = await app.http.get(`/v1/events/${id}/seats?seat_map_version=1`).expect(200);
    expect(open.body.items.map((s: { seat_id: string }) => s.seat_id)).toEqual(sellable);
    expect(open.body.items).toContainEqual(
      expect.objectContaining({ seat_no: 103, seat_label: "VIP-1", ticket_class_id: vip }),
    );
    const internal = await app.http
      .get(`/v1/internal/events/${id}/seat-classes`)
      .set("X-Internal-Key", internalApiKey)
      .expect(200);
    expect(internal.body.seats.map((s: { seat_id: string }) => s.seat_id)).toEqual(sellable);
  });

  it("does not count blocked seats toward the class capacity at publish", async () => {
    const { id, url, standard, layout } = await fixture();
    await post(`${url}/seat-maps`, { layout: layout() }).expect(201);
    await app.db.pool.query("UPDATE ticket_classes SET capacity=4 WHERE id=$1", [standard]);
    const response = await publish(id, url);
    expect(response.status).toBe(409);
    expect(response.body.code).toBe("SEAT_MAP_CLASS_MISMATCH");
  });

  it("rejects override classes of another event and invalid positions without writing", async () => {
    const other = await fixture();
    const { id, url, layout } = await fixture();
    await post(`${url}/seat-maps`, { layout: layout(other.vip) })
      .expect(400)
      .expect(({ body }) => expect(body.code).toBe("INVALID_SEAT_CLASS"));
    const invalid = layout();
    invalid.zones[0].blocks[0].rows[0].removed = [7];
    await post(`${url}/seat-maps`, { layout: invalid })
      .expect(400)
      .expect(({ body }) => expect(body.code).toBe("INVALID_SEAT_OVERRIDE"));
    expect(await seatRows(id)).toHaveLength(0);
  });

  it("enforces the blocked reason in the database", async () => {
    const { id, url, layout } = await fixture();
    await post(`${url}/seat-maps`, { layout: layout() }).expect(201);
    await expect(
      app.db.pool.query("UPDATE seats SET blocked_reason='BROKEN' WHERE event_id=$1", [id]),
    ).rejects.toMatchObject({ code: "23514" });
  });
});
