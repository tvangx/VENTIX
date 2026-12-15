// Tiện ích dùng chung cho seed-demo: env, kết nối DB, PRNG cố định, ID xác định, HTTP, Outbox.
// CHỈ DÙNG CHO DEV/DEMO LOCAL (xem scripts/seed-demo/README.md).
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

function loadDotEnv(file) {
  const out = {};
  if (!fs.existsSync(file)) return out;
  for (const raw of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq < 1) continue;
    let value = line.slice(eq + 1).trim();
    if (/^(['"]).*\1$/.test(value)) value = value.slice(1, -1);
    out[line.slice(0, eq).trim()] = value;
  }
  return out;
}

export const env = { ...loadDotEnv(path.join(root, ".env")), ...process.env };

export function fail(message) {
  console.error(`\nseed-demo: ${message}`);
  process.exit(1);
}

let stepNo = 0;
export function step(title) {
  stepNo++;
  console.log(`\n[${String(stepNo).padStart(2, "0")}] ${title}`);
}
export const info = (text) => console.log(`     ${text}`);
export const warn = (text) => console.warn(`     ! ${text}`);

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Chờ tới khi `fn` trả giá trị truthy; hết giờ thì dừng cả script với nhãn dễ hiểu. */
export async function waitFor(label, fn, { timeoutMs = 180_000, everyMs = 1500 } = {}) {
  const end = Date.now() + timeoutMs;
  let last;
  for (;;) {
    try {
      last = await fn();
      if (last) return last;
    } catch (error) {
      last = error;
    }
    if (Date.now() > end) {
      const detail = last instanceof Error ? ` (${last.message})` : "";
      fail(`hết thời gian chờ: ${label}${detail}`);
    }
    await sleep(everyMs);
  }
}

/** Nạp module từ node_modules của một workspace (script không có package.json riêng). */
export const requireFrom = (workspace) => createRequire(path.join(root, workspace, "package.json"));

const fromFinance = requireFrom("services/finance");
const fromBooking = requireFrom("services/booking");
export const { Pool } = fromFinance("pg");
export const contracts = fromBooking("@ticketing/event-contracts");

// ---------- ID xác định & ngẫu nhiên có seed ----------

/** UUID dạng v5 từ tên: chạy lại cho ra cùng ID. */
export function detId(name) {
  const h = createHash("sha1").update(`ventix-seed-demo:${name}`).digest();
  h[6] = (h[6] & 0x0f) | 0x50;
  h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString("hex");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

export function createRandom(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min, max) => min + Math.floor(next() * (max - min + 1));
  const pick = (list) => list[Math.floor(next() * list.length)];
  const chance = (p) => next() < p;
  const weighted = (pairs) => {
    const total = pairs.reduce((sum, [, w]) => sum + w, 0);
    let r = next() * total;
    for (const [value, w] of pairs) {
      r -= w;
      if (r <= 0) return value;
    }
    return pairs[pairs.length - 1][0];
  };
  const shuffle = (list) => {
    const out = [...list];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(next() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  };
  const digits = (n) => Array.from({ length: n }, () => int(0, 9)).join("");
  return { next, int, pick, chance, weighted, shuffle, digits };
}

// ---------- Thời gian (giờ Việt Nam = UTC+7) ----------

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
const VN = 7 * HOUR;

/** Nửa đêm (giờ VN) của ngày hôm nay, dạng epoch ms. */
export function vnMidnight(now = Date.now()) {
  return Math.floor((now + VN) / DAY) * DAY - VN;
}
/** Thời điểm `hour:minute` giờ VN của ngày cách hôm nay `offsetDays` ngày. */
export function vnAt(offsetDays, hour, minute = 0, now = Date.now()) {
  return new Date(vnMidnight(now) + offsetDays * DAY + hour * HOUR + minute * MINUTE);
}
export const iso = (date) => new Date(date).toISOString();

// ---------- Postgres ----------

const pgUser = env.POSTGRES_ADMIN_USER ?? "postgres";
const pgPassword = env.POSTGRES_ADMIN_PASSWORD ?? "postgres_admin_dev";
const pgHost = env.SEED_PG_HOST ?? "127.0.0.1";
const pools = new Map();

/** Pool superuser tới DB của một service (ai_db nằm trên postgres-ai, cổng 5433). */
export function db(name) {
  if (!pools.has(name)) {
    const port =
      name === "ai" ? Number(env.SEED_PG_AI_PORT ?? 5433) : Number(env.SEED_PG_PORT ?? 5432);
    const pool = new Pool({
      host: pgHost,
      port,
      user: pgUser,
      password: pgPassword,
      database: `${name}_db`,
      max: 4,
    });
    pool.on("error", () => undefined);
    pools.set(name, pool);
  }
  return pools.get(name);
}

export async function closeDbs() {
  await Promise.all([...pools.values()].map((pool) => pool.end()));
}

/** Chạy `fn(client)` trong một transaction. */
export async function tx(name, fn) {
  const client = await db(name).connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export const q = async (name, sql, params = []) => (await db(name).query(sql, params)).rows;

/** INSERT nhiều dòng theo lô; `rows` là mảng object cùng khóa. Trả số dòng đã ghi. */
export async function insertMany(client, table, rows, { chunk = 500, suffix = "" } = {}) {
  if (!rows.length) return 0;
  const columns = Object.keys(rows[0]);
  let written = 0;
  for (let i = 0; i < rows.length; i += chunk) {
    const part = rows.slice(i, i + chunk);
    const params = [];
    const values = part.map((row) => {
      const slots = columns.map((column) => {
        const value = row[column];
        params.push(
          value !== null &&
            typeof value === "object" &&
            !(value instanceof Date) &&
            !Buffer.isBuffer(value)
            ? JSON.stringify(value)
            : value,
        );
        return `$${params.length}`;
      });
      return `(${slots.join(",")})`;
    });
    const result = await client.query(
      `INSERT INTO ${table} (${columns.map((c) => `"${c}"`).join(",")}) VALUES ${values.join(",")} ${suffix}`,
      params,
    );
    written += result.rowCount ?? 0;
  }
  return written;
}

// ---------- Kafka envelope qua Outbox ----------

/**
 * Tạo message đúng hợp đồng (validate bằng parseMessage) với `occurred_at` lịch sử.
 * Relay Outbox của chính service sở hữu sẽ phát message này lên Kafka.
 */
export function message(type, data, { at = new Date(), tenant, version = 1, trace } = {}) {
  const msg = contracts.newMessage(type, data, {
    version,
    tenant_id: tenant,
    trace_id: trace ?? `seed-demo:${type}`,
  });
  msg.occurred_at = iso(at);
  return contracts.parseMessage(msg);
}

export async function outbox(client, msg, key) {
  await client.query(
    `INSERT INTO outbox_events (id, topic, message_key, event_type, payload) VALUES ($1::uuid,$2,$3,$4,$5::jsonb)`,
    [msg.message_id, contracts.topicOf[msg.type], key, msg.type, JSON.stringify(msg)],
  );
}

/** Đợi relay của service phát hết outbox (published_at được đặt). */
export async function drainOutbox(name, label = name) {
  await waitFor(`outbox ${label} được relay phát hết`, async () => {
    const [row] = await q(
      name,
      "SELECT count(*)::int AS n FROM outbox_events WHERE published_at IS NULL",
    );
    return row.n === 0;
  });
}

// ---------- HTTP tới service ----------

export const urls = {
  identity: env.SEED_IDENTITY_URL ?? "http://localhost:3001",
  event: env.SEED_EVENT_URL ?? "http://localhost:3002",
  ticket: env.SEED_TICKET_URL ?? "http://localhost:3005",
  resale: env.SEED_RESALE_URL ?? "http://localhost:3006",
  finance: env.SEED_FINANCE_URL ?? "http://localhost:3009",
};

export async function http(service, method, route, { token, body, key, form } = {}) {
  const headers = {
    ...(token ? { authorization: `Bearer ${token}` } : {}),
    ...(key ? { "idempotency-key": key } : {}),
  };
  if (body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(`${urls[service]}${route}`, {
    method,
    headers,
    body: form ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
  let json = null;
  const text = await response.text();
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text.slice(0, 200) };
  }
  return { status: response.status, body: json };
}

export function expectStatus(res, codes, what) {
  if (!codes.includes(res.status)) {
    const detail = res.body?.code ?? res.body?.title ?? res.body?.message ?? "";
    throw new Error(
      `${what}: HTTP ${res.status} ${typeof detail === "string" ? detail : JSON.stringify(detail)}`,
    );
  }
  return res.body;
}

export async function login(email, password) {
  const res = await http("identity", "POST", "/v1/auth/login", { body: { email, password } });
  const body = expectStatus(res, [200], `đăng nhập ${email}`);
  const claims = JSON.parse(Buffer.from(body.access_token.split(".")[1], "base64url").toString());
  return { token: body.access_token, id: claims.sub, email };
}

export async function tenantToken(user, organizerId) {
  const res = await http("identity", "POST", `/v1/auth/tenants/${organizerId}/token`, {
    token: user.token,
  });
  return expectStatus(res, [200, 201], `token tenant ${organizerId}`).access_token;
}
