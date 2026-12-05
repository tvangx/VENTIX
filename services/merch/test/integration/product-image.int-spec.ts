import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { envSchema } from "../../src/config/env.schema";
import { ImageStorage } from "../../src/modules/images/image.storage";
import { PNG_BYTES, startFakeS3, type FakeS3 } from "../helpers/fake-s3";
import { realImage } from "../helpers/images";
import { PRODUCTS, merchApp, type MerchApp } from "../helpers/merch-app";

const BUCKET = "merch-images";
const ASSETS = "https://assets.test/merch-images";

describe("product image upload (integration)", () => {
  let app: MerchApp;
  let s3: FakeS3;

  beforeAll(async () => {
    s3 = await startFakeS3();
    app = await merchApp({
      MINIO_ENDPOINT: s3.endpoint,
      MINIO_BUCKET: BUCKET,
      MINIO_ACCESS_KEY: "test",
      MINIO_SECRET_KEY: "test-secret",
      PUBLIC_ASSET_BASE_URL: ASSETS,
    });
  });
  afterAll(async () => {
    await app?.close();
    await s3?.close();
  });

  async function setup() {
    const organizer = await app.organizer();
    const { id } = await organizer.product();
    const path = `${PRODUCTS}/${id}/image`;
    const upload = async (body: Buffer, contentType = "image/png") => {
      const presigned = await organizer
        .send("post", `${path}/presign`, { content_type: contentType, size_bytes: body.length })
        .expect(201);
      const put = await fetch(presigned.body.url as string, {
        method: "PUT",
        headers: presigned.body.headers as Record<string, string>,
        body,
      });
      expect(put.status).toBe(200);
      return presigned.body.upload_id as string;
    };
    const staged = (uploadId: string) => s3.has(BUCKET, `staging/products/${id}/${uploadId}`);
    return { ...organizer, id, path, upload, staged };
  }

  const publicKeys = (id: string) =>
    [...s3.objects.keys()].filter((key) => key.startsWith(`/${BUCKET}/public/products/${id}/`));

  it("presigns, uploads, confirms and attaches WebP + thumbnail", async () => {
    const { id, path, get, send, upload, staged } = await setup();
    const uploadId = await upload(await realImage("png", 2400, 1200));
    const key = randomUUID();
    const body = { upload_id: uploadId, version: 0 };
    const confirmed = await send("post", `${path}/confirm`, body, key).expect(200);
    expect(confirmed.body.version).toBe(1);
    expect(confirmed.body.image_url).toMatch(`${ASSETS}/public/products/${id}/`);
    expect(confirmed.body.thumbnail_url).toMatch(/_thumb\.webp$/);
    expect((await get(`${PRODUCTS}/${id}`)).body).toEqual(confirmed.body);
    expect(staged(uploadId)).toBe(false);

    const objectKey = (confirmed.body.image_url as string).slice(ASSETS.length + 1);
    const stored = s3.stored(BUCKET, objectKey);
    const meta = await sharp(stored?.body).metadata();
    expect([meta.format, meta.width]).toEqual(["webp", 1920]);

    // Gửi lại cùng key: trả kết quả cũ, không xử lý lại.
    const replay = await send("post", `${path}/confirm`, body, key).expect(200);
    expect(replay.body).toEqual(confirmed.body);
    expect(publicKeys(id)).toHaveLength(2);
  });

  it("signs upload URLs for the browser-facing endpoint, keeps server calls internal", async () => {
    const storage = (endpoints: { MINIO_ENDPOINT: string; MINIO_PUBLIC_ENDPOINT?: string }) =>
      new ImageStorage(
        envSchema.parse({
          DATABASE_URL: app.db.url,
          AUTH_ISSUER: "https://identity.test",
          AUTH_AUDIENCE: "ticketing-api",
          AUTH_JWKS_URI: "http://identity.test/jwks.json",
          MINIO_ACCESS_KEY: "test",
          MINIO_SECRET_KEY: "test-secret",
          ...endpoints,
        }),
      );
    const key = `staging/products/${randomUUID()}/${randomUUID()}`;

    // URL presign trỏ tới endpoint công khai và PUT được qua đó.
    const outward = storage({
      MINIO_ENDPOINT: "http://minio.invalid:9000",
      MINIO_PUBLIC_ENDPOINT: s3.endpoint,
    });
    const { url, headers } = await outward.presignUpload(key, "image/png", PNG_BYTES.length);
    expect(new URL(url).origin).toBe(s3.endpoint);
    expect((await fetch(url, { method: "PUT", headers, body: PNG_BYTES })).status).toBe(200);

    // Lời gọi phía server vẫn đi qua MINIO_ENDPOINT.
    const inward = storage({
      MINIO_ENDPOINT: s3.endpoint,
      MINIO_PUBLIC_ENDPOINT: "http://public.invalid:9000",
    });
    expect((await inward.inspect(key))?.size).toBe(PNG_BYTES.length);
    const signed = await inward.presignUpload(key, "image/png", PNG_BYTES.length);
    expect(new URL(signed.url).origin).toBe("http://public.invalid:9000");

    outward.onModuleDestroy();
    inward.onModuleDestroy();
  });

  it("rejects disguised files and removes them", async () => {
    const { id, path, send, upload, staged } = await setup();
    const uploadId = await upload(Buffer.from("<script>alert(1)</script>"));
    const res = await send("post", `${path}/confirm`, { upload_id: uploadId, version: 0 });
    expect([res.status, res.body.code]).toEqual([400, "INVALID_IMAGE_CONTENT"]);
    expect(staged(uploadId)).toBe(false);
    expect(publicKeys(id)).toHaveLength(0);
  });

  it("leaves no public objects when the version is stale", async () => {
    const { id, path, send, upload } = await setup();
    const uploadId = await upload(await realImage("webp"), "image/webp");
    await send("post", `${path}/confirm`, { upload_id: uploadId, version: 7 }).expect(409);
    expect(publicKeys(id)).toHaveLength(0);
    // Ảnh tạm còn nguyên nên thử lại với phiên bản đúng vẫn được.
    await send("post", `${path}/confirm`, { upload_id: uploadId, version: 0 }).expect(200);
  });

  it("validates type, size, upload id and tenant", async () => {
    const { path, send } = await setup();
    const other = await app.organizer();
    const png = { content_type: "image/png", size_bytes: 10 };
    await send("post", `${path}/presign`, { ...png, content_type: "image/gif" }).expect(400);
    const large = await send("post", `${path}/presign`, { ...png, size_bytes: 50_000_000 });
    expect([large.status, large.body.code]).toEqual([400, "IMAGE_TOO_LARGE"]);
    await other.send("post", `${path}/presign`, png).expect(404);
    const confirm = { upload_id: randomUUID(), version: 0 };
    const missing = await send("post", `${path}/confirm`, confirm).expect(404);
    expect(missing.body.code).toBe("UPLOAD_NOT_FOUND");
    await other.send("post", `${path}/confirm`, confirm).expect(404);
  });
});
