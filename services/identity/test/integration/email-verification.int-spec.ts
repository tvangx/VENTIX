import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { INestApplication } from "@nestjs/common";
import { createLogger, loadEnv } from "@ticketing/common";
import { exportPKCS8, exportSPKI, generateKeyPair } from "jose";
import request from "supertest";
import { GenericContainer, StartedTestContainer, Wait } from "testcontainers";
import { createApp } from "../../src/bootstrap";
import { envSchema } from "../../src/config/env.schema";
import { testDatabase } from "../helpers/database";

const password = "A-long-password-123!";

describe("Issue #283 email verification over HTTP + PostgreSQL + Mailpit", () => {
  let db: Awaited<ReturnType<typeof testDatabase>>;
  let mailpit: StartedTestContainer;
  let required: INestApplication;
  let optional: INestApplication;
  let mailApi: string;

  const build = async (extra: Record<string, string>) => {
    const pair = await generateKeyPair("RS256");
    const app = await createApp(
      loadEnv(envSchema, {
        NODE_ENV: "test",
        DATABASE_URL: db.url,
        AUTH_ISSUER: "https://identity.test",
        AUTH_AUDIENCE: "ticketing-api",
        AUTH_PUBLIC_KEY_PEM: await exportSPKI(pair.publicKey),
        JWT_PRIVATE_KEY_PEM: await exportPKCS8(pair.privateKey),
        KYC_SMTP_HOST: mailpit.getHost(),
        KYC_SMTP_PORT: String(mailpit.getMappedPort(1025)),
        KYC_SMTP_FROM: "identity@ventix.test",
        ...extra,
      }),
      createLogger("test", { level: "silent" }),
    );
    await app.init();
    return app;
  };

  beforeAll(async () => {
    db = await testDatabase();
    db.seed();
    mailpit = await new GenericContainer(
      process.env.KYC_TEST_MAILPIT_IMAGE ?? "axllent/mailpit:v1.33.0",
    )
      .withExposedPorts(1025, 8025)
      .withWaitStrategy(Wait.forHttp("/livez", 8025))
      .start();
    mailApi = `http://${mailpit.getHost()}:${mailpit.getMappedPort(8025)}`;
    required = await build({
      EMAIL_VERIFICATION_REQUIRED: "true",
      EMAIL_OTP_COOLDOWN_SECONDS: "60",
    });
    optional = await build({});
  });
  afterAll(async () => {
    await required?.close();
    await optional?.close();
    await mailpit?.stop();
    await db?.close();
  });

  const register = (app: INestApplication, email: string) =>
    request(app.getHttpServer())
      .post("/v1/auth/register")
      .set("Idempotency-Key", randomUUID())
      .send({ email, password });
  const login = (app: INestApplication, email: string) =>
    request(app.getHttpServer()).post("/v1/auth/login").send({ email, password });
  const verify = (email: string, code: string) =>
    request(required.getHttpServer()).post("/v1/auth/email/verify").send({ email, code });
  const resend = (email: string) =>
    request(required.getHttpServer()).post("/v1/auth/email/resend").send({ email });

  async function mails(email: string): Promise<string[]> {
    const list = (await (await fetch(`${mailApi}/api/v1/messages`)).json()) as {
      messages: { ID: string; To: { Address: string }[] }[];
    };
    const bodies: string[] = [];
    for (const message of list.messages.filter((m) => m.To.some((t) => t.Address === email))) {
      const detail = (await (await fetch(`${mailApi}/api/v1/message/${message.ID}`)).json()) as {
        Text: string;
      };
      bodies.push(detail.Text);
    }
    return bodies;
  }
  const codeOf = (text: string) => /\b(\d{6})\b/.exec(text)![1];
  const wrong = (code: string) => (code === "000000" ? "111111" : "000000");

  it("blocks login until the emailed code is verified, then allows it and stores only a hash", async () => {
    const email = "verify-ok@example.test";
    const res = await register(required, email).expect(201);
    expect(res.body).toMatchObject({ email, verification_required: true });
    await login(required, email)
      .expect(403)
      .expect(({ body }) => expect(body.code).toBe("EMAIL_NOT_VERIFIED"));
    const [mail] = await mails(email);
    const code = codeOf(mail);
    const { rows } = await db.pool.query(
      "SELECT code_hash FROM email_verifications WHERE user_id=$1",
      [res.body.id],
    );
    expect(rows[0].code_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(rows[0].code_hash).not.toContain(code);

    await verify(email, wrong(code))
      .expect(400)
      .expect(({ body }) => expect(body.code).toBe("INVALID_CODE"));
    await verify(email, code).expect(200, { verified: true });
    await login(required, email).expect(200);
    const after = await db.pool.query("SELECT email_verified_at FROM users WHERE id=$1; ", [
      res.body.id,
    ]);
    expect(after.rows[0].email_verified_at).not.toBeNull();
    expect(
      (await db.pool.query("SELECT 1 FROM email_verifications WHERE user_id=$1", [res.body.id]))
        .rowCount,
    ).toBe(0);
    // Gọi lại sau khi đã xác minh vẫn thành công (idempotent), không lộ trạng thái.
    await verify(email, code).expect(200);
  });

  it("does not require verification when EMAIL_VERIFICATION_REQUIRED is off", async () => {
    const email = "no-verify@example.test";
    const res = await register(optional, email).expect(201);
    expect(res.body.verification_required).toBe(false);
    await login(optional, email).expect(200);
    expect(await mails(email)).toHaveLength(0);
  });

  it("applies a resend cooldown and always answers 202 without revealing unknown emails", async () => {
    const email = "cooldown@example.test";
    await register(required, email).expect(201);
    await resend(email).expect(202);
    await resend(email).expect(202);
    await resend("nobody@example.test").expect(202);
    expect(await mails(email)).toHaveLength(1);
    expect(await mails("nobody@example.test")).toHaveLength(0);
  });

  it("lets a fresh code replace the old one once the cooldown has passed", async () => {
    const email = "resend@example.test";
    const res = await register(required, email).expect(201);
    const first = codeOf((await mails(email))[0]);
    await db.pool.query(
      "UPDATE email_verifications SET last_sent_at = now() - interval '2 minutes' WHERE user_id=$1",
      [res.body.id],
    );
    await resend(email).expect(202);
    const bodies = await mails(email);
    expect(bodies).toHaveLength(2);
    const latest = bodies.map(codeOf).find((code) => code !== first) ?? first;
    await verify(email, latest).expect(200);
  });

  it("locks after too many wrong attempts and rejects expired codes", async () => {
    const email = "attempts@example.test";
    const res = await register(required, email).expect(201);
    const code = codeOf((await mails(email))[0]);
    for (let i = 0; i < 5; i += 1) await verify(email, wrong(code)).expect(400);
    await verify(email, code)
      .expect(429)
      .expect(({ body }) => expect(body.code).toBe("TOO_MANY_ATTEMPTS"));
    await db.pool.query(
      "UPDATE email_verifications SET attempts=0, expires_at = now() - interval '1 second' WHERE user_id=$1",
      [res.body.id],
    );
    await verify(email, code)
      .expect(400)
      .expect(({ body }) => expect(body.code).toBe("CODE_EXPIRED"));
  });

  it("rejects malformed codes and unknown emails with the same error", async () => {
    await verify("attempts@example.test", "12ab").expect(400);
    await verify("ghost@example.test", "123456")
      .expect(400)
      .expect(({ body }) => expect(body.code).toBe("INVALID_CODE"));
  });
});
