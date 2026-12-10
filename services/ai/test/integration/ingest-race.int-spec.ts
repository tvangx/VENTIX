import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { pgDatabase } from "@ticketing/outbox-inbox";
import { Pool } from "pg";
import type {
  CatalogClient,
  CatalogEvent,
  CatalogProduct,
} from "../../src/modules/ingest/catalog-client";
import { hideEvent, ingestEvent } from "../../src/modules/ingest/event-lifecycle.handler";
import { AiDb, startAiDb } from "../support/ai-db";

/**
 * Review AI-02 (C1): transaction A (tự nạp sự kiện khi có đơn) chèn item nhưng chưa commit, cùng lúc
 * transaction B xử lý EventCancelled. Sau khi cả hai commit, sự kiện và merch phải bị ẩn.
 * Dữ liệu tổng hợp, chỉ dùng cho test.
 */
describe("ingest: EventCancelled song song với tự nạp sự kiện (PostgreSQL)", () => {
  let db: AiDb;
  let pool: Pool;
  beforeAll(async () => {
    db = await startAiDb();
    pool = new Pool({ connectionString: db.appUrl, max: 4 });
  });
  afterAll(async () => {
    await pool?.end();
    await db?.admin.end();
    await db?.container.stop();
  });

  it("hủy đến lúc ingest đang giữ transaction: event và merch đều HIDDEN, cancelled=true", async () => {
    const eventId = randomUUID();
    const productId = randomUUID();
    let releaseA!: () => void;
    const gateA = new Promise<void>((resolve) => (releaseA = resolve));
    let insertedA!: () => void;
    const reachedA = new Promise<void>((resolve) => (insertedA = resolve));
    const event: CatalogEvent = {
      id: eventId,
      title: "Đêm nhạc C",
      description: "Mô tả",
      start_at: "2027-01-10T12:00:00.000Z",
      end_at: "2027-01-10T15:00:00.000Z",
      venue: { name: "Venue test", address: "Hà Nội" },
      ticket_classes: [],
    };
    const product: CatalogProduct = {
      id: productId,
      name: "Áo tour",
      skus: [{ id: randomUUID(), available: 1 }],
    };
    const instantCatalog: CatalogClient = {
      getEvent: async () => event,
      listProducts: async () => [product],
    };
    const database = pgDatabase(pool);

    // A: chèn item ACTIVE (lần đầu, như đơn tự nạp sự kiện) rồi giữ transaction chưa commit.
    const txA = database.transaction(async (exec) => {
      await ingestEvent(exec, instantCatalog, eventId, 0);
      insertedA();
      await gateA;
    });
    await reachedA;
    // B: EventCancelled trong lúc A chưa commit.
    const txB = database.transaction((exec) => hideEvent(exec, eventId, { cancelled: true }));
    await new Promise((resolve) => setTimeout(resolve, 300)); // để B chạy tới chỗ phải chờ A
    releaseA();
    await Promise.all([txA, txB]);

    const { rows } = await pool.query<{ item_type: string; status: string; cancelled: boolean }>(
      `SELECT item_type, status, (metadata->>'cancelled')::boolean AS cancelled FROM items
       WHERE ref_id = $1 OR metadata->>'event_id' = $1::text ORDER BY item_type`,
      [eventId],
    );
    expect(rows).toEqual([
      { item_type: "EVENT", status: "HIDDEN", cancelled: true },
      { item_type: "MERCH", status: "HIDDEN", cancelled: true },
    ]);

    // Approved/đơn đến sau cũng không làm hiện lại.
    await database.transaction((exec) => ingestEvent(exec, instantCatalog, eventId, 9));
    const active = await pool.query(
      "SELECT 1 FROM items WHERE status = 'ACTIVE' AND (ref_id = $1 OR metadata->>'event_id' = $1::text)",
      [eventId],
    );
    expect(active.rowCount).toBe(0);
  });
});
