import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { INestApplication } from "@nestjs/common";
import { createLogger, loadEnv } from "@ticketing/common";
import { exportSPKI, generateKeyPair, KeyLike, SignJWT } from "jose";
import request from "supertest";
import { createApp } from "../../src/bootstrap";
import { envSchema } from "../../src/config/env.schema";
import { AiDb, startAiDb } from "../support/ai-db";

/**
 * AI-09: POST /v1/interactions qua HTTP thật + postgres-ai (Testcontainers).
 * Dữ liệu là dữ liệu tổng hợp của test (synthetic = true).
 */
describe("interactions HTTP (integration)", () => {
  let db: AiDb;
  let app: INestApplication;
  let privateKey: KeyLike;
  const eventRef = randomUUID();
  const anonymousId = randomUUID();

  const rows = async (): Promise<
    Array<{ user_id: string | null; anonymous_id: string | null; kind: string }>
  > =>
    (
      await db.admin.query(
        `SELECT x.user_id, x.anonymous_id, x.kind FROM interactions x
           JOIN items i ON i.id = x.item_id WHERE i.ref_id = $1 ORDER BY x.id`,
        [eventRef],
      )
    ).rows;

  beforeAll(async () => {
    db = await startAiDb();
    const pair = await generateKeyPair("RS256");
    privateKey = pair.privateKey;
    const env = loadEnv(envSchema, {
      NODE_ENV: "test",
      PORT: "3999",
      DATABASE_URL: db.appUrl,
      AUTH_ISSUER: "https://identity.test",
      AUTH_AUDIENCE: "ticketing-api",
      AUTH_PUBLIC_KEY_PEM: await exportSPKI(pair.publicKey),
      LLM_PROVIDER: "mock",
    });
    app = await createApp(env, createLogger("ai-test", { level: "silent" }));
    await app.init();
    await db.admin.query(
      `INSERT INTO items (id, item_type, ref_id, title, content, synthetic)
       VALUES ($1, 'EVENT', $2, 'Đêm nhạc tổng hợp', 'Sự kiện tổng hợp cho test.', true)`,
      [randomUUID(), eventRef],
    );
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await db?.admin.end();
    await db?.container.stop();
  });

  it("records a guest view once per window, and a signed-in view under the user id only", async () => {
    const view = { item_type: "EVENT", ref_id: eventRef, kind: "VIEW", anonymous_id: anonymousId };
    await request(app.getHttpServer()).post("/v1/interactions").send(view).expect(204);
    // Tải lại trang: không tính thêm lượt.
    await request(app.getHttpServer()).post("/v1/interactions").send(view).expect(204);
    // Item không tồn tại: bỏ qua, vẫn 204.
    await request(app.getHttpServer())
      .post("/v1/interactions")
      .send({ ...view, ref_id: randomUUID() })
      .expect(204);

    const userId = randomUUID();
    const token = await new SignJWT({ roles: ["USER"] })
      .setProtectedHeader({ alg: "RS256", kid: "test" })
      .setSubject(userId)
      .setIssuer("https://identity.test")
      .setAudience("ticketing-api")
      .setExpirationTime("5m")
      .sign(privateKey);
    await request(app.getHttpServer())
      .post("/v1/interactions")
      .set("Authorization", `Bearer ${token}`)
      .send(view)
      .expect(204);

    expect(await rows()).toEqual([
      { user_id: null, anonymous_id: anonymousId, kind: "VIEW" },
      { user_id: userId, anonymous_id: null, kind: "VIEW" },
    ]);
  });

  it("invalid Bearer is 401 (never downgraded to guest) and hidden items are not recorded", async () => {
    const hiddenRef = randomUUID();
    await db.admin.query(
      `INSERT INTO items (id, item_type, ref_id, title, content, status, synthetic)
       VALUES ($1, 'EVENT', $2, 'Sự kiện đã ẩn', 'Sự kiện tổng hợp cho test.', 'HIDDEN', true)`,
      [randomUUID(), hiddenRef],
    );
    const before = (await rows()).length;
    await request(app.getHttpServer())
      .post("/v1/interactions")
      .set("Authorization", "Bearer not-a-jwt")
      .send({ item_type: "EVENT", ref_id: eventRef, kind: "CLICK", anonymous_id: anonymousId })
      .expect(401);
    await request(app.getHttpServer())
      .post("/v1/interactions")
      .send({ item_type: "EVENT", ref_id: hiddenRef, kind: "VIEW", anonymous_id: anonymousId })
      .expect(204);
    expect(await rows()).toHaveLength(before);
    const hidden = await db.admin.query(
      `SELECT 1 FROM interactions x JOIN items i ON i.id = x.item_id WHERE i.ref_id = $1`,
      [hiddenRef],
    );
    expect(hidden.rowCount).toBe(0);
  });

  it("counts once under 20 parallel duplicates, and again after the 30-minute window", async () => {
    const guest = randomUUID();
    const click = { item_type: "EVENT", ref_id: eventRef, kind: "CLICK", anonymous_id: guest };
    const statuses = await Promise.all(
      Array.from({ length: 20 }, () =>
        request(app.getHttpServer()).post("/v1/interactions").send(click),
      ),
    );
    expect(statuses.every((res) => res.status === 204)).toBe(true);
    const clicks = async (): Promise<number> =>
      (
        await db.admin.query(
          `SELECT 1 FROM interactions WHERE anonymous_id = $1 AND kind = 'CLICK'`,
          [guest],
        )
      ).rowCount ?? 0;
    expect(await clicks()).toBe(1);

    // Đẩy lượt cũ ra ngoài cửa sổ 30 phút: lượt mới được tính.
    await db.admin.query(
      `UPDATE interactions SET created_at = now() - interval '31 minutes' WHERE anonymous_id = $1`,
      [guest],
    );
    await request(app.getHttpServer()).post("/v1/interactions").send(click).expect(204);
    expect(await clicks()).toBe(2);
  });

  it("rejects a request with neither token nor anonymous_id (400 ACTOR_REQUIRED)", async () => {
    const res = await request(app.getHttpServer())
      .post("/v1/interactions")
      .send({ item_type: "EVENT", ref_id: eventRef, kind: "CLICK" })
      .expect(400);
    expect(res.body.code).toBe("ACTOR_REQUIRED");
  });
});
