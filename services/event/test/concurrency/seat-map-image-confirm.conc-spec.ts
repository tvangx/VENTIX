import { randomUUID } from "node:crypto";
import { EVENTS, VENUES, eventInput, organizerApp, venueInput } from "../helpers/organizer-app";
import { startFakeS3, type FakeS3 } from "../helpers/fake-s3";
import { realImage } from "../helpers/images";

const CONCURRENCY = 50;
const BUCKET = "event-banners";

describe("#106 seat map image confirm under concurrency", () => {
  let app: Awaited<ReturnType<typeof organizerApp>>;
  let s3: FakeS3;
  let token: string;

  beforeAll(async () => {
    s3 = await startFakeS3();
    app = await organizerApp({
      env: {
        MINIO_ENDPOINT: s3.endpoint,
        MINIO_BUCKET: BUCKET,
        MINIO_ACCESS_KEY: "test-access",
        MINIO_SECRET_KEY: "test-secret",
      },
    });
    token = await app.token(randomUUID());
  });

  afterAll(async () => {
    await app?.close();
    await s3?.close();
  });

  const post = (url: string, data: object, key = randomUUID()) =>
    app.http.post(url).auth(token, { type: "bearer" }).set("Idempotency-Key", key).send(data);

  async function eventWithUpload() {
    const venue = await post(VENUES, venueInput).expect(201);
    const event = await post(EVENTS, eventInput(venue.body.id)).expect(201);
    const png = await realImage("png", 200, 100);
    const signed = (
      await post(`${EVENTS}/${event.body.id}/seat-map-image/presign`, {
        content_type: "image/png",
        size_bytes: png.length,
      }).expect(201)
    ).body;
    const put = await fetch(signed.url, { method: "PUT", headers: signed.headers, body: png });
    expect(put.status).toBe(200);
    return { eventId: event.body.id as string, uploadId: signed.upload_id as string };
  }

  const publicKeys = (eventId: string) =>
    [...s3.objects.keys()].filter((key) => key.includes(`/public/seat-maps/${eventId}/`));

  it("applies one confirm once when 50 requests share an Idempotency-Key", async () => {
    const { eventId, uploadId } = await eventWithUpload();
    const idem = randomUUID();
    const results = await Promise.all(
      Array.from({ length: CONCURRENCY }, () =>
        post(`${EVENTS}/${eventId}/seat-map-image/confirm`, { upload_id: uploadId }, idem),
      ),
    );
    expect(results.map((res) => res.status)).toEqual(Array(CONCURRENCY).fill(200));
    for (const res of results) expect(res.body).toEqual(results[0].body);
    expect(publicKeys(eventId)).toEqual([`/${BUCKET}/${results[0].body.image_key}`]);
  });

  it("lets exactly one of 50 confirms with different keys win and leaves no orphan", async () => {
    const { eventId, uploadId } = await eventWithUpload();
    const results = await Promise.all(
      Array.from({ length: CONCURRENCY }, () =>
        post(`${EVENTS}/${eventId}/seat-map-image/confirm`, { upload_id: uploadId }),
      ),
    );
    const won = results.filter((res) => res.status === 200);
    const lost = results.filter((res) => res.status === 404);
    expect(won).toHaveLength(1);
    expect(lost).toHaveLength(CONCURRENCY - 1);
    for (const res of lost) expect(res.body.code).toBe("UPLOAD_NOT_FOUND");
    expect(publicKeys(eventId)).toEqual([`/${BUCKET}/${won[0].body.image_key}`]);
    expect(s3.has(BUCKET, `staging/seat-maps/${eventId}/${uploadId}`)).toBe(false);
  });
});
