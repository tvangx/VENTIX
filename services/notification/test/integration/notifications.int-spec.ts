import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { INestApplication } from "@nestjs/common";
import { createLogger, loadEnv } from "@ticketing/common";
import { newMessage, parseMessage } from "@ticketing/event-contracts";
import { pgDatabase, type Database } from "@ticketing/outbox-inbox";
import { SignJWT, exportSPKI, generateKeyPair, type KeyLike } from "jose";
import request from "supertest";
import { GenericContainer, type StartedTestContainer } from "testcontainers";
import { createApp } from "../../src/bootstrap";
import { envSchema, type Env } from "../../src/config/env.schema";
import { EmailSender } from "../../src/messaging/email-sender";
import { handleMessage } from "../../src/messaging/notify.handler";
import { testDatabase } from "../helpers/database";

interface Mail {
  Subject: string;
  Snippet: string;
}

describe("notifications (integration)", () => {
  let pg: Awaited<ReturnType<typeof testDatabase>>;
  let mailpit: StartedTestContainer;
  let identity: Server;
  let app: INestApplication;
  let db: Database;
  let env: Env;
  let privateKey: KeyLike;

  beforeAll(async () => {
    pg = await testDatabase();
    db = pgDatabase(pg.pool);
    mailpit = await new GenericContainer("axllent/mailpit:v1.33.0")
      .withExposedPorts(1025, 8025)
      .start();
    // identity giả: email theo `sub` trong token.
    identity = createServer((req, res) => {
      const claims = (req.headers.authorization ?? "").split(".")[1] ?? "";
      const { sub } = JSON.parse(Buffer.from(claims, "base64url").toString());
      res.end(JSON.stringify({ id: sub, email: `${sub}@ventix.test` }));
    });
    await new Promise<void>((resolve) => identity.listen(0, "127.0.0.1", resolve));
    const pair = await generateKeyPair("RS256");
    privateKey = pair.privateKey;
    env = loadEnv(envSchema, {
      NODE_ENV: "test",
      DATABASE_URL: pg.url,
      SMTP_HOST: mailpit.getHost(),
      SMTP_PORT: String(mailpit.getMappedPort(1025)),
      IDENTITY_INTERNAL_URL: `http://127.0.0.1:${(identity.address() as AddressInfo).port}`,
      AUTH_ISSUER: "https://identity.test",
      AUTH_AUDIENCE: "ticketing-api",
      AUTH_PUBLIC_KEY_PEM: await exportSPKI(pair.publicKey),
    });
    app = await createApp(env, createLogger("test", { level: "silent" }));
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
    identity?.close();
    await mailpit?.stop();
    await pg?.close();
  });

  const emit = (message: unknown) =>
    db.transaction((exec) => handleMessage(exec, parseMessage(message)));
  const ticket = (userId: string, orderId: string) =>
    newMessage("TicketIssued", {
      ticket_id: randomUUID(),
      order_id: orderId,
      order_item_id: randomUUID(),
      event_id: randomUUID(),
      seat_id: null,
      owner_user_id: userId,
    });
  const sendAll = async (sender = new EmailSender(env, db)) => {
    while (await sender.sendNext());
  };
  async function inbox(userId: string): Promise<Mail[]> {
    const base = `http://${mailpit.getHost()}:${mailpit.getMappedPort(8025)}`;
    const query = encodeURIComponent(`to:${userId}@ventix.test`);
    const res = await fetch(`${base}/api/v1/search?query=${query}`);
    return ((await res.json()) as { messages: Mail[] }).messages;
  }
  async function as(userId: string) {
    const token = await new SignJWT({ roles: ["USER"] })
      .setProtectedHeader({ alg: "RS256" })
      .setSubject(userId)
      .setIssuer(env.AUTH_ISSUER)
      .setAudience(env.AUTH_AUDIENCE)
      .setExpirationTime("5m")
      .sign(privateKey);
    const http = request(app.getHttpServer());
    const path = "/v1/notifications";
    return {
      list: async () =>
        (await http.get(path).set("Authorization", `Bearer ${token}`).expect(200)).body.items,
      read: () => http.post(`${path}/read`).set("Authorization", `Bearer ${token}`).expect(204),
    };
  }

  it("sends one email per order however many tickets or repeated events arrive", async () => {
    const userId = randomUUID();
    const orderId = randomUUID();
    const first = ticket(userId, orderId);
    for (const message of [first, first, ticket(userId, orderId)]) await emit(message);

    // Chưa biết email thì chờ; biết sau khi người dùng mở web.
    await sendAll();
    expect(await inbox(userId)).toEqual([]);
    const user = await as(userId);
    expect(await user.list()).toEqual([
      expect.objectContaining({ title: "Vé của bạn đã sẵn sàng", link: "/tickets", read: false }),
    ]);

    await Promise.all([sendAll(), sendAll()]);
    const mails = await inbox(userId);
    expect(mails).toHaveLength(1);
    expect(mails[0]?.Subject).toBe("Vé của bạn đã sẵn sàng");
    expect(mails[0]?.Snippet).toContain("http://localhost:5173/tickets");
  });

  it("reports order results to the buyer only and marks them read", async () => {
    const userId = randomUUID();
    const orderId = randomUUID();
    const eventId = randomUUID();
    await emit(
      newMessage("OrderCreated", {
        order_id: orderId,
        user_id: userId,
        event_id: eventId,
        items: [],
        ticket_amount_vnd: 0,
        merch_amount_vnd: 0,
        total_amount_vnd: 0,
        expires_at: new Date().toISOString(),
      }),
    );
    await emit(newMessage("OrderExpired", { order_id: orderId, event_id: eventId }));
    await emit(newMessage("OrderExpired", { order_id: randomUUID(), event_id: eventId }));

    const user = await as(userId);
    expect(await user.list()).toEqual([
      expect.objectContaining({ title: "Đơn hàng đã hết hạn", link: `/events/${eventId}` }),
    ]);
    await user.read();
    expect((await user.list())[0].read).toBe(true);
    expect(await (await as(randomUUID())).list()).toEqual([]);
  });

  it("tells the seller and the buyer when a resale completes, once each", async () => {
    const sellerId = randomUUID();
    const buyerId = randomUUID();
    const sold = newMessage("ResaleCompleted", {
      resale_order_id: randomUUID(),
      listing_id: randomUUID(),
      ticket_id: randomUUID(),
      seller_id: sellerId,
      buyer_id: buyerId,
      amount_vnd: 1_500_000,
    });
    await emit(sold);
    await emit(sold);
    await emit({ ...sold, message_id: randomUUID() });

    expect(await (await as(sellerId)).list()).toEqual([
      expect.objectContaining({
        title: "Bán vé lại thành công",
        body: expect.stringContaining("1.500.000đ"),
        link: "/resale",
        read: false,
      }),
    ]);
    expect(await (await as(buyerId)).list()).toEqual([
      expect.objectContaining({ title: "Mua vé bán lại thành công", link: "/tickets" }),
    ]);
  });

  it("retries when SMTP fails and never emails about old events", async () => {
    const userId = randomUUID();
    const orderId = randomUUID();
    await (await as(userId)).list();
    const old = new Date(Date.now() - 2 * 86_400_000).toISOString();
    await emit({ ...ticket(userId, randomUUID()), occurred_at: old });
    await emit(ticket(userId, orderId));

    await sendAll(new EmailSender({ ...env, SMTP_PORT: 1 }, db));
    const key = `tickets-issued:${orderId}:EMAIL`;
    const row = async () =>
      (
        await pg.pool.query("SELECT status, attempts FROM notifications WHERE dedupe_key = $1", [
          key,
        ])
      ).rows[0];
    expect(await row()).toEqual({ status: "PENDING", attempts: 1 });

    await pg.pool.query("UPDATE notifications SET next_attempt_at = now() WHERE dedupe_key = $1", [
      key,
    ]);
    await sendAll();
    expect(await row()).toEqual({ status: "SENT", attempts: 2 });
    expect(await inbox(userId)).toHaveLength(1);
  });
});
