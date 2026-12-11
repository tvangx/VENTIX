// Seed sự kiện tổng hợp "nghệ sĩ × venue" qua API organizer/admin của event-service (qua Kong).
// KHÔNG ghi thẳng vào event_db (AGENTS luật 4). ai-service nhận EventApproved rồi ingest như sự kiện thật.
//
// Dùng (cần stack chạy, `make up`):
//   ORGANIZER_TOKEN=<JWT ORGANIZER> ADMIN_TOKEN=<JWT ADMIN> \
//     node services/ai/scripts/seed-catalog.mjs --count 40 > services/ai/data/seeded-events.jsonl
// Biến tùy chọn: API_BASE_URL (mặc định http://localhost:8000).
// Token chỉ đọc từ biến môi trường, không bao giờ được in ra. Organizer phải có sẵn venue
// (tạo qua UI organizer hoặc `pnpm --filter @ticketing/event` import venue thật).
//
// Mọi sự kiện có dòng "[Dữ liệu tổng hợp]" trong mô tả (khớp SYNTHETIC_MARKER ở
// src/modules/ingest/item-content.ts) để ingest đặt items.synthetic=true. Seed cố định → cùng cặp nghệ sĩ × venue.
/* global process, fetch */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const SYNTHETIC_MARKER = "[Dữ liệu tổng hợp]";
const SEED = 20261211;
const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const count = Number(args[args.indexOf("--count") + 1] ?? 40) || 40;
const base = (process.env.API_BASE_URL ?? "http://localhost:8000").replace(/\/$/, "");
const organizerToken = process.env.ORGANIZER_TOKEN;
const adminToken = process.env.ADMIN_TOKEN;
if (!organizerToken || !adminToken) {
  process.stderr.write("Set ORGANIZER_TOKEN and ADMIN_TOKEN (JWT) before running.\n");
  process.exit(1);
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const random = mulberry32(SEED);
const pick = (list) => list[Math.floor(random() * list.length)];

async function api(method, path, token, body) {
  const res = await fetch(`${base}/api/event/v1${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      // event-service bắt buộc Idempotency-Key (UUID) cho lệnh ghi; thiếu → 400 INVALID_IDEMPOTENCY_KEY.
      // Script không tự gửi lại request, nên mỗi lệnh một key mới.
      ...(method === "GET" ? {} : { "idempotency-key": randomUUID() }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}
const organizer = (method, path, body) => api(method, path, organizerToken, body);
const admin = (method, path, body) => api(method, path, adminToken, body);
const version = async (id) => (await organizer("GET", `/organizer/events/${id}`)).version;

const { artists } = JSON.parse(readFileSync(resolve(here, "../data/artists.json"), "utf8"));
const venues = (await organizer("GET", "/organizer/venues?limit=100")).items;
if (!venues.length) {
  process.stderr.write("Organizer has no venues; create or import venues first.\n");
  process.exit(1);
}

const DAY = 86_400_000;
for (let i = 0; i < count; i++) {
  const artist = pick(artists);
  const venue = pick(venues);
  const genres = artist.genres.map((genre) => genre.label).join(", ");
  // Ngày diễn trong 14–120 ngày tới, 19:30 giờ Việt Nam (12:30 UTC).
  const day = new Date(Date.now() + (14 + Math.floor(random() * 106)) * DAY);
  day.setUTCHours(12, 30, 0, 0);
  const startAt = day.toISOString();
  const endAt = new Date(day.getTime() + 3 * 3_600_000).toISOString();
  const event = await organizer("POST", "/organizer/events", {
    venue_id: venue.id,
    title: `${artist.name} – Live tại ${venue.name}`.slice(0, 255),
    description: [
      SYNTHETIC_MARKER,
      `Đêm nhạc của ${artist.name}. Thể loại: ${genres}.`,
      `Sự kiện mô phỏng để demo và đánh giá gợi ý; nghệ sĩ và thể loại lấy từ Wikidata (${artist.qid}, CC0).`,
    ].join("\n"),
    start_at: startAt,
    end_at: endAt,
  });
  const basePrice = 200_000 + Math.floor(random() * 10) * 100_000;
  for (const [name, price, capacity] of [
    ["Phổ thông", basePrice, 300],
    ["VIP", basePrice * 3, 50],
  ]) {
    await organizer("POST", `/organizer/events/${event.id}/ticket-classes`, {
      name,
      price_vnd: price,
      capacity,
      kind: "GA",
    });
  }
  await organizer("POST", `/organizer/events/${event.id}/sale-phases`, {
    starts_at: new Date(Date.now() + 5 * 60_000).toISOString(),
    ends_at: new Date(day.getTime() - 3_600_000).toISOString(),
    queue_enabled: false,
    admit_rate: 50,
    per_user_limit: 4,
    require_kyc: false,
  });
  await organizer("POST", `/organizer/events/${event.id}/submit`, {
    version: await version(event.id),
  });
  await admin("POST", `/admin/events/${event.id}/decision`, {
    version: await version(event.id),
    decision: "APPROVED",
  });
  await organizer("POST", `/organizer/events/${event.id}/publish`, {
    version: await version(event.id),
  });
  process.stdout.write(
    JSON.stringify({
      event_id: event.id,
      artist_qid: artist.qid,
      venue_id: venue.id,
      synthetic: true,
      seed: SEED,
    }) + "\n",
  );
}
process.stderr.write(`seeded ${count} synthetic events\n`);
