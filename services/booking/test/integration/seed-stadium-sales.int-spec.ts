import { randomUUID } from "node:crypto";
import { registerRehydrateCommand } from "../../src/rehydrate/seat-rehydrate.service";
import {
  loadSoldSeats,
  seedStadiumSales,
  STADIUM_BUYER_ID,
  waitUntilReady,
} from "../../src/tools/seed-stadium-sales";
import { BookingDb, startBookingDb } from "../support/booking-db";
import { BookingRedis, startBookingRedis } from "../support/booking-redis";

describe("seed stadium sales (PostgreSQL + Redis)", () => {
  let db: BookingDb;
  let cache: BookingRedis;
  const eventId = randomUUID();
  const classes = [
    { id: randomUUID(), seats: 30, price: 500_000 },
    { id: randomUUID(), seats: 12, price: 300_000 },
  ];
  const seats = classes.flatMap((c) =>
    Array.from({ length: c.seats }, () => ({ id: randomUUID(), classId: c.id })),
  );
  /** Ghế đã có người mua thật trước khi seed: không được bán lại. */
  const taken = seats[0]?.id as string;

  beforeAll(async () => {
    db = await startBookingDb();
    cache = await startBookingRedis();
  });
  afterAll(async () => {
    await cache?.close();
    await db?.close();
  });

  const snapshot = () =>
    db.pool.query(
      `INSERT INTO event_snapshots (event_id, organizer_id, status, event_version, seat_map_version,
         pricing_ready, ticket_classes, sale_window)
       VALUES ($1, $2, 'PUBLISHED', 1, 1, true, $3, '{}')`,
      [
        eventId,
        randomUUID(),
        JSON.stringify(
          classes.map((c) => ({ id: c.id, kind: "SEATED", capacity: c.seats, price_vnd: c.price })),
        ),
      ],
    );

  it("skips until booking has the seat map, then sells about 2/3 of each class once", async () => {
    await expect(seedStadiumSales(db.pool, eventId)).resolves.toEqual({
      status: "skipped",
      reason: "not-ready",
    });
    await expect(waitUntilReady(db.pool, eventId, { timeoutMs: 50, intervalMs: 10 })).resolves.toBe(
      false,
    );

    await snapshot();
    for (const c of classes) {
      await db.pool.query(
        "INSERT INTO ticket_class_stock (class_id, total, sold) VALUES ($1, $2, 1)",
        [c.id, c.seats],
      );
    }
    for (const seat of seats) {
      await db.pool.query(
        "INSERT INTO seat_pricing (event_id, seat_id, seat_map_version, ticket_class_id) VALUES ($1, $2, 1, $3)",
        [eventId, seat.id, seat.classId],
      );
    }
    const realOrder = randomUUID();
    await db.pool.query(
      `INSERT INTO orders (id, user_id, event_id, status, ticket_amount_vnd, merch_amount_vnd,
         total_amount_vnd, idempotency_key, expires_at)
       VALUES ($1, $2, $3, 'CONFIRMED', 500000, 0, 500000, $4, now())`,
      [realOrder, randomUUID(), eventId, randomUUID()],
    );
    await db.pool.query(
      "INSERT INTO seat_allocations (id, order_id, event_id, seat_id, state) VALUES ($1, $2, $3, $4, 'SOLD')",
      [randomUUID(), realOrder, eventId, taken],
    );
    await expect(waitUntilReady(db.pool, eventId, { timeoutMs: 50, intervalMs: 10 })).resolves.toBe(
      true,
    );

    // Chạy đồng thời: khóa advisory để chỉ một lần bán.
    const results = await Promise.all([
      seedStadiumSales(db.pool, eventId),
      seedStadiumSales(db.pool, eventId),
    ]);
    // Hạng 1 còn 29 ghế chưa ai giữ → bán 19; hạng 2: 12 → 8.
    expect(results).toContainEqual({ status: "seeded", seats: 27, orders: 7 });
    expect(results).toContainEqual({ status: "skipped", reason: "already-seeded" });

    const sold = await db.pool.query<{ seat_id: string; user_id: string; price: string }>(
      `SELECT a.seat_id, o.user_id, i.unit_price_vnd::text AS price FROM seat_allocations a
       JOIN orders o ON o.id = a.order_id
       JOIN order_items i ON i.order_id = o.id AND i.ref_id = a.seat_id
       WHERE a.event_id = $1 AND a.state = 'SOLD' AND o.user_id = $2`,
      [eventId, STADIUM_BUYER_ID],
    );
    expect(sold.rowCount).toBe(27);
    expect(sold.rows.map((row) => row.seat_id)).not.toContain(taken);
    const totals = await db.pool.query<{ total: string; items: string }>(
      `SELECT sum(o.total_amount_vnd)::text AS total,
         (SELECT sum(unit_price_vnd)::text FROM order_items i JOIN orders x ON x.id = i.order_id
          WHERE x.user_id = $2) AS items
       FROM orders o WHERE o.event_id = $1 AND o.user_id = $2`,
      [eventId, STADIUM_BUYER_ID],
    );
    expect(totals.rows[0]?.total).toBe(String(19 * 500_000 + 8 * 300_000));
    expect(totals.rows[0]?.items).toBe(totals.rows[0]?.total);
    const stock = await db.pool.query<{ class_id: string; sold: number }>(
      "SELECT class_id, sold FROM ticket_class_stock",
    );
    expect(new Map(stock.rows.map((row) => [row.class_id, row.sold]))).toEqual(
      new Map([
        [classes[0]?.id, 1 + 19],
        [classes[1]?.id, 1 + 8],
      ]),
    );

    await expect(seedStadiumSales(db.pool, eventId)).resolves.toEqual({
      status: "skipped",
      reason: "already-seeded",
    });
    expect((await db.pool.query("SELECT 1 FROM seat_allocations")).rowCount).toBe(28);
  });

  it("loads every sold seat into Redis once, including real sales", async () => {
    const redis = registerRehydrateCommand(cache.redis.duplicate());
    try {
      await expect(loadSoldSeats(db.pool, redis, eventId)).resolves.toBe(28);
      await expect(loadSoldSeats(db.pool, redis, eventId)).resolves.toBe(0);
      const members = await cache.redis.smembers(`sold:{evt:${eventId}}`);
      expect(members).toHaveLength(28);
      expect(members).toContain(taken);
      await expect(cache.redis.get(`seat:{evt:${eventId}}:${taken}`)).resolves.toBe("S");
    } finally {
      redis.disconnect();
    }
  });
});
