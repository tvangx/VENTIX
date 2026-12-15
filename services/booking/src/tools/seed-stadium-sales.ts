import type { Pool, PoolClient } from "pg";
import type { RehydrateRedis } from "../rehydrate/seat-rehydrate.service";

// Dev: bán sẵn khoảng 2/3 ghế của sự kiện sân bóng seed (Event `seed-events.ts`, ADR-0039) để sơ đồ 3D
// có ghế trống lẫn ghế đã có người. Ghi như đơn đã thanh toán trong booking_db: orders CONFIRMED,
// order_items, seat_allocations SOLD, ticket_class_stock.sold. Không phát sự kiện Kafka nên không sinh
// vé, thanh toán hay doanh thu: chỉ là ghế đã có người. `loadSoldSeats` đưa ghế SOLD vào Redis bằng
// đúng Lua rehydrate của booking (cũng chạy khi booking khởi động).

/** Sự kiện "Trận cầu VENTIX" do seed của Event tạo. */
export const STADIUM_EVENT_ID = "a2050000-0000-4000-8000-000000000104";
/** Người mua giả của các đơn seed (không có tài khoản trong identity). */
export const STADIUM_BUYER_ID = "a2050000-0000-4000-8000-000000000301";
const KEY_PREFIX = "seed-stadium:";
/** Phần ghế đã bán của mỗi hạng (tử/mẫu, tính bằng số nguyên): còn trống khoảng 1/3. */
const SOLD = { numerator: 2, denominator: 3 };
const SEATS_PER_ORDER = 4;

export type StadiumSalesResult =
  | { status: "seeded"; seats: number; orders: number }
  | { status: "skipped"; reason: "already-seeded" | "not-ready" };

/** Booking đã có snapshot, giá từng ghế và tồn kho của sự kiện chưa (Event phát qua Kafka). */
async function ready(client: Pool | PoolClient, eventId: string): Promise<number | null> {
  const { rows } = await client.query<{ version: number }>(
    `SELECT s.seat_map_version AS version FROM event_snapshots s
     WHERE s.event_id = $1 AND s.seat_map_version > 0 AND s.pricing_ready
       AND NOT EXISTS (
         SELECT 1 FROM jsonb_array_elements(s.ticket_classes) c
         WHERE NOT EXISTS (SELECT 1 FROM ticket_class_stock k WHERE k.class_id = (c->>'id')::uuid))`,
    [eventId],
  );
  return rows[0]?.version ?? null;
}

