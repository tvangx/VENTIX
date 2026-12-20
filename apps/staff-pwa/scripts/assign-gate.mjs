// Chỉ dùng cho dev local: gán vé thật của một khách vào cổng soát vé để app nhân viên quét được.
// Web chưa có màn quản lý cổng, còn vé mới mua thì chưa thuộc cổng nào nên quét luôn báo sai cổng.
// Gọi API thật qua Kong bằng tài khoản thử, chạy lại an toàn. Không in mật khẩu.
//
//   pnpm --filter @ticketing/staff-pwa assign-gate <email-khách>
//
// Mật khẩu chung lấy từ SEED_ROLES_PASSWORD hoặc SEED_DEMO_PASSWORD trong .env ở gốc repo; tài khoản nào
// khác thì đặt BUYER_PASSWORD, STAFF_PASSWORD. Đổi người soát vé bằng STAFF_EMAIL. Tạo cổng bằng tài khoản
// Admin (ADMIN_EMAIL, ADMIN_PASSWORD) nên dùng được cho sự kiện của mọi ban tổ chức.
import { randomUUID } from "node:crypto";

const API = "http://localhost:8000/api";
const { env } = process;
const shared = env.SEED_ROLES_PASSWORD || env.SEED_DEMO_PASSWORD;

function fail(message) {
  console.error(`assign-gate: ${message}`);
  process.exit(1);
}

async function call(method, path, token, body) {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      ...(token && { Authorization: `Bearer ${token}` }),
      ...(body && { "Content-Type": "application/json", "Idempotency-Key": randomUUID() }),
    },
    body: body && JSON.stringify(body),
  }).catch(() => fail("không gọi được Kong ở localhost:8000. Đã chạy `make up` chưa?"));
  const json = await response.json().catch(() => null);
  return { ok: response.ok, status: response.status, body: json };
}

function must(result, what) {
  if (!result.ok) fail(`${what}: HTTP ${result.status} ${result.body?.code ?? ""}`);
  return result.body;
}

async function login(email, password) {
  if (!password) fail(`thiếu mật khẩu cho ${email} (xem đầu file scripts/assign-gate.mjs).`);
  const session = await call("POST", "/identity/v1/auth/login", undefined, { email, password });
  const token = must(session, `đăng nhập ${email}`).access_token;
  const me = must(await call("GET", "/identity/v1/auth/me", token), `đọc tài khoản ${email}`);
  return { token, me };
}

async function listAll(path, token) {
  const items = [];
  let cursor = null;
  do {
    const query = `?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
    const page = must(await call("GET", `${path}${query}`, token), `đọc ${path}`);
    items.push(...page.items);
    cursor = page.next_cursor;
  } while (cursor);
  return items;
}

const buyerEmail = process.argv[2];
if (!buyerEmail) fail("thiếu email của khách có vé, ví dụ: assign-gate buyer@ventix.local");
const staffEmail = env.STAFF_EMAIL || "staff@ventix.local";

const buyer = await login(buyerEmail, env.BUYER_PASSWORD || shared);
const admin = await login(env.ADMIN_EMAIL || "admin@ventix.local", env.ADMIN_PASSWORD);
const staff = await login(staffEmail, env.STAFF_PASSWORD || shared);
// App nhân viên cũng dùng vai trò STAFF đầu tiên của tài khoản (src/lib/api.ts).
const membership = staff.me.memberships.find((item) => item.role === "STAFF");
if (!membership) fail(`${staffEmail} chưa được thêm làm nhân viên của ban tổ chức nào.`);
const tenantPath = `/identity/v1/auth/tenants/${membership.organizer_id}/token`;
const staffToken = must(
  await call("POST", tenantPath, staff.token),
  "lấy quyền STAFF",
).access_token;

const tickets = (await listAll("/ticket/v1/tickets", buyer.token)).filter(
  (ticket) => ticket.status === "ACTIVE",
);
if (tickets.length === 0) fail(`${buyerEmail} không có vé nào còn hiệu lực.`);

// Dùng lại cổng nhân viên đang được phân công nên chạy nhiều lần không sinh thêm cổng.
const gates = new Map(
  (await listAll("/ticket/v1/gates/me", staffToken)).map((gate) => [gate.event_id, gate]),
);

for (const eventId of new Set(tickets.map((ticket) => ticket.event_id))) {
  let gate = gates.get(eventId);
  if (!gate) {
    const body = { event_id: eventId, name: "Cổng chính" };
    const created = await call("POST", "/ticket/v1/gates", admin.token, body);
    if (!created.ok) {
      const reason = created.body?.code ?? "";
      console.log(`Sự kiện ${eventId}: bỏ qua, không tạo được cổng (${created.status} ${reason})`);
      continue;
    }
    gate = created.body;
    const path = `/ticket/v1/gates/${gate.id}/staff`;
    must(
      await call("POST", path, admin.token, { staff_user_id: staff.me.id }),
      "phân công nhân viên",
    );
  }
  let assigned = 0;
  let already = 0;
  for (const { id } of tickets.filter((ticket) => ticket.event_id === eventId)) {
    const path = `/ticket/v1/gates/${gate.id}/tickets`;
    const result = await call("POST", path, admin.token, { ticket_ids: [id] });
    if (result.body?.code === "TICKET_GATE_ALREADY_ASSIGNED") already += 1;
    else {
      must(result, `gán vé ${id}`);
      assigned += 1;
    }
  }
  console.log(
    `Sự kiện ${eventId}: ${gate.name}, gán ${assigned} vé, ${already} vé thuộc cổng khác`,
  );
}
const usable = new Set(
  (await listAll("/ticket/v1/gates/me", staffToken)).map((gate) => gate.event_id),
);
if (!tickets.some((ticket) => usable.has(ticket.event_id)))
  fail(`vé thuộc ban tổ chức khác với ${staffEmail}. Đặt STAFF_EMAIL là nhân viên của ban đó.`);
console.log(`Xong. Đăng nhập ${staffEmail} ở http://localhost:5175/staff/ để soát vé.`);
