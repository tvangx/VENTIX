import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { createServer, Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createLogger, loadEnv } from "@ticketing/common";
import { newMessage } from "@ticketing/event-contracts";
import { Pool } from "pg";
import { envSchema } from "../../src/config/env.schema";
import { MetricsService } from "../../src/metrics/metrics";
import { SYNTHETIC_MARKER } from "../../src/modules/ingest/item-content";
import { IngestService } from "../../src/modules/ingest/ingest.service";
import { AiDb, startAiDb } from "../support/ai-db";
import { AiKafka, pollUntil, startAiKafka } from "../support/ai-kafka";

/** Catalog giả (thay Kong → event/merch). Dữ liệu tổng hợp, chỉ dùng cho test. */
interface FakeEvent {
  status: 200 | 404 | 500;
  title: string;
  products: Array<{ id: string; skuId: string; name: string }>;
}
const catalog = new Map<string, FakeEvent>();

function startCatalog(): Promise<Server> {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://catalog");
    const eventMatch = /^\/api\/event\/v1\/events\/([0-9a-f-]+)$/.exec(url.pathname);
    const eventId =
      eventMatch?.[1] ??
      (url.pathname === "/api/merch/v1/products" ? url.searchParams.get("event_id") : null);
    const entry = eventId ? catalog.get(eventId) : undefined;
    const status = entry?.status ?? 404;
    res.setHeader("content-type", "application/json");
    if (!entry || status !== 200) {
      res.statusCode = status;
      res.end(JSON.stringify({ code: "SYNTHETIC" }));
      return;
    }
    res.end(
      JSON.stringify(
        eventMatch
          ? {
              id: eventId,
              title: entry.title,
              description: `${SYNTHETIC_MARKER} Sự kiện thử nghiệm`,
              start_at: "2027-01-10T12:00:00.000Z",
              end_at: "2027-01-10T15:00:00.000Z",
              venue: { name: "Venue test", address: "Hà Nội" },
              ticket_classes: [{ name: "GA", price_vnd: 500_000 }],
            }
          : {
              items: entry.products.map((product) => ({
                id: product.id,
                name: product.name,
                description: null,
                skus: [{ id: product.skuId, available: 3 }],
              })),
              next_cursor: null,
            },
      ),
    );
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

function approved(eventId: string, eventVersion: number) {
  return newMessage(
    "EventApproved",
    {
      event_id: eventId,
      organizer_id: randomUUID(),
      title: "Synthetic",
      start_at: "2027-01-10T12:00:00.000Z",
      end_at: "2027-01-10T15:00:00.000Z",
      event_version: eventVersion,
      seat_map_version: 1,
      ticket_classes: [],
      sale_phases: [],
    },
    { version: 2 },
  );
}

describe("AI ingest consumers (real Kafka + pgvector PostgreSQL)", () => {
  let db: AiDb;
  let broker: AiKafka;
  let server: Server;
  let pool: Pool;
  let ingest: IngestService;

  const send = async (topic: string, key: string, values: unknown[]) => {
    const producer = broker.kafka.producer();
    await producer.connect();
    try {
      await producer.send({
        topic,
        acks: -1,
        messages: values.map((value) => ({ key, value: JSON.stringify(value) })),
      });
    } finally {
      await producer.disconnect();
    }
  };
  const processed = async (messageIds: string[]) =>
    (
      await pool.query("SELECT 1 FROM processed_events WHERE message_id = ANY($1::uuid[])", [
        messageIds,
      ])
    ).rowCount ?? 0;
  const item = async (type: string, refId: string) =>
    (
      await pool.query<{ id: string; status: string; title: string; synthetic: boolean }>(
        "SELECT id, status, title, synthetic FROM items WHERE item_type = $1 AND ref_id = $2",
        [type, refId],
      )
    ).rows;

  beforeAll(async () => {
    [db, broker, server] = await Promise.all([startAiDb(), startAiKafka(), startCatalog()]);
    pool = new Pool({ connectionString: db.appUrl, max: 5 });
    const env = loadEnv(envSchema, {
      NODE_ENV: "test",
      DATABASE_URL: db.appUrl,
      AUTH_ISSUER: "https://identity.test",
      AUTH_AUDIENCE: "ticketing-api",
      AUTH_JWKS_URI: "http://localhost/jwks",
      KAFKA_BROKERS: broker.brokers.join(","),
      CATALOG_BASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      CATALOG_TIMEOUT_MS: "1000",
      AI_INGEST_MAX_ATTEMPTS: "2",
      AI_INGEST_MAX_BACKOFF_MS: "50",
    });
    ingest = new IngestService(
      env,
      createLogger("ai-test", { level: "silent" }),
      pool,
      new MetricsService(),
    );
    await ingest.start();
  });
  afterAll(async () => {
    await ingest?.stop();
    await pool?.end();
    await new Promise((resolve) => server?.close(resolve));
    await broker?.close();
    await db?.admin.end();
    await db?.container.stop();
  });

  it("gửi trùng EventApproved và OrderConfirmed 2 lần: kết quả như 1 lần", async () => {
    const eventId = randomUUID();
    const product = { id: randomUUID(), skuId: randomUUID(), name: "Áo tour" };
    catalog.set(eventId, { status: 200, title: "Đêm nhạc A", products: [product] });
    const approvedMsg = approved(eventId, 3);
    await send("event.lifecycle", eventId, [approvedMsg, approvedMsg]);
    await pollUntil(async () => (await processed([approvedMsg.message_id])) === 1);

    const order = newMessage("OrderConfirmed", {
      order_id: randomUUID(),
      user_id: randomUUID(),
      event_id: eventId,
      payment_id: randomUUID(),
      items: [
        {
          order_item_id: randomUUID(),
          item_type: "TICKET_GA",
          ref_id: randomUUID(),
          quantity: 1,
          unit_price_vnd: 500_000,
        },
        {
          order_item_id: randomUUID(),
          item_type: "MERCH",
          ref_id: product.skuId,
          quantity: 1,
          unit_price_vnd: 200_000,
        },
      ],
      ticket_amount_vnd: 500_000,
      merch_amount_vnd: 200_000,
      total_amount_vnd: 700_000,
      confirmed_at: new Date().toISOString(),
    });
    // Cùng đơn được phát lại với message_id mới (relay gửi lại) cũng không tạo dòng thừa.
    const replay = { ...order, message_id: randomUUID() };
    await send("booking.orders", order.data.order_id, [order, order, replay]);
    await pollUntil(async () => (await processed([order.message_id, replay.message_id])) === 2);

    const [eventItem] = await item("EVENT", eventId);
    expect(eventItem).toMatchObject({ status: "ACTIVE", title: "Đêm nhạc A", synthetic: true });
    expect(await item("MERCH", product.id)).toHaveLength(1);
    const { rows } = await pool.query(
      "SELECT kind, user_id FROM interactions WHERE order_id = $1 ORDER BY item_id",
      [order.data.order_id],
    );
    expect(rows).toHaveLength(2);
    expect(rows.every((row) => row.kind === "PURCHASE" && row.user_id === order.data.user_id)).toBe(
      true,
    );
  });

  it("message sai schema vào DLQ, consumer vẫn chạy tiếp", async () => {
    const before = await broker.messageCount("booking.orders.dlq");
    const bad = { ...newMessage("OrderConfirmed", { order_id: "not-a-uuid" }) };
    await send("booking.orders", randomUUID(), [bad]);
    await pollUntil(async () => (await broker.messageCount("booking.orders.dlq")) === before + 1);
    expect(await processed([bad.message_id])).toBe(0);
  });

  it("sự kiện bị hủy bị ẩn cùng merch; EventApproved cũ đến sau không làm hiện lại", async () => {
    const eventId = randomUUID();
    const product = { id: randomUUID(), skuId: randomUUID(), name: "Lightstick" };
    catalog.set(eventId, { status: 200, title: "Đêm nhạc B", products: [product] });
    const first = approved(eventId, 3);
    await send("event.lifecycle", eventId, [first]);
    await pollUntil(async () => (await processed([first.message_id])) === 1);

    const cancelled = newMessage(
      "EventCancelled",
      { event_id: eventId, organizer_id: randomUUID(), reason: "Synthetic", event_version: 4 },
      { version: 2 },
    );
    const late = approved(eventId, 3); // bản cũ đến muộn, catalog (cache) vẫn trả 200
    await send("event.lifecycle", eventId, [cancelled, late]);
    await pollUntil(async () => (await processed([cancelled.message_id, late.message_id])) === 2);

    expect((await item("EVENT", eventId))[0].status).toBe("HIDDEN");
    expect((await item("MERCH", product.id))[0].status).toBe("HIDDEN");
    const active = await pool.query(
      "SELECT 1 FROM items WHERE status = 'ACTIVE' AND (ref_id = $1 OR metadata->>'event_id' = $1::text)",
      [eventId],
    );
    expect(active.rowCount).toBe(0);
  });

  it("catalog lỗi 5xx liên tục: thử hết lượt rồi vào DLQ, items không đổi", async () => {
    const eventId = randomUUID();
    catalog.set(eventId, { status: 500, title: "x", products: [] });
    const before = await broker.messageCount("event.lifecycle.dlq");
    const msg = approved(eventId, 1);
    await send("event.lifecycle", eventId, [msg]);
    await pollUntil(async () => (await broker.messageCount("event.lifecycle.dlq")) === before + 1);
    expect(await item("EVENT", eventId)).toHaveLength(0);
    expect(await processed([msg.message_id])).toBe(0);
  });
});
