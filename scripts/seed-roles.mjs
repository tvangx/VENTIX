// Seed tài khoản + dữ liệu để thử tay từng role (BUYER, ORGANIZER chờ duyệt/đã duyệt, STAFF, ADMIN).
// CHỈ DÙNG CHO DEV/DEMO LOCAL. Từ chối chạy khi NODE_ENV=production hoặc khi URL không phải localhost.
// Idempotent: chạy lại không tạo trùng (ID dẫn xuất từ tên, kiểm tra trước khi phát sự kiện).
//
// Điều kiện: `make up` đã chạy, `make seed` đã tạo ADMIN (ADMIN_EMAIL/ADMIN_PASSWORD trong .env),
// `pnpm build` đã chạy (cần dist của @ticketing/event-contracts). Mật khẩu đọc từ .env, KHÔNG in ra.
//
// Cách làm (ghi rõ để người review biết chỗ nào đi tắt):
//   - Tài khoản, hồ sơ organizer, duyệt, cổng, gán nhân viên, gán vé: qua API thật của identity/ticket.
//   - STAFF không có API cấp role: INSERT user_roles trong identity_db qua psql (script dev, DB của chính identity).
//   - Sự kiện + đơn đã thanh toán: phát EventApproved/OrderConfirmed lên Kafka đúng hợp đồng
//     (như scripts/verify-resale-flow.mjs). Sự kiện này KHÔNG có trong catalog của event-service
//     (chỉ ticket/finance biết); dùng để thử cổng quét vé và quyết toán, không dùng để mua vé.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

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
const env = { ...loadDotEnv(path.join(root, ".env")), ...process.env };

function fail(message) {
  console.error(`seed-roles: ${message}`);
  process.exit(1);
}

if (env.NODE_ENV === "production") fail("từ chối chạy khi NODE_ENV=production.");
const urls = {
  identity: env.SEED_IDENTITY_URL ?? "http://localhost:3001",
  ticket: env.SEED_TICKET_URL ?? "http://localhost:3005",
  finance: env.SEED_FINANCE_URL ?? "http://localhost:3009",
};
for (const [name, value] of Object.entries(urls)) {
  const host = new URL(value).hostname;
  if (!["localhost", "127.0.0.1", "[::1]"].includes(host))
    fail(
      `URL ${name} phải là localhost (nhận ${host}); script này không dành cho môi trường thật.`,
    );
}
const password = env.SEED_ROLES_PASSWORD;
if (!password || password.length < 12)
  fail("đặt SEED_ROLES_PASSWORD (>= 12 ký tự) trong .env cho các tài khoản thử.");
if (!env.ADMIN_EMAIL || !env.ADMIN_PASSWORD)
  fail("thiếu ADMIN_EMAIL/ADMIN_PASSWORD trong .env; chạy `make seed` trước.");

const domain = env.SEED_ROLES_EMAIL_DOMAIN ?? "ventix.local";
const accounts = {
  buyer: `buyer@${domain}`,
  organizer: `organizer@${domain}`,
  pending: `organizer-pending@${domain}`,
  staff: `staff@${domain}`,
};

// Đơn seed không đi qua cổng nào. Không ghi "MOCK": báo cáo đối soát của cổng giả không có các giao dịch này
// nên /admin/money-flow sẽ luôn báo LỆCH. Hợp đồng chỉ cho VNPAY | MOMO | MOCK; chưa có tích hợp MoMo,
// nên trên DB dev "MOMO" là ngăn riêng của tiền seed trong sổ cái.
const SEED_PAYMENT_PROVIDER = "MOMO";

