import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { EVENTS, VENUES, eventInput, organizerApp, venueInput } from "../helpers/organizer-app";
import { startFakeS3, type FakeS3 } from "../helpers/fake-s3";
import { CONTENT_TYPE, realImage, type ImageFormat } from "../helpers/images";

const BUCKET = "event-banners";
const MAX = 200_000;
const BASE = "https://cdn.test/event-banners";

describe("#106 seat map background image (presign, PUT, confirm, layout.background)", () => {
  let app: Awaited<ReturnType<typeof organizerApp>>;
  let s3: FakeS3;
  let tenant: string;
  let token: string;
  let outsider: string;

  beforeAll(async () => {
    s3 = await startFakeS3();
    app = await organizerApp({
      env: {
        MINIO_ENDPOINT: s3.endpoint,
        MINIO_BUCKET: BUCKET,
        MINIO_ACCESS_KEY: "test-access",
        MINIO_SECRET_KEY: "test-secret",
        PUBLIC_ASSET_BASE_URL: BASE,
        UPLOAD_MAX_BYTES: String(MAX),
      },
    });
    tenant = randomUUID();
    token = await app.token(tenant);
    outsider = await app.token(randomUUID());
  });

  afterAll(async () => {
    await app?.close();
    await s3?.close();
  });

  const post = (url: string, data: object, auth = token, key: string | null = randomUUID()) => {
    const req = app.http.post(url).auth(auth, { type: "bearer" });
    return (key ? req.set("Idempotency-Key", key) : req).send(data);
  };

  async function createEvent() {
    const venue = await post(VENUES, venueInput).expect(201);
    const event = await post(EVENTS, eventInput(venue.body.id)).expect(201);
    const ticketClass = await post(`${EVENTS}/${event.body.id}/ticket-classes`, {
      name: "Seated",
      price_vnd: 100000,
      capacity: 1000,
      kind: "SEATED",
    }).expect(201);
    return { id: event.body.id as string, classId: ticketClass.body.id as string };
  }

  const presign = (eventId: string, contentType: string, size: number, auth = token) =>
    post(
      `${EVENTS}/${eventId}/seat-map-image/presign`,
      { content_type: contentType, size_bytes: size },
      auth,
    );

  async function upload(eventId: string, bytes: Buffer, contentType = "image/png") {
    const res = await presign(eventId, contentType, bytes.length);
    expect(res.status).toBe(201);
    const put = await fetch(res.body.url, {
      method: "PUT",
      headers: res.body.headers,
      body: bytes,
    });
    expect(put.status).toBe(200);
    return res.body.upload_id as string;
  }

  const confirm = (eventId: string, upload_id: string, auth = token, key?: string) =>
    post(`${EVENTS}/${eventId}/seat-map-image/confirm`, { upload_id }, auth, key ?? randomUUID());

  /** Tải và xác nhận một ảnh nền; trả khóa công khai. */
  async function uploadedKey(eventId: string, width = 300, height = 200) {
    const uploadId = await upload(eventId, await realImage("png", width, height));
    const res = await confirm(eventId, uploadId).expect(200);
    return res.body.image_key as string;
  }

  const staged = (eventId: string, uploadId: string) =>
    s3.has(BUCKET, `staging/seat-maps/${eventId}/${uploadId}`);
  const publicKeys = (eventId: string) =>
    [...s3.objects.keys()].filter((key) => key.includes(`/public/seat-maps/${eventId}/`));

  const canvas = { width: 1000, height: 800 };
  const layoutOf = (classId: string, background?: object) => ({
    canvas,
    ...(background && { background }),
    zones: [
      {
        name: "A",
        blocks: [{ name: "B", rows: [{ label: "R1", seats: 5, ticket_class_id: classId }] }],
      },
    ],
  });
  const background = (image_key: string, over: object = {}) => ({
    image_key,
    x: 0,
    y: 0,
    width: 1000,
    height: 800,
    opacity: 0.4,
    ...over,
  });
  const createMap = (eventId: string, layout: object, auth = token, key = randomUUID()) =>
    post(`${EVENTS}/${eventId}/seat-maps`, { layout }, auth, key);

  describe("upload", () => {
    it("requires an Organizer token with a tenant", async () => {
      const { id } = await createEvent();
      await app.http.post(`${EVENTS}/${id}/seat-map-image/presign`).send({}).expect(401);
      const png = await realImage("png");
      expect(
        (await presign(id, "image/png", png.length, await app.token(tenant, ["USER"]))).status,
      ).toBe(403);
      expect((await presign(id, "image/png", png.length, await app.token())).status).toBe(403);
    });

    it.each(["jpeg", "png", "webp"] as ImageFormat[])(
      "uploads a %s, publishes one WebP under public/seat-maps with no thumbnail",
      async (format) => {
        const { id } = await createEvent();
        const uploadId = await upload(id, await realImage(format, 800, 400), CONTENT_TYPE[format]);
        expect(staged(id, uploadId)).toBe(true);

        const res = await confirm(id, uploadId);
        expect(res.status).toBe(200);
        expect(res.body.image_key).toMatch(
          new RegExp(`^public/seat-maps/${id}/[0-9a-f-]{36}\\.webp$`),
        );
        expect(res.body).toMatchObject({
          image_url: `${BASE}/${res.body.image_key}`,
          width: 800,
          height: 400,
        });
        const object = s3.stored(BUCKET, res.body.image_key);
        expect(await sharp(object?.body).metadata()).toMatchObject({ format: "webp", width: 800 });
        expect(object?.contentType).toBe("image/webp");
        expect(staged(id, uploadId)).toBe(false);
        expect(publicKeys(id)).toEqual([`/${BUCKET}/${res.body.image_key}`]);
      },
    );

    it("downsizes to a 4096 px long edge", async () => {
      const { id } = await createEvent();
      const uploadId = await upload(id, await realImage("png", 5000, 1000));
      const res = await confirm(id, uploadId).expect(200);
      expect(res.body).toMatchObject({ width: 4096, height: 819 });
    });

    it("replays the same confirm for the same Idempotency-Key and refuses a second one", async () => {
      const { id } = await createEvent();
      const uploadId = await upload(id, await realImage("png"));
      const idem = randomUUID();
      const first = await confirm(id, uploadId, token, idem).expect(200);
      const replay = await confirm(id, uploadId, token, idem).expect(200);
      expect(replay.body).toEqual(first.body);
      expect(publicKeys(id)).toHaveLength(1);
      const again = await confirm(id, uploadId).expect(404);
      expect(again.body.code).toBe("UPLOAD_NOT_FOUND");
      expect(publicKeys(id)).toHaveLength(1);
    });

    it("rejects presign with a reused key but a different body", async () => {
      const { id } = await createEvent();
      const idem = randomUUID();
      await post(
        `${EVENTS}/${id}/seat-map-image/presign`,
        { content_type: "image/png", size_bytes: 10 },
        token,
        idem,
      ).expect(201);
      const res = await post(
        `${EVENTS}/${id}/seat-map-image/presign`,
        { content_type: "image/png", size_bytes: 11 },
        token,
        idem,
      ).expect(409);
      expect(res.body.code).toBe("IDEMPOTENCY_KEY_REUSED");
    });

    it("requires an Idempotency-Key", async () => {
      const { id } = await createEvent();
      const res = await post(
        `${EVENTS}/${id}/seat-map-image/presign`,
        { content_type: "image/png", size_bytes: 10 },
        token,
        null,
      ).expect(400);
      expect(res.body.code).toBe("INVALID_IDEMPOTENCY_KEY");
    });

    it("rejects unsupported type and oversized declarations at presign", async () => {
      const { id } = await createEvent();
      expect((await presign(id, "image/gif", 10)).status).toBe(400);
      const big = await presign(id, "image/png", MAX + 1);
      expect(big.status).toBe(400);
      expect(big.body.code).toBe("IMAGE_TOO_LARGE");
      const zero = await presign(id, "image/png", 0);
      expect(zero.status).toBe(400);
    });

    it("rejects a file whose bytes are not the declared image and deletes it from staging", async () => {
      const { id } = await createEvent();
      const fake = Buffer.from("<html><script>alert(1)</script></html>");
      const uploadId = await upload(id, fake, "image/png");
      const res = await confirm(id, uploadId);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe("INVALID_IMAGE_CONTENT");
      expect(staged(id, uploadId)).toBe(false);
      expect(publicKeys(id)).toHaveLength(0);
    });

    it("rejects content swapped for another type than the one signed", async () => {
      const { id } = await createEvent();
      const jpeg = await realImage("jpeg");
      const uploadId = await upload(id, jpeg, "image/png");
      const res = await confirm(id, uploadId);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe("INVALID_IMAGE_CONTENT");
      expect(publicKeys(id)).toHaveLength(0);
    });

    it("rejects an object larger than UPLOAD_MAX_BYTES that bypassed presign limits", async () => {
      const { id } = await createEvent();
      const uploadId = randomUUID();
      const png = await realImage("png", 64, 64);
      s3.put(
        BUCKET,
        `staging/seat-maps/${id}/${uploadId}`,
        Buffer.concat([png, Buffer.alloc(MAX)]),
        "image/png",
      );
      const res = await confirm(id, uploadId);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe("IMAGE_TOO_LARGE");
      expect(staged(id, uploadId)).toBe(false);
    });

    it("rejects a corrupt image that has valid magic bytes", async () => {
      const { id } = await createEvent();
      const truncated = (await realImage("png", 400, 400)).subarray(0, 60);
      const uploadId = await upload(id, truncated);
      const res = await confirm(id, uploadId);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe("INVALID_IMAGE_CONTENT");
      expect(staged(id, uploadId)).toBe(false);
    });

    it("answers UPLOAD_NOT_FOUND when nothing was PUT", async () => {
      const { id } = await createEvent();
      const res = await confirm(id, randomUUID());
      expect(res.status).toBe(404);
      expect(res.body.code).toBe("UPLOAD_NOT_FOUND");
    });

    it("blocks another tenant at presign and confirm without touching storage", async () => {
      const { id } = await createEvent();
      const uploadId = await upload(id, await realImage("png"));
      const before = s3.requests.length;
      expect((await presign(id, "image/png", 10, outsider)).status).toBe(404);
      expect((await confirm(id, uploadId, outsider)).status).toBe(404);
      expect(s3.requests.length).toBe(before);
      expect(staged(id, uploadId)).toBe(true);
      await confirm(id, uploadId).expect(200);
    });

    it("refuses an event that is no longer editable", async () => {
      const { id } = await createEvent();
      const uploadId = await upload(id, await realImage("png"));
      await app.db.pool.query("UPDATE events SET status='PENDING' WHERE id=$1", [id]);
      expect((await presign(id, "image/png", 10)).status).toBe(409);
      const res = await confirm(id, uploadId);
      expect(res.status).toBe(409);
      expect(res.body.code).toBe("EVENT_NOT_EDITABLE");
      expect(publicKeys(id)).toHaveLength(0);
    });
  });

  describe("layout.background", () => {
    it("keeps old layouts without background valid and reports background_url null", async () => {
      const { id, classId } = await createEvent();
      const created = await createMap(id, layoutOf(classId)).expect(201);
      expect(created.body.background_url).toBeNull();
      expect(created.body.layout).not.toHaveProperty("background");
      const read = await app.http
        .get(`${EVENTS}/${id}/seat-maps/${created.body.version}`)
        .auth(token, { type: "bearer" })
        .expect(200);
      expect(read.body.background_url).toBeNull();
    });

    it("stores the background and returns background_url from create, get and list", async () => {
      const { id, classId } = await createEvent();
      const key = await uploadedKey(id);
      const bg = background(key, { x: 10, y: 20, width: 500, height: 300, opacity: 0.25 });
      const created = await createMap(id, layoutOf(classId, bg)).expect(201);
      expect(created.body.layout.background).toEqual(bg);
      expect(created.body.background_url).toBe(`${BASE}/${key}`);
      const read = await app.http
        .get(`${EVENTS}/${id}/seat-maps/${created.body.version}`)
        .auth(token, { type: "bearer" })
        .expect(200);
      expect(read.body.background_url).toBe(`${BASE}/${key}`);
      const list = await app.http
        .get(`${EVENTS}/${id}/seat-maps`)
        .auth(token, { type: "bearer" })
        .expect(200);
      expect(list.body.items[0].background_url).toBe(`${BASE}/${key}`);
      const row = await app.db.pool.query("SELECT layout FROM seat_maps WHERE event_id=$1", [id]);
      expect(row.rows[0].layout.background).toEqual(bg);
    });

    it("does not change seat codes or counts when only the background differs", async () => {
      const { id, classId } = await createEvent();
      const key = await uploadedKey(id);
      await createMap(id, layoutOf(classId)).expect(201);
      await createMap(id, layoutOf(classId, background(key))).expect(201);
      const seats = await app.db.pool.query(
        `SELECT m.version, count(*)::int AS seats, string_agg(s.row_label || ':' || s.seat_no, ',' ORDER BY s.row_label, s.seat_no) AS codes
         FROM seats s JOIN blocks b ON b.id=s.block_id JOIN zones z ON z.id=b.zone_id
         JOIN seat_maps m ON m.id=z.seat_map_id WHERE m.event_id=$1 GROUP BY m.version ORDER BY m.version`,
        [id],
      );
      expect(seats.rows).toHaveLength(2);
      expect(seats.rows[0].codes).toBe(seats.rows[1].codes);
      expect(seats.rows[0].seats).toBe(5);
    });

    it.each([
      ["outside the canvas", { width: 1001 }],
      ["negative origin", { x: -1 }],
      ["zero width", { width: 0 }],
      ["opacity above 1", { opacity: 1.5 }],
      ["opacity below 0", { opacity: -0.1 }],
      ["unknown field", { rotation: 10 }],
    ])("rejects a background %s with INVALID_BACKGROUND", async (_name, over) => {
      const { id, classId } = await createEvent();
      const key = await uploadedKey(id);
      const res = await createMap(id, layoutOf(classId, background(key, over)));
      expect(res.status).toBe(400);
      expect(res.body.code).toBe("INVALID_BACKGROUND");
      const count = await app.db.pool.query(
        "SELECT count(*)::int AS n FROM seat_maps WHERE event_id=$1",
        [id],
      );
      expect(count.rows[0].n).toBe(0);
    });

    it("rejects a background without a canvas", async () => {
      const { id, classId } = await createEvent();
      const key = await uploadedKey(id);
      const noCanvas: Partial<ReturnType<typeof layoutOf>> = layoutOf(classId, background(key));
      delete noCanvas.canvas;
      const res = await createMap(id, noCanvas);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe("INVALID_BACKGROUND");
    });

    it("rejects a key that was never confirmed or no longer exists", async () => {
      const { id, classId } = await createEvent();
      const ghost = `public/seat-maps/${id}/${randomUUID()}.webp`;
      const res = await createMap(id, layoutOf(classId, background(ghost)));
      expect(res.status).toBe(400);
      expect(res.body.code).toBe("INVALID_BACKGROUND");
    });

    it("rejects a staging key, a banner key and a key of another event", async () => {
      const mine = await createEvent();
      const theirs = await createEvent();
      const foreign = await uploadedKey(theirs.id);
      for (const key of [
        `staging/seat-maps/${mine.id}/${randomUUID()}`,
        `public/events/${mine.id}/${randomUUID()}.webp`,
        foreign,
      ]) {
        const res = await createMap(mine.id, layoutOf(mine.classId, background(key)));
        expect(res.status).toBe(400);
        expect(res.body.code).toBe("INVALID_BACKGROUND");
      }
      expect(s3.has(BUCKET, foreign)).toBe(true);
    });

    it("blocks another tenant from using or probing a key, and keeps the image", async () => {
      const mine = await createEvent();
      const key = await uploadedKey(mine.id);
      const before = s3.requests.length;
      const res = await createMap(mine.id, layoutOf(mine.classId, background(key)), outsider);
      expect(res.status).toBe(404);
      expect(s3.requests.length).toBe(before);
      expect(s3.has(BUCKET, key)).toBe(true);
    });

    it("deletes the previous public object after replacing the background", async () => {
      const { id, classId } = await createEvent();
      const first = await uploadedKey(id);
      const second = await uploadedKey(id);
      await createMap(id, layoutOf(classId, background(first))).expect(201);
      expect(s3.has(BUCKET, first)).toBe(true);
      await createMap(id, layoutOf(classId, background(second))).expect(201);
      expect(s3.has(BUCKET, first)).toBe(false);
      expect(s3.has(BUCKET, second)).toBe(true);
    });

    it("keeps the object when the new version reuses the same background", async () => {
      const { id, classId } = await createEvent();
      const key = await uploadedKey(id);
      await createMap(id, layoutOf(classId, background(key))).expect(201);
      await createMap(id, layoutOf(classId, background(key, { opacity: 0.9 }))).expect(201);
      expect(s3.has(BUCKET, key)).toBe(true);
    });

    it("deletes the previous object when the background is removed", async () => {
      const { id, classId } = await createEvent();
      const key = await uploadedKey(id);
      await createMap(id, layoutOf(classId, background(key))).expect(201);
      const removed = await createMap(id, layoutOf(classId)).expect(201);
      expect(removed.body.background_url).toBeNull();
      expect(s3.has(BUCKET, key)).toBe(false);
    });

    it("does not delete the old object when the new layout fails to commit", async () => {
      const { id, classId } = await createEvent();
      const first = await uploadedKey(id);
      const second = await uploadedKey(id);
      await createMap(id, layoutOf(classId, background(first))).expect(201);
      const bad = layoutOf(randomUUID(), background(second));
      const res = await createMap(id, bad);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe("INVALID_SEAT_CLASS");
      expect(s3.has(BUCKET, first)).toBe(true);
      expect(s3.has(BUCKET, second)).toBe(true);
    });

    it("does not delete again when the same request is replayed", async () => {
      const { id, classId } = await createEvent();
      const first = await uploadedKey(id);
      const second = await uploadedKey(id);
      await createMap(id, layoutOf(classId, background(first))).expect(201);
      const idem = randomUUID();
      const layout = layoutOf(classId, background(second));
      const created = await createMap(id, layout, token, idem).expect(201);
      expect(s3.has(BUCKET, first)).toBe(false);
      const replay = await createMap(id, layout, token, idem).expect(201);
      expect(replay.body).toEqual(created.body);
      const count = await app.db.pool.query(
        "SELECT count(*)::int AS n FROM seat_maps WHERE event_id=$1",
        [id],
      );
      expect(count.rows[0].n).toBe(2);
      expect(s3.has(BUCKET, second)).toBe(true);
    });

    it("still creates the layout when deleting the old object fails", async () => {
      const { id, classId } = await createEvent();
      const first = await uploadedKey(id);
      const second = await uploadedKey(id);
      await createMap(id, layoutOf(classId, background(first))).expect(201);
      s3.failDeletes.add(first);
      try {
        const res = await createMap(id, layoutOf(classId, background(second)));
        expect(res.status).toBe(201);
        expect(res.body.background_url).toBe(`${BASE}/${second}`);
      } finally {
        s3.failDeletes.delete(first);
      }
      // Xóa lỗi chỉ để lại object mồ côi, dữ liệu nghiệp vụ vẫn đúng.
      expect(s3.requests).toContain(`DELETE /${BUCKET}/${first}`);
      expect(s3.has(BUCKET, first)).toBe(true);
      const latest = await app.db.pool.query(
        "SELECT layout FROM seat_maps WHERE event_id=$1 ORDER BY version DESC LIMIT 1",
        [id],
      );
      expect(latest.rows[0].layout.background.image_key).toBe(second);
    });

    it("exposes background_url in the public catalog detail once published", async () => {
      const { id, classId } = await createEvent();
      const key = await uploadedKey(id);
      await createMap(id, layoutOf(classId, background(key))).expect(201);
      await app.db.pool.query("UPDATE events SET status='PUBLISHED' WHERE id=$1", [id]);
      await app.db.pool.query("UPDATE seat_maps SET published_at=now() WHERE event_id=$1", [id]);
      const detail = await app.http.get(`/v1/events/${id}`).expect(200);
      expect(detail.body.seat_map.background_url).toBe(`${BASE}/${key}`);
      expect(detail.body.seat_map.layout.background.image_key).toBe(key);
    });
  });
});
