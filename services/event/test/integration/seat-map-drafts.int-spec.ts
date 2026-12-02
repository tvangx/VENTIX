import { randomUUID } from "node:crypto";
import { EVENTS, VENUES, eventInput, organizerApp, venueInput } from "../helpers/organizer-app";

describe("#116 seat map drafts", () => {
  let app: Awaited<ReturnType<typeof organizerApp>>;
  let off: Awaited<ReturnType<typeof organizerApp>>;
  let organizer: string;
  let stranger: string;

  beforeAll(async () => {
    app = await organizerApp({
      env: { SEAT_MAP_DRAFT_RECOGNIZER: "stub", SEAT_MAP_DRAFT_HOURLY_LIMIT: "3" },
    });
    off = await organizerApp();
    organizer = await app.token(randomUUID());
    stranger = await app.token(randomUUID());
  });

  afterAll(async () => {
    await app?.close();
    await off?.close();
  });

  function post(url: string, token = organizer, key: string = randomUUID(), server = app) {
    return server.http.post(url).auth(token, { type: "bearer" }).set("Idempotency-Key", key);
  }

  function get(url: string, token = organizer) {
    return app.http.get(url).auth(token, { type: "bearer" });
  }

  async function event(token = organizer, server = app) {
    const venue = await post(VENUES, token, randomUUID(), server).send(venueInput).expect(201);
    const created = await post(EVENTS, token, randomUUID(), server)
      .send(eventInput(String(venue.body.id)))
      .expect(201);
    return { id: String(created.body.id), venue: String(venue.body.id) };
  }

  async function ready(url: string, token = organizer) {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const { body } = await get(url, token).expect(200);
      if (body.status !== "PENDING") return body;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error("draft stayed PENDING");
  }

  it("answers 503 and stores nothing while recognition is disabled", async () => {
    const token = await off.token(randomUUID());
    const { id } = await event(token, off);
    await post(`${EVENTS}/${id}/seat-map-drafts`, token, randomUUID(), off)
      .expect(503)
      .expect(({ body }) => expect(body.code).toBe("SEAT_MAP_DRAFT_UNAVAILABLE"));
    const rows = await off.db.pool.query("SELECT 1 FROM seat_map_drafts WHERE event_id=$1", [id]);
    expect(rows.rowCount).toBe(0);
  });

  it("creates a draft that turns READY without ever saving a seat map", async () => {
    const { id, venue } = await event();
    const url = `${EVENTS}/${id}/seat-map-drafts`;
    const key = randomUUID();
    const accepted = await post(url, organizer, key).expect(202);
    expect(accepted.body).toMatchObject({
      event_id: id,
      status: "PENDING",
      layout: null,
      confidence: null,
      error_code: null,
    });

    const draft = await ready(`${url}/${accepted.body.id}`);
    expect(draft).toMatchObject({ id: accepted.body.id, status: "READY", error_code: null });
    expect(draft.confidence.overall).toBeGreaterThan(0);
    expect(draft.layout.zones.length).toBeGreaterThan(0);

    // Gửi lại cùng key không tạo bản nháp thứ hai.
    await post(url, organizer, key)
      .expect(202)
      .expect(({ body }) => expect(body.id).toBe(accepted.body.id));
    const counts = await app.db.pool.query(
      "SELECT (SELECT count(*) FROM seat_map_drafts WHERE event_id=$1)::int AS drafts, (SELECT count(*) FROM seat_maps WHERE event_id=$1)::int AS maps",
      [id],
    );
    expect(counts.rows[0]).toEqual({ drafts: 1, maps: 0 });

    // Bản nháp dùng đúng schema mẫu sơ đồ nên lưu được làm mẫu của địa điểm để soát.
    await post(`${VENUES}/${venue}/seat-map-templates`)
      .send({ name: "From draft", layout: draft.layout })
      .expect(201);
  });

  it("hides drafts from other organizers and other events", async () => {
    const { id } = await event();
    const other = await event();
    const created = await post(`${EVENTS}/${id}/seat-map-drafts`).expect(202);
    const url = `${EVENTS}/${id}/seat-map-drafts/${created.body.id}`;
    await get(url, stranger).expect(404);
    await get(`${EVENTS}/${other.id}/seat-map-drafts/${created.body.id}`).expect(404);
    await post(`${EVENTS}/${id}/seat-map-drafts`, stranger).expect(404);
  });

  it("refuses drafts for an event that can no longer be edited", async () => {
    const { id } = await event();
    await app.db.pool.query("UPDATE events SET status='PENDING' WHERE id=$1", [id]);
    await post(`${EVENTS}/${id}/seat-map-drafts`)
      .expect(409)
      .expect(({ body }) => expect(body.code).toBe("EVENT_NOT_EDITABLE"));
  });

  it("limits drafts per organizer and closes stale ones as a timeout", async () => {
    const limited = await app.token(randomUUID());
    const { id } = await event(limited);
    const url = `${EVENTS}/${id}/seat-map-drafts`;
    const first = await post(url, limited).expect(202);
    await post(url, limited).expect(202);
    await post(url, limited).expect(202);
    await post(url, limited)
      .expect(429)
      .expect(({ body }) => expect(body.code).toBe("SEAT_MAP_DRAFT_RATE_LIMITED"));
    const total = await app.db.pool.query("SELECT 1 FROM seat_map_drafts WHERE event_id=$1", [id]);
    expect(total.rowCount).toBe(3);

    // Cũ hơn giờ trước thì không còn tính vào hạn mức; PENDING quá hạn thì thành FAILED.
    await ready(`${url}/${first.body.id}`, limited);
    await app.db.pool.query(
      "UPDATE seat_map_drafts SET status='PENDING', layout=NULL, confidence=NULL, created_at=now()-interval '2 hours' WHERE id=$1",
      [first.body.id],
    );
    await get(`${url}/${first.body.id}`, limited)
      .expect(200)
      .expect(({ body }) =>
        expect(body).toMatchObject({ status: "FAILED", error_code: "RECOGNITION_TIMEOUT" }),
      );
    await post(url, limited).expect(202);
  });

  it("enforces the draft states in the database", async () => {
    const { id } = await event();
    const created = await post(`${EVENTS}/${id}/seat-map-drafts`).expect(202);
    await ready(`${EVENTS}/${id}/seat-map-drafts/${created.body.id}`);
    for (const change of [
      "status='DONE'",
      "status='READY', layout=NULL",
      "status='FAILED', error_code=NULL",
    ]) {
      await expect(
        app.db.pool.query(`UPDATE seat_map_drafts SET ${change} WHERE id=$1`, [created.body.id]),
      ).rejects.toMatchObject({ code: "23514" });
    }
  });
});
