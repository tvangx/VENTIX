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
  ID: string;
}

const EVENT_ID = randomUUID();
const CLASS_ID = randomUUID();
const SHIRT_ID = randomUUID();

describe("notifications (integration)", () => {
  let pg: Awaited<ReturnType<typeof testDatabase>>;
  let mailpit: StartedTestContainer;
  let identity: Server;
  let catalog: Server;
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
    // event và merch giả: chỉ biết một sự kiện, một hạng vé và một áo (ở trang thứ hai).
    catalog = createServer((req, res) => {
      const url = new URL(req.url ?? "", "http://catalog");
      const found = (url.pathname + url.search).includes(EVENT_ID);
      res.statusCode = found ? 200 : 404;
      const skus = [{ id: SHIRT_ID, attributes: { size: "M" } }];
      const body = url.pathname.startsWith("/v1/events")
        ? { title: "Đêm nhạc", ticket_classes: [{ id: CLASS_ID, name: "Vé đứng" }] }
        : url.searchParams.has("cursor")
          ? { items: [{ name: "Áo thun", skus }], next_cursor: null }
          : { items: [], next_cursor: randomUUID() };
      res.end(JSON.stringify(body));
    });
    await new Promise<void>((resolve) => catalog.listen(0, "127.0.0.1", resolve));
    const catalogUrl = `http://127.0.0.1:${(catalog.address() as AddressInfo).port}`;
    const pair = await generateKeyPair("RS256");
    privateKey = pair.privateKey;
    env = loadEnv(envSchema, {
      NODE_ENV: "test",
      DATABASE_URL: pg.url,
      SMTP_HOST: mailpit.getHost(),
      SMTP_PORT: String(mailpit.getMappedPort(1025)),
      IDENTITY_INTERNAL_URL: `http://127.0.0.1:${(identity.address() as AddressInfo).port}`,
      EVENT_INTERNAL_URL: catalogUrl,
      MERCH_INTERNAL_URL: catalogUrl,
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
    catalog?.close();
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
      readOne: (id: string) =>
        http.post(`${path}/${id}/read`).set("Authorization", `Bearer ${token}`).expect(204),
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

  /** Đơn 2 ghế + 1 vé đứng + 2 áo, đã thanh toán 1.100.000đ; trả nội dung email khách nhận. */
  async function receiptFor(eventId: string) {
    const userId = randomUUID();
    const orderId = randomUUID();
    const user = await as(userId);
    await user.list();
    const line = (
      item_type: "TICKET_SEAT" | "TICKET_GA" | "MERCH",
      ref_id: string,
      quantity: number,
      unit_price_vnd: number,
    ) => ({ order_item_id: randomUUID(), item_type, ref_id, quantity, unit_price_vnd });
    await emit(
      newMessage("OrderConfirmed", {
        order_id: orderId,
        user_id: userId,
        event_id: eventId,
        payment_id: randomUUID(),
        items: [
          line("MERCH", SHIRT_ID, 2, 300_000),
          line("TICKET_SEAT", randomUUID(), 1, 200_000),
          line("TICKET_SEAT", randomUUID(), 1, 200_000),
          line("TICKET_GA", CLASS_ID, 1, 100_000),
        ],
        ticket_amount_vnd: 500_000,
        merch_amount_vnd: 600_000,
        total_amount_vnd: 1_100_000,
        confirmed_at: new Date().toISOString(),
      }),
    );
    await sendAll();
    const [mail] = await inbox(userId);
    const base = `http://${mailpit.getHost()}:${mailpit.getMappedPort(8025)}`;
    const message = await (await fetch(`${base}/api/v1/message/${mail?.ID}`)).json();
    const text = (message as { Text: string }).Text.replaceAll("\r\n", "\n");
    return { text, orderId, web: (await user.list())[0] };
  }

  it("emails a receipt with item names, ticket and merch amounts", async () => {
    const { text, orderId, web } = await receiptFor(EVENT_ID);
    for (const part of [
      `Mã đơn: ${orderId}`,
      "Sự kiện: Đêm nhạc",
      "- Vé ghế ngồi: 2 x 200.000đ = 400.000đ\n- Vé đứng: 1 x 100.000đ = 100.000đ\n- Áo thun · M: 2 x 300.000đ = 600.000đ",
      "Tiền vé: 500.000đ\nTiền merch: 600.000đ\nTổng cộng: 1.100.000đ",
      "không phải hóa đơn VAT",
      "mã QR nhận hàng",
      `http://localhost:5173/orders/${orderId}`,
    ]) {
      expect(text).toContain(part);
    }
    // Thông báo trên web vẫn là câu ngắn.
    expect(web.body).toBe(`Bạn đã thanh toán 1.100.000đ. Mã đơn: ${orderId}.`);
  });

  it("still emails the receipt when event and merch cannot be reached", async () => {
    const { text } = await receiptFor(randomUUID());
    expect(text).toContain("- Vé: 1 x 100.000đ = 100.000đ");
    expect(text).toContain("- Merch: 2 x 300.000đ = 600.000đ");
    expect(text).toContain("Tổng cộng: 1.100.000đ");
    expect(text).not.toContain("Sự kiện:");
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

  it("marks only the clicked notification read, for its owner only, and repeats safely", async () => {
    const userId = randomUUID();
    const eventId = randomUUID();
    for (const orderId of [randomUUID(), randomUUID()]) {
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
    }
    const user = await as(userId);
    const [first, second] = await user.list();
    // Người khác bấm vào id này: không đổi gì.
    await (await as(randomUUID())).readOne(first.id);
    expect((await user.list()).every((item: { read: boolean }) => !item.read)).toBe(true);

    await user.readOne(first.id);
    await user.readOne(first.id);
    const after = await user.list();
    expect(after.find((item: { id: string }) => item.id === first.id).read).toBe(true);
    expect(after.find((item: { id: string }) => item.id === second.id).read).toBe(false);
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

  it("tells the seller once, per channel, when a resale payout is paid", async () => {
    const sellerId = randomUUID();
    const payoutId = randomUUID();
    const paid = newMessage("ResalePayoutPaid", {
      payout_id: payoutId,
      resale_order_id: randomUUID(),
      listing_id: randomUUID(),
      seller_id: sellerId,
      amount_vnd: 114000,
    });
    for (const message of [paid, paid, { ...paid, message_id: randomUUID() }]) await emit(message);
    const user = await as(sellerId);
    const items = await user.list();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ title: "Tiền bán vé đã được chuyển", read: false });
    expect(items[0].body).toContain("114.000đ");
    // Một email, gửi được sau khi biết email người bán.
    await sendAll();
    await Promise.all([sendAll(), sendAll()]);
    expect(await inbox(sellerId)).toHaveLength(1);
    // Payout khác của cùng người bán là thông báo riêng.
    await emit(
      newMessage("ResalePayoutPaid", {
        payout_id: randomUUID(),
        resale_order_id: randomUUID(),
        listing_id: randomUUID(),
        seller_id: sellerId,
        amount_vnd: 5000,
      }),
    );
    expect(await user.list()).toHaveLength(2);
    // Người khác không thấy.
    expect(await (await as(randomUUID())).list()).toHaveLength(0);
  });

  it("tells the seller once, per channel, when a resale payout is rejected, without any internal reason", async () => {
    const sellerId = randomUUID();
    const rejected = newMessage("ResalePayoutRejected", {
      payout_id: randomUUID(),
      resale_order_id: randomUUID(),
      listing_id: randomUUID(),
      seller_id: sellerId,
      amount_vnd: 76000,
    });
    for (const message of [rejected, rejected, { ...rejected, message_id: randomUUID() }])
      await emit(message);
    const items = await (await as(sellerId)).list();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ title: "Khoản tiền bán vé chưa thể chuyển", read: false });
    expect(items[0].body).toContain("76.000đ");
    await sendAll();
    expect(await inbox(sellerId)).toHaveLength(1);
    expect(await (await as(randomUUID())).list()).toHaveLength(0);
  });

  it("tells the seller on every hold of a resale payout (once per hold), without any internal reason", async () => {
    const sellerId = randomUUID();
    const payoutId = randomUUID();
    const held = (holdId: string) =>
      newMessage("ResalePayoutHeld", {
        hold_id: holdId,
        payout_id: payoutId,
        resale_order_id: randomUUID(),
        listing_id: randomUUID(),
        seller_id: sellerId,
        amount_vnd: 57000,
      });
    const first = held(randomUUID());
    for (const message of [first, first, { ...first, message_id: randomUUID() }])
      await emit(message);
    const user = await as(sellerId);
    const items = await user.list();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      title: "Khoản tiền bán vé đang được tạm giữ",
      read: false,
    });
    expect(items[0].body).toContain("57.000đ");
    // Cùng payout bị giữ lần nữa (hold_id khác) là thông báo mới.
    await emit(held(randomUUID()));
    expect(await user.list()).toHaveLength(2);
    await sendAll();
    expect(await inbox(sellerId)).toHaveLength(2);
    expect(await (await as(randomUUID())).list()).toHaveLength(0);
  });

  it("tells the seller once per resume when a held resale payout is resumed", async () => {
    const sellerId = randomUUID();
    const resumed = newMessage("ResalePayoutResumed", {
      resume_id: randomUUID(),
      payout_id: randomUUID(),
      resale_order_id: randomUUID(),
      listing_id: randomUUID(),
      seller_id: sellerId,
      amount_vnd: 57000,
    });
    for (const message of [resumed, resumed, { ...resumed, message_id: randomUUID() }])
      await emit(message);
    const user = await as(sellerId);
    const items = await user.list();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ title: "Khoản tiền bán vé đã hết tạm giữ", read: false });
    expect(items[0].body).toContain("57.000đ");
    await emit({
      ...resumed,
      message_id: randomUUID(),
      data: { ...resumed.data, resume_id: randomUUID() },
    });
    expect(await user.list()).toHaveLength(2);
    await sendAll();
    expect(await inbox(sellerId)).toHaveLength(2);
    expect(await (await as(randomUUID())).list()).toHaveLength(0);
  });

  it("tells the organizer once per payout transition, without internal reasons or bank data", async () => {
    const recipient = randomUUID();
    const base = {
      payout_id: randomUUID(),
      organizer_id: randomUUID(),
      event_id: randomUUID(),
      event_title: "Đêm nhạc Hà Nội",
      recipient_user_id: recipient,
      payout_amount_vnd: 950000,
    };
    const paid = newMessage("OrganizerPayoutStatusChanged", {
      ...base,
      transition_id: randomUUID(),
      transition: "PAID",
    });
    for (const message of [paid, paid, { ...paid, message_id: randomUUID() }]) await emit(message);
    const user = await as(recipient);
    const items = await user.list();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ title: "Payout đã được chuyển khoản", read: false });
    expect(items[0].body).toContain("950.000đ");
    expect(items[0].body).toContain("Đêm nhạc Hà Nội");
    // Lần giữ khác (transition_id khác) và loại khác đều báo riêng.
    await emit(
      newMessage("OrganizerPayoutStatusChanged", {
        ...base,
        event_title: null,
        transition_id: randomUUID(),
        transition: "HELD",
      }),
    );
    const after = await user.list();
    expect(after).toHaveLength(2);
    expect(after.some((n: { body: string }) => n.body.includes("sự kiện của bạn"))).toBe(true);
    expect(await (await as(randomUUID())).list()).toHaveLength(0);
  });

  it("tells the organizer once about a clawback and reminds a seller once to add a payout account", async () => {
    const recipient = randomUUID();
    const clawback = newMessage("OrganizerClawbackCreated", {
      clawback_id: randomUUID(),
      payout_id: randomUUID(),
      organizer_id: randomUUID(),
      event_id: randomUUID(),
      event_title: "Show A",
      recipient_user_id: recipient,
      amount_vnd: 120000,
    });
    for (const message of [clawback, { ...clawback, message_id: randomUUID() }])
      await emit(message);
    const organizer = await as(recipient);
    const clawbackItems = await organizer.list();
    expect(clawbackItems).toHaveLength(1);
    expect(clawbackItems[0].body).toContain("120.000đ");

    const sellerId = randomUUID();
    const required = newMessage("ResalePayoutAccountRequired", {
      payout_id: randomUUID(),
      resale_order_id: randomUUID(),
      listing_id: randomUUID(),
      seller_id: sellerId,
      amount_vnd: 90000,
    });
    for (const message of [required, { ...required, message_id: randomUUID() }])
      await emit(message);
    const seller = await as(sellerId);
    const items = await seller.list();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ title: "Vui lòng đăng ký tài khoản nhận tiền" });
    expect(items[0].body).toContain("90.000đ");
  });
});
