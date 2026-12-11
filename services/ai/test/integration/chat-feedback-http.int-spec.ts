import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { createLogger, loadEnv } from "@ticketing/common";
import { exportSPKI, generateKeyPair, KeyLike, SignJWT } from "jose";
import { Pool } from "pg";
import request from "supertest";
import { AppModule } from "../../src/app.module";
import { configureApp } from "../../src/bootstrap";
import { envSchema } from "../../src/config/env.schema";
import { MetricsService } from "../../src/metrics/metrics";
import { AiDb, startAiDb } from "../support/ai-db";

/** AI-12: 👍/👎 qua HTTP trên Postgres thật — lưu đúng, gửi lặp không đếm hai lần, sai chủ → 404. */
const silent = createLogger("ai-test", { level: "silent" });

describe("chat feedback over HTTP (integration)", () => {
  let db: AiDb;
  let app: INestApplication;
  let pool: Pool;
  let privateKey: KeyLike;

  const sign = (userId: string): Promise<string> =>
    new SignJWT({ roles: ["USER"] })
      .setProtectedHeader({ alg: "RS256", kid: "test" })
      .setSubject(userId)
      .setIssuer("https://identity.test")
      .setAudience("ticketing-api")
      .setExpirationTime("5m")
      .sign(privateKey);

  const feedbackOf = async (messageId: string): Promise<number | null> =>
    (
      await pool.query<{ feedback: number | null }>(
        "SELECT feedback FROM chat_messages WHERE id = $1",
        [messageId],
      )
    ).rows[0]?.feedback ?? null;

  const ratingCount = async (rating: "up" | "down"): Promise<number> => {
    const metric = app.get(MetricsService).registry.getSingleMetric("ai_chat_feedback_total");
    const values = (await metric?.get())?.values ?? [];
    return values.find((v) => v.labels.rating === rating)?.value ?? 0;
  };

  beforeAll(async () => {
    db = await startAiDb();
    pool = new Pool({ connectionString: db.appUrl });
    const pair = await generateKeyPair("RS256");
    privateKey = pair.privateKey;
    const env = loadEnv(envSchema, {
      NODE_ENV: "test",
      PORT: "3996",
      DATABASE_URL: db.appUrl,
      AUTH_ISSUER: "https://identity.test",
      AUTH_AUDIENCE: "ticketing-api",
      AUTH_PUBLIC_KEY_PEM: await exportSPKI(pair.publicKey),
      LLM_PROVIDER: "mock",
    });
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule.register(env, silent)],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureApp(app, silent);
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    await pool?.end();
    await db?.admin.end();
    await db?.container.stop();
  });

  it("stores the rating idempotently and hides other people's answers behind 404", async () => {
    const server = app.getHttpServer();
    const asked = await request(server)
      .post("/v1/chat")
      .send({ question: "Giữ ghế được bao lâu?" })
      .expect(200);
    const sessionId = asked.body.session_id as string;
    const messageId = asked.body.message_id as string;
    const url = `/v1/chat/messages/${messageId}/feedback`;

    await request(server).put(url).send({ session_id: sessionId, rating: "up" }).expect(204);
    await request(server).put(url).send({ session_id: sessionId, rating: "up" }).expect(204);
    expect(await feedbackOf(messageId)).toBe(1);
    expect(await ratingCount("up")).toBe(1); // gửi lặp cùng giá trị không đếm lần hai

    await request(server).put(url).send({ session_id: sessionId, rating: "down" }).expect(204);
    expect(await feedbackOf(messageId)).toBe(-1);
    expect(await ratingCount("down")).toBe(1);

    // Phiên khách bị người đăng nhập khác dùng, hoặc sai session_id: 404, không đổi dữ liệu.
    const stranger = await sign(randomUUID());
    const notOwner = await request(server)
      .put(url)
      .set("Authorization", `Bearer ${stranger}`)
      .send({ session_id: sessionId, rating: "up" })
      .expect(404);
    expect(notOwner.headers["content-type"]).toMatch(/application\/problem\+json/);
    expect(notOwner.body.code).toBe("CHAT_MESSAGE_NOT_FOUND");
    await request(server).put(url).send({ session_id: randomUUID(), rating: "up" }).expect(404);
    expect(await feedbackOf(messageId)).toBe(-1);
    expect(await ratingCount("up")).toBe(1);
  });
});
