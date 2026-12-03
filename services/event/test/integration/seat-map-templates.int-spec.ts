import { randomUUID } from "node:crypto";
import { EVENTS, VENUES, eventInput, organizerApp, venueInput } from "../helpers/organizer-app";

const layout = {
  zones: [
    {
      name: "Main",
      blocks: [
        {
          name: "A",
          rows: [
            { label: "R", seats: 3, tier: "T1", overrides: [{ index: 3, tier: "VIP" }] },
            { label: "S", seats: 2, tier: "T1" },
          ],
        },
      ],
    },
  ],
  ga_areas: [{ name: "Fanzone", tier: "Fan" }],
};

describe("#118 venue seat map templates", () => {
  let app: Awaited<ReturnType<typeof organizerApp>>;
  let organizer: string;
  let stranger: string;

  beforeAll(async () => {
    app = await organizerApp();
    organizer = await app.token(randomUUID());
    stranger = await app.token(randomUUID());
  });

  afterAll(async () => app?.close());

  function post(url: string, dto: object, token = organizer, key: string = randomUUID()) {
    return app.http.post(url).auth(token, { type: "bearer" }).set("Idempotency-Key", key).send(dto);
  }

  function patch(url: string, dto: object) {
    return app.http
      .patch(url)
      .auth(organizer, { type: "bearer" })
      .set("Idempotency-Key", randomUUID())
      .send(dto);
  }

  function remove(url: string) {
    return app.http
      .delete(url)
      .auth(organizer, { type: "bearer" })
      .set("Idempotency-Key", randomUUID());
  }

  function get(url: string, token = organizer) {
    return app.http.get(url).auth(token, { type: "bearer" });
  }

  async function venue() {
    const id = String((await post(VENUES, venueInput).expect(201)).body.id);
    return { id, templates: `${VENUES}/${id}/seat-map-templates` };
  }

  async function event(venueId: string) {
    const id = String((await post(EVENTS, eventInput(venueId)).expect(201)).body.id);
    const url = `${EVENTS}/${id}`;
    const create = async (name: string, kind: "SEATED" | "GA") => {
      const body = { name, price_vnd: 100000, capacity: 4, kind };
      return String((await post(`${url}/ticket-classes`, body).expect(201)).body.id);
    };
    const mapping = {
      T1: await create("Standard", "SEATED"),
      VIP: await create("VIP", "SEATED"),
      Fan: await create("Fan", "GA"),
    };
    return { id, url, mapping, fromTemplate: `${url}/seat-maps/from-template` };
  }

  it("manages many templates per venue with optimistic locking", async () => {
    const { id, templates } = await venue();
    const key = randomUUID();
    const body = { name: "End stage", layout };
    const created = await post(templates, body, organizer, key).expect(201);
    expect(created.body).toMatchObject({ venue_id: id, name: "End stage", version: 0, layout });
    await post(templates, body, organizer, key)
      .expect(201)
      .expect(({ body }) => expect(body.id).toBe(created.body.id));
    await post(templates, body)
      .expect(409)
      .expect(({ body }) => expect(body.code).toBe("RESOURCE_CONFLICT"));
    await post(templates, { name: "Centre stage", layout }).expect(201);
    await post((await venue()).templates, body).expect(201);

    const first = await get(`${templates}?limit=1`).expect(200);
    expect(first.body.items).toHaveLength(1);
    const rest = await get(`${templates}?cursor=${first.body.next_cursor}`).expect(200);
    expect(rest.body.items).toHaveLength(1);
    expect(rest.body.next_cursor).toBeNull();

    const url = `${templates}/${created.body.id}`;
    await patch(url, { version: 0, name: "Renamed" })
      .expect(200)
      .expect(({ body }) => expect(body).toMatchObject({ version: 1, name: "Renamed", layout }));
    await patch(url, { version: 0, name: "Stale" })
      .expect(409)
      .expect(({ body }) => expect(body.code).toBe("VERSION_CONFLICT"));
    await patch(url, { version: 1 })
      .expect(400)
      .expect(({ body }) => expect(body.code).toBe("EMPTY_PATCH"));
    await patch(url, { version: 1, layout: { zones: [] } })
      .expect(400)
      .expect(({ body }) => expect(body.code).toBe("INVALID_SEAT_MAP"));

    await remove(`${url}?version=0`).expect(409);
    await remove(`${url}?version=1`).expect(204);
    await get(url).expect(404);
  });

  it("hides templates and venues of other organizers", async () => {
    const { templates } = await venue();
    const created = await post(templates, { name: "Mine", layout }).expect(201);
    const url = `${templates}/${created.body.id}`;
    await get(templates, stranger).expect(404);
    await get(url, stranger).expect(404);
    await post(templates, { name: "Theirs", layout }, stranger).expect(404);
    // Mẫu chỉ đọc được qua đúng địa điểm của nó.
    await get(`${(await venue()).templates}/${created.body.id}`).expect(404);
  });

  it("creates an event seat map from a template", async () => {
    const place = await venue();
    const created = await post(place.templates, { name: "Hall", layout }).expect(201);
    const target = await event(place.id);
    const { T1, VIP, Fan } = target.mapping;
    const request = { template_id: created.body.id, tier_mapping: { T1, VIP, Fan } };
    const key = randomUUID();
    const map = await post(target.fromTemplate, request, organizer, key).expect(201);
    expect(map.body).toMatchObject({ event_id: target.id, published_at: null });
    expect(map.body.layout.zones[0].blocks[0].rows[0]).toEqual({
      label: "R",
      seats: 3,
      ticket_class_id: T1,
      overrides: [{ index: 3, ticket_class_id: VIP }],
    });
    expect(map.body.layout.ga_areas).toEqual([{ name: "Fanzone", ticket_class_id: Fan }]);

    // Thứ tự khóa trong tier_mapping không làm key bị coi là dùng lại cho yêu cầu khác.
    const reordered = { template_id: created.body.id, tier_mapping: { Fan, VIP, T1 } };
    await post(target.fromTemplate, reordered, organizer, key)
      .expect(201)
      .expect(({ body }) => expect(body.id).toBe(map.body.id));
    const seats = await app.db.pool.query(
      "SELECT ticket_class_id AS id, count(*)::int AS total FROM seats WHERE event_id=$1 GROUP BY 1",
      [target.id],
    );
    expect(seats.rows).toEqual(
      expect.arrayContaining([
        { id: T1, total: 4 },
        { id: VIP, total: 1 },
      ]),
    );

    // Sửa mẫu sau đó không đổi sơ đồ sự kiện đã tạo.
    await patch(`${place.templates}/${created.body.id}`, {
      version: 0,
      layout: { ...layout, ga_areas: [] },
    }).expect(200);
    await get(`${target.url}/seat-maps/1`)
      .expect(200)
      .expect(({ body }) => expect(body.layout).toEqual(map.body.layout));
  });

  it("refuses templates and mappings that do not fit the event", async () => {
    const place = await venue();
    const created = await post(place.templates, { name: "Hall", layout }).expect(201);
    const target = await event(place.id);
    const elsewhere = await event((await venue()).id);
    const request = { template_id: created.body.id, tier_mapping: target.mapping };
    const expectCode = (url: string, dto: object, status: number, code: string) =>
      post(url, dto)
        .expect(status)
        .expect(({ body }) => expect(body.code).toBe(code));

    await expectCode(
      elsewhere.fromTemplate,
      { template_id: created.body.id, tier_mapping: elsewhere.mapping },
      409,
      "TEMPLATE_VENUE_MISMATCH",
    );
    const { T1, VIP, Fan } = target.mapping;
    await expectCode(
      target.fromTemplate,
      { ...request, tier_mapping: { T1, VIP } },
      400,
      "TIER_MAPPING_INCOMPLETE",
    );
    await expectCode(
      target.fromTemplate,
      { ...request, tier_mapping: { T1: Fan, VIP, Fan } },
      400,
      "INVALID_SEAT_CLASS",
    );
    await expectCode(
      target.fromTemplate,
      { ...request, tier_mapping: elsewhere.mapping },
      400,
      "INVALID_SEAT_CLASS",
    );
    await post(target.fromTemplate, request, stranger).expect(404);
    await expectCode(
      target.fromTemplate,
      { ...request, template_id: randomUUID() },
      404,
      "NOT_FOUND",
    );
    await app.db.pool.query("UPDATE events SET status='PENDING' WHERE id=$1", [target.id]);
    await expectCode(target.fromTemplate, request, 409, "EVENT_NOT_EDITABLE");
    const maps = await app.db.pool.query("SELECT 1 FROM seat_maps WHERE event_id=ANY($1::uuid[])", [
      [target.id, elsewhere.id],
    ]);
    expect(maps.rowCount).toBe(0);
  });

  it("deletes templates together with their venue", async () => {
    const place = await venue();
    await post(place.templates, { name: "Gone", layout }).expect(201);
    await remove(`${VENUES}/${place.id}?version=0`).expect(204);
    const rows = await app.db.pool.query(
      "SELECT 1 FROM venue_seat_map_templates WHERE venue_id=$1",
      [place.id],
    );
    expect(rows.rowCount).toBe(0);
  });
});