export async function waitUntilReady(
  pool: Pool,
  eventId: string,
  { timeoutMs, intervalMs }: { timeoutMs: number; intervalMs: number },
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if ((await ready(pool, eventId)) !== null) return true;
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

/**
 * Chọn ghế theo md5 của mã ghế nên cùng dữ liệu luôn ra cùng kết quả mà vẫn rải đều như ngẫu nhiên.
 * Bỏ qua ghế đang có người giữ hoặc đã bán thật. Chạy lại (kể cả đồng thời) không bán thêm.
 */
export async function seedStadiumSales(
  pool: Pool,
  eventId = STADIUM_EVENT_ID,
): Promise<StadiumSalesResult> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [KEY_PREFIX + eventId]);
    const seeded = await client.query(
      "SELECT 1 FROM orders WHERE event_id = $1 AND idempotency_key LIKE $2 LIMIT 1",
      [eventId, `${KEY_PREFIX}%`],
    );
    if (seeded.rowCount) {
      await client.query("ROLLBACK");
      return { status: "skipped", reason: "already-seeded" };
    }
    const version = await ready(client, eventId);
    if (version === null) {
      await client.query("ROLLBACK");
      return { status: "skipped", reason: "not-ready" };
    }

    await client.query(
      `CREATE TEMP TABLE seed_sold ON COMMIT DROP AS
       WITH free AS (
         SELECT p.seat_id, p.ticket_class_id,
           row_number() OVER (PARTITION BY p.ticket_class_id ORDER BY md5($1::text || p.seat_id::text)) AS rn,
           count(*) OVER (PARTITION BY p.ticket_class_id) AS n
         FROM seat_pricing p
         WHERE p.event_id = $1::uuid AND p.seat_map_version = $2
           AND NOT EXISTS (
             SELECT 1 FROM seat_allocations a
             WHERE a.event_id = $1::uuid AND a.seat_id = p.seat_id AND a.state IN ('HELD', 'SOLD'))
       ), sold AS (
         SELECT seat_id, ticket_class_id,
           row_number() OVER (ORDER BY md5('order' || seat_id::text)) - 1 AS k
         FROM free WHERE rn * $4 <= n * $3
       )
       SELECT s.seat_id, s.ticket_class_id, c.price_vnd, s.k / $5 AS grp
       FROM sold s
       JOIN event_snapshots e ON e.event_id = $1::uuid
       JOIN jsonb_to_recordset(e.ticket_classes) AS c(id uuid, price_vnd bigint)
         ON c.id = s.ticket_class_id`,
      [eventId, version, SOLD.numerator, SOLD.denominator, SEATS_PER_ORDER],
    );
    const orders = await client.query(
      `INSERT INTO orders (id, user_id, event_id, status, ticket_amount_vnd, merch_amount_vnd,
         total_amount_vnd, idempotency_key, expires_at, version, created_at, updated_at)
       SELECT md5($2 || $1::text || ':order:' || grp)::uuid, $3::uuid, $1::uuid, 'CONFIRMED', sum(price_vnd), 0,
         sum(price_vnd), $2 || $1::text || ':' || grp, now() - interval '1 day', 2,
         now() - interval '1 day', now() - interval '1 day'
       FROM seed_sold GROUP BY grp`,
      [eventId, KEY_PREFIX, STADIUM_BUYER_ID],
    );
    await client.query(
      `INSERT INTO order_items (id, order_id, item_type, ref_id, quantity, unit_price_vnd, created_at)
       SELECT md5($2 || $1::text || ':item:' || seat_id)::uuid, md5($2 || $1::text || ':order:' || grp)::uuid,
         'TICKET_SEAT', seat_id, 1, price_vnd, now() - interval '1 day'
       FROM seed_sold`,
      [eventId, KEY_PREFIX],
    );
    const seats = await client.query(
      `INSERT INTO seat_allocations (id, order_id, event_id, seat_id, state, version, created_at, updated_at)
       SELECT md5($2 || $1::text || ':alloc:' || seat_id)::uuid, md5($2 || $1::text || ':order:' || grp)::uuid,
         $1::uuid, seat_id, 'SOLD', 1, now() - interval '1 day', now() - interval '1 day'
       FROM seed_sold`,
      [eventId, KEY_PREFIX],
    );
    const stock = await client.query(
      `UPDATE ticket_class_stock k
       SET sold = k.sold + s.n, version = k.version + 1, updated_at = now()
       FROM (SELECT ticket_class_id, count(*)::int AS n FROM seed_sold GROUP BY ticket_class_id) s
       WHERE k.class_id = s.ticket_class_id AND k.sold + s.n <= k.total`,
    );
    const classes = await client.query(
      "SELECT count(DISTINCT ticket_class_id)::int AS n FROM seed_sold",
    );
    if (stock.rowCount !== (classes.rows[0] as { n: number }).n) {
      throw new Error("ticket_class_stock is missing or would exceed total");
    }
    await client.query("COMMIT");
    return { status: "seeded", seats: seats.rowCount ?? 0, orders: orders.rowCount ?? 0 };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

/** Nạp ghế SOLD của sự kiện vào Redis; ghế đã có trong Redis giữ nguyên. Trả về số ghế mới nạp. */
export async function loadSoldSeats(
  pool: Pool,
  redis: RehydrateRedis,
  eventId = STADIUM_EVENT_ID,
): Promise<number> {
  const slot = `{evt:${eventId}}`;
  let cursor = "00000000-0000-0000-0000-000000000000";
  let restored = 0;
  for (;;) {
    const { rows } = await pool.query<{ id: string; seat_id: string; user_id: string }>(
      `SELECT a.id, a.seat_id, o.user_id FROM seat_allocations a
       JOIN orders o ON o.id = a.order_id AND o.event_id = a.event_id
       WHERE a.event_id = $1 AND a.state = 'SOLD' AND a.id > $2::uuid
       ORDER BY a.id LIMIT 1000`,
      [eventId, cursor],
    );
    if (!rows.length) return restored;
    const results = await Promise.all(
      rows.map((row) =>
        redis.rehydrateSeat(
          4,
          `seat:${slot}:${row.seat_id}`,
          `sold:${slot}`,
          `hold:${slot}:${row.user_id}`,
          `hexp:${slot}`,
          "SOLD",
          row.seat_id,
          `H:${row.user_id}`,
          "0",
        ),
      ),
    );
    restored += results.reduce((sum, n) => sum + n, 0);
    cursor = rows[rows.length - 1]?.id ?? cursor;
  }
}