/** UUID v5-kiểu từ tên: ID cố định giữa các lần chạy. */
function detId(name) {
  const h = createHash("sha1").update(`ventix-seed-roles:${name}`).digest();
  h[6] = (h[6] & 0x0f) | 0x50;
  h[8] = (h[8] & 0x3f) | 0x80;
  const hex = h.subarray(0, 16).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

async function call(base, method, route, { token, body, key } = {}) {
  const response = await fetch(`${base}${route}`, {
    method,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(key ? { "idempotency-key": key } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  try {
    json = await response.json();
  } catch {
    /* không có body */
  }
  return { status: response.status, body: json };
}
const expect = (res, codes, what) => {
  if (!codes.includes(res.status))
    fail(`${what}: HTTP ${res.status} ${res.body?.code ?? res.body?.title ?? ""}`.trim());
  return res.body;
};

async function ensureUser(email) {
  const reg = await call(urls.identity, "POST", "/v1/auth/register", {
    body: { email, password },
    key: detId(`register:${email}`),
  });
  expect(reg, [200, 201, 409], `đăng ký ${email}`);
  // Tài khoản seed không đi qua bước nhập mã OTP email (issue #283): đánh dấu đã xác minh bằng SQL dev.
  psqlIdentity(
    `UPDATE users SET email_verified_at = COALESCE(email_verified_at, now()) WHERE email='${email.replaceAll("'", "''")}'`,
  );
  return login(email, password);
}
async function login(email, pass) {
  const res = await call(urls.identity, "POST", "/v1/auth/login", {
    body: { email, password: pass },
  });
  const body = expect(res, [200], `đăng nhập ${email}`);
  const claims = JSON.parse(Buffer.from(body.access_token.split(".")[1], "base64url").toString());
  return { token: body.access_token, id: claims.sub };
}
async function tenantToken(user, organizerId) {
  const res = await call(urls.identity, "POST", `/v1/auth/tenants/${organizerId}/token`, {
    token: user.token,
  });
  return expect(res, [200, 201], "đổi token theo tenant").access_token;
}

async function ensureOrganizerApplication(user, companyName) {
  // Identity (dev) sinh khóa ký mới mỗi lần khởi động và dấu vân tay Idempotency-Key phụ thuộc khóa đó,
  // nên POST lại sau khi identity restart trả 409 IDEMPOTENCY_KEY_REUSED. Dùng hồ sơ đã có trước khi tạo.
  const mine = await call(urls.identity, "GET", "/v1/organizer-applications/me", {
    token: user.token,
  });
  const existing = (mine.status === 200 ? (mine.body?.data ?? []) : []).filter(
    (a) => a.company_name === companyName,
  );
  const reuse = existing.find((a) => a.status === "APPROVED") ?? existing[0];
  if (reuse) return reuse;
  const res = await call(urls.identity, "POST", "/v1/organizer-applications", {
    token: user.token,
    body: { company_name: companyName },
    key: detId(`apply:${user.id}`),
  });
  return expect(res, [200, 201], `hồ sơ ${companyName}`);
}

/** PNG 1x1 hợp lệ (đúng magic bytes) dùng làm giấy phép mẫu; identity bắt buộc có giấy phép trước khi duyệt. */
const LICENSE_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);
async function ensureLicense(user, application) {
  const form = new FormData();
  form.set("doc_type", "BUSINESS_LICENSE");
  form.set("file", new Blob([LICENSE_PNG], { type: "image/png" }), "seed-license.png");
  const response = await fetch(
    `${urls.identity}/v1/organizer-applications/${application.id}/documents`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${user.token}`,
        "idempotency-key": detId(`license:${application.id}`),
      },
      body: form,
    },
  );
  if (![200, 201].includes(response.status)) fail(`tải giấy phép mẫu: HTTP ${response.status}`);
}

function psqlIdentity(sql) {
  const base = (
    env.SEED_COMPOSE_ARGS ??
    "--env-file .env -f infra/compose/docker-compose.yml -f infra/compose/docker-compose.dev-apps.yml"
  )
    .split(/\s+/)
    .filter(Boolean);
  const result = spawnSync(
    "docker",
    [
      "compose",
      ...base,
      "exec",
      "-T",
      "-e",
      `PGPASSWORD=${env.DB_PASSWORD_IDENTITY ?? "identity_dev"}`,
      "postgres",
      "psql",
      "-v",
      "ON_ERROR_STOP=1",
      "-U",
      "identity_user",
      "-d",
      "identity_db",
      "-c",
      sql,
    ],
    { cwd: root, encoding: "utf8" },
  );
  if (result.status !== 0)
    fail(
      "không chạy được psql trong container postgres. Nếu dùng project/override riêng, đặt " +
        "SEED_COMPOSE_ARGS (ví dụ: `-p ventix-demo --env-file .env -f ... -f ...`).",
    );
}

const requireFromBooking = createRequire(path.join(root, "services/booking/package.json"));
async function publishEvents(messages) {
  const { Kafka, logLevel } = requireFromBooking("kafkajs");
  const { newMessage, parseMessage, topicOf } = requireFromBooking("@ticketing/event-contracts");
  const kafka = new Kafka({
    brokers: [env.SEED_KAFKA_BROKERS ?? "localhost:9092"],
    logLevel: logLevel.NOTHING,
  });
  const producer = kafka.producer();
  await producer.connect();
  try {
    for (const m of messages) {
      const message = newMessage(m.type, m.data, {
        tenant_id: m.tenant,
        trace_id: "seed-roles",
        version: m.version,
      });
      parseMessage(message); // fail-fast nếu lệch hợp đồng
      await producer.send({
        topic: topicOf[m.type],
        acks: -1,
        messages: [{ key: m.key, value: JSON.stringify(message) }],
      });
    }
  } finally {
    await producer.disconnect();
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(label, fn, ms = 45000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await fn().catch(() => null);
    if (value) return value;
    if (Date.now() > end) fail(`hết thời gian chờ: ${label} (kiểm tra ticket/finance và Kafka)`);
    await new Promise((r) => setTimeout(r, 400));
  }
}

async function main() {
  console.log("1) Tài khoản");
  const admin = await login(env.ADMIN_EMAIL, env.ADMIN_PASSWORD);
  const buyer = await ensureUser(accounts.buyer);
  const orgUser = await ensureUser(accounts.organizer);
  const pendingUser = await ensureUser(accounts.pending);
  const staff = await ensureUser(accounts.staff);

  console.log("2) Organizer: một đã duyệt, một chờ duyệt");
  const created = await ensureOrganizerApplication(orgUser, "Ventix Demo Organizer");
  // Idempotency-Key trả lại bản ghi cũ (status/version lúc tạo), nên đọc trạng thái hiện tại trước khi duyệt.
  const application = expect(
    await call(urls.identity, "GET", `/v1/organizer-applications/${created.id}`, {
      token: orgUser.token,
    }),
    [200],
    "đọc hồ sơ organizer",
  );
  if (application.status === "PENDING") {
    if (!application.documents?.some((d) => d.doc_type === "BUSINESS_LICENSE"))
      await ensureLicense(orgUser, application); // duyệt cần giấy phép (LICENSE_REQUIRED)
    expect(
      await call(urls.identity, "PATCH", `/v1/admin/organizer-applications/${application.id}`, {
        token: admin.token,
        body: { decision: "APPROVED", version: application.version },
      }),
      [200],
      "duyệt organizer",
    );
  }
  await ensureOrganizerApplication(pendingUser, "Ventix Pending Organizer");
  const organizerId = application.id;

  console.log("3) STAFF thuộc organizer đã duyệt (INSERT user_roles, script dev)");
  psqlIdentity(
    `INSERT INTO user_roles (user_id, role_id, organizer_id) SELECT u.id, r.id, '${organizerId}'::uuid FROM users u, roles r WHERE u.email='${accounts.staff}' AND r.code='STAFF' ON CONFLICT DO NOTHING`,
  );

  console.log("4) Sự kiện đang diễn ra + đơn đã thanh toán của buyer (Kafka, đúng hợp đồng)");
  const now = Date.now();
  const hour = 3600_000;
  const classId = detId("class:live");
  const liveEvent = detId("event:live");
  const endedEvent = detId("event:ended");
  const endedClass = detId("class:ended");
  const phases = (from, to) => [
    {
      starts_at: new Date(from).toISOString(),
      ends_at: new Date(to).toISOString(),
      queue_enabled: false,
      admit_rate: 10,
      per_user_limit: 4,
      require_kyc: false,
    },
  ];
  const orderOf = (name, eventId, cls, qty, price) => ({
    type: "OrderConfirmed",
    key: detId(name),
    tenant: organizerId,
    data: {
      order_id: detId(name),
      user_id: buyer.id,
      event_id: eventId,
      payment_id: detId(`${name}:payment`),
      items: Array.from({ length: qty }, (_, i) => ({
        order_item_id: detId(`${name}:item:${i}`),
        item_type: "TICKET_GA",
        ref_id: cls,
        quantity: 1,
        unit_price_vnd: price,
      })),
      ticket_amount_vnd: price * qty,
      merch_amount_vnd: 0,
      total_amount_vnd: price * qty,
      confirmed_at: new Date(now - 2 * hour).toISOString(),
    },
  });
  const paymentOf = (name, amount) => ({
    type: "PaymentSucceeded",
    key: detId(`${name}:payment`),
    tenant: organizerId,
    data: {
      payment_id: detId(`${name}:payment`),
      purpose: "ORDER",
      order_id: detId(name),
      amount_vnd: amount,
      provider: SEED_PAYMENT_PROVIDER,
      provider_txn_id: `SEED-${detId(`${name}:txn`).slice(0, 8)}`,
      paid_at: new Date(now - 2 * hour).toISOString(),
    },
  });
  const ticketsOf = async (eventId) => {
    const res = await call(urls.ticket, "GET", "/v1/tickets?limit=100", { token: buyer.token });
    expect(res, [200], "danh sách vé của buyer");
    return res.body.items.filter((t) => t.event_id === eventId);
  };
  const have = (await ticketsOf(liveEvent)).length + (await ticketsOf(endedEvent)).length;
  if (have < 5) {
    await publishEvents([
      {
        type: "EventApproved",
        version: 2, // booking/payment chỉ nhận snapshot v2 (T-203)
        key: liveEvent,
        tenant: organizerId,
        data: {
          event_id: liveEvent,
          organizer_id: organizerId,
          title: "[SEED] Sự kiện đang diễn ra (thử cổng quét vé)",
          start_at: new Date(now - hour).toISOString(),
          end_at: new Date(now + 6 * hour).toISOString(),
          event_version: 1,
          seat_map_version: 0,
          ticket_classes: [
            { id: classId, name: "GA", price_vnd: 100000, capacity: 100, kind: "GA" },
          ],
          sale_phases: phases(now - 24 * hour, now + 6 * hour),
        },
      },
      {
        type: "EventApproved",
        version: 2,
        key: endedEvent,
        tenant: organizerId,
        data: {
          event_id: endedEvent,
          organizer_id: organizerId,
          title: "[SEED] Sự kiện đã kết thúc (thử quyết toán)",
          start_at: new Date(now - 48 * hour).toISOString(),
          end_at: new Date(now - 24 * hour).toISOString(),
          event_version: 1,
          seat_map_version: 0,
          ticket_classes: [
            { id: endedClass, name: "GA", price_vnd: 200000, capacity: 100, kind: "GA" },
          ],
          sale_phases: phases(now - 72 * hour, now - 48 * hour),
        },
      },
    ]);
    // Finance cần snapshot sự kiện (EventApproved) và nhà cung cấp thanh toán (PaymentSucceeded) TRƯỚC OrderConfirmed;
    // phát liền nhau thì finance retry hết lượt rồi vào DLQ. Booking-payment-saga sẽ đưa PaymentSucceeded của đơn
    // seed vào DLQ ("Payment order not visible yet") vì đơn không tồn tại trong booking_db: bỏ qua mục đó ở /admin/dlq.
    await sleep(3000);
    await publishEvents([
      paymentOf("order:live", 3 * 100000),
      paymentOf("order:ended", 2 * 200000),
    ]);
    await sleep(3000);
    await publishEvents([
      orderOf("order:live", liveEvent, classId, 3, 100000),
      orderOf("order:ended", endedEvent, endedClass, 2, 200000),
    ]);
  }
  const liveTickets = await waitFor("vé của sự kiện đang diễn ra được phát", async () => {
    const t = await ticketsOf(liveEvent);
    return t.length >= 3 ? t : null;
  });
  await waitFor("vé của sự kiện đã kết thúc được phát", async () => {
    const t = await ticketsOf(endedEvent);
    return t.length >= 2 ? t : null;
  });

  console.log("5) Cổng, gán staff, gán vé (ticket-service)");
  const orgTenant = await tenantToken(orgUser, organizerId);
  const gate = expect(
    await call(urls.ticket, "POST", "/v1/gates", {
      token: orgTenant,
      key: detId("gate:main"),
      body: { event_id: liveEvent, name: "Cổng chính" },
    }),
    [200, 201],
    "tạo cổng",
  );
  expect(
    await call(urls.ticket, "POST", `/v1/gates/${gate.id}/staff`, {
      token: orgTenant,
      key: detId("gate:staff"),
      body: { staff_user_id: staff.id },
    }),
    [200, 201],
    "gán staff vào cổng",
  );
  // Chạy lại: vé đã gán thì ticket-service trả 409, coi là đã xong.
  expect(
    await call(urls.ticket, "POST", `/v1/gates/${gate.id}/tickets`, {
      token: orgTenant,
      key: detId("gate:tickets"),
      body: { ticket_ids: liveTickets.map((t) => t.id) },
    }),
    [200, 201, 409],
    "gán vé vào cổng",
  );

  console.log("\nXong. Tài khoản thử (mật khẩu = SEED_ROLES_PASSWORD trong .env):");
  console.log(
    `  BUYER              ${accounts.buyer}  (3 vé sự kiện đang diễn ra + 2 vé sự kiện đã kết thúc)`,
  );
  console.log(`  ORGANIZER đã duyệt ${accounts.organizer}  (organizer_id ${organizerId})`);
  console.log(`  ORGANIZER chờ duyệt ${accounts.pending}`);
  console.log(
    `  STAFF              ${accounts.staff}  (cổng "Cổng chính" của sự kiện đang diễn ra)`,
  );
  console.log(`  ADMIN              ${env.ADMIN_EMAIL}  (mật khẩu = ADMIN_PASSWORD)`);
  console.log(`  Sự kiện đang diễn ra ${liveEvent}; đã kết thúc ${endedEvent}`);
  console.log("Xem docs/manual-test-by-role.md để biết thứ tự thao tác.");
}

main().catch((error) => {
  console.error(`seed-roles: lỗi không mong đợi (${error?.code ?? error?.name ?? "unknown"}).`);
  process.exit(1);
});
