import type {
  Gate,
  OfflineDevice,
  OnlineCheckIn,
  ScanBatch,
  ServerResult,
  VerificationPackage,
} from "../lib/api";
import { totp } from "../lib/check-in";
import { fromBase64, toBase64 } from "../lib/ticket-package";
import type { DeskPickup } from "@/lib/merch/pickups";
import { DEMO_EVENT, DEMO_GATES, DEMO_PICKUPS, DEMO_TICKETS, demoSecret } from "./demo-tickets";

// Backend giả chạy ngay trong app cho bản mock (VITE_API_MOCKING): trả lời các API của identity, event,
// ticket và merch mà app gọi. Không dùng MSW vì WebView của Android không chạy ổn service worker chặn request.
// Tắt mạng trên máy thì mọi lời gọi đều lỗi như thật, để thử được soát ngoại tuyến và đồng bộ.

// Email không chứa tổ hợp Telex: gõ "test" trên bàn phím tiếng Việt sẽ thành "tét".
export const DEMO_ACCOUNT = { email: "cong1@demo.vn", password: "ventix-demo-2026" };

const ORGANIZER_ID = "20000000-0000-4000-8000-000000000001";
const STORAGE_KEY = "ventix.staff.mock";
const PACKAGE_TTL_MS = 4 * 60 * 60 * 1000;
const STEP_MS = 30_000;

interface MockState {
  signedIn: boolean;
  /** Vé đã vào cửa theo máy chủ. */
  used: Record<string, string>;
  /** Kết quả từng lượt quét đã nhận, để gửi lại vẫn ra kết quả cũ. */
  scans: Record<string, ServerResult>;
  /** Kết quả soát trực tuyến theo Idempotency-Key. */
  checkIns: Record<string, OnlineCheckIn>;
  /** Đơn merch đã phát: mã nhận hàng → lúc phát và Idempotency-Key. */
  pickups: Record<string, { at: string; key: string }>;
}

const initialState = (): MockState => ({
  signedIn: false,
  used: Object.fromEntries(
    DEMO_TICKETS.filter((ticket) => ticket.usedElsewhere).map((ticket) => [
      ticket.id,
      new Date(Date.now() - 15 * 60_000).toISOString(),
    ]),
  ),
  scans: {},
  checkIns: {},
  pickups: {},
});

function load(): MockState {
  const saved = localStorage.getItem(STORAGE_KEY);
  return saved ? { ...initialState(), ...(JSON.parse(saved) as MockState) } : initialState();
}
const save = (state: MockState) => localStorage.setItem(STORAGE_KEY, JSON.stringify(state));

const json = (body: unknown, status = 200) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status });
const problem = (status: number, code: string) => json({ status, code }, status);

const utf8 = (text: string) => new TextEncoder().encode(text);

function importPem(pem: string) {
  const spki = fromBase64(pem.replace(/-----[^-]+-----|\s/g, ""));
  return crypto.subtle.importKey("spki", spki, { name: "RSA-OAEP", hash: "SHA-256" }, false, [
    "encrypt",
  ]);
}

/** Mã hóa gói vé theo định dạng `ticket-verification-v1` của ticket-service. */
async function sealPackage(gate: (typeof DEMO_GATES)[number], pem: string) {
  const now = Date.now();
  const meta = {
    package_id: crypto.randomUUID(),
    event_id: gate.event_id,
    gate_id: gate.id,
    issued_at: new Date(now).toISOString(),
    expires_at: new Date(now + PACKAGE_TTL_MS).toISOString(),
  };
  const tickets = DEMO_TICKETS.filter((ticket) => ticket.gate_id === gate.id).map((ticket) => ({
    ticket_id: ticket.id,
    status: "ACTIVE",
    secret_version: 1,
    secret: toBase64(demoSecret(ticket.id).buffer),
  }));
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aad = utf8(JSON.stringify(["ticket-verification-v1", ...Object.values(meta)]));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: aad },
    key,
    utf8(JSON.stringify({ ...meta, tickets })),
  );
  const encryptedKey = await crypto.subtle.encrypt("RSA-OAEP", await importPem(pem), raw);
  return {
    ...meta,
    format: "ticket-verification-v1",
    algorithm: "RSA-OAEP-256+A256GCM",
    encrypted_key: toBase64(encryptedKey),
    nonce: toBase64(iv.buffer),
    aad: toBase64(aad.buffer),
    ciphertext: toBase64(ciphertext),
  } satisfies VerificationPackage;
}

async function registerDevice(body: {
  gate_id: string;
  package_id: string;
  public_key_pem: string;
}) {
  const label = utf8("demo-device");
  const signingKey = crypto.getRandomValues(new Uint8Array(32));
  const encryptedKey = await crypto.subtle.encrypt(
    { name: "RSA-OAEP", label },
    await importPem(body.public_key_pem),
    signingKey,
  );
  const now = Date.now();
  return {
    server_time: new Date(now).toISOString(),
    device_id: crypto.randomUUID(),
    package_id: body.package_id,
    event_id: DEMO_EVENT.id,
    gate_id: body.gate_id,
    issued_at: new Date(now).toISOString(),
    expires_at: new Date(now + PACKAGE_TTL_MS).toISOString(),
    algorithm: "HMAC-SHA256",
    encrypted_key: toBase64(encryptedKey),
    oaep_label: toBase64(label.buffer),
  } satisfies OfflineDevice;
}

/** Ghi lượt quét ngoại tuyến. Chữ ký của lô không kiểm ở mock. */
function syncBatch(batch: ScanBatch) {
  const state = load();
  const items = batch.scans.map((scan) => {
    let result = state.scans[scan.scan_id];
    if (!result) {
      const ticket = DEMO_TICKETS.find((item) => item.id === scan.ticket_id);
      if (!ticket || ticket.revoked) result = "INVALID";
      else result = state.used[scan.ticket_id] ? "DUPLICATE" : "ACCEPTED";
      state.scans[scan.scan_id] = result;
      if (result === "ACCEPTED") state.used[scan.ticket_id] = scan.scanned_at;
    }
    return { source_scan_id: scan.scan_id, result };
  });
  save(state);
  return { batch: { batch_id: batch.batch_id, items } };
}

async function checkInOnline(
  body: { gate_id: string; qr: { ticket_id: string; token: string } },
  key: string,
): Promise<OnlineCheckIn> {
  const now = Date.now();
  const { ticket_id, token } = body.qr;
  const ticket = DEMO_TICKETS.find((item) => item.id === ticket_id);
  const codes = await Promise.all(
    [-STEP_MS, 0, STEP_MS].map((step) => totp(demoSecret(ticket_id), now + step)),
  );
  const state = load();
  const previous = state.checkIns[key];
  if (previous) return previous;
  const usedAt = state.used[ticket_id];
  let result: OnlineCheckIn["result"] = "ACCEPTED";
  if (!ticket || ticket.revoked || !codes.includes(token)) result = "INVALID";
  else if (ticket.gate_id !== body.gate_id) result = "WRONG_GATE";
  else if (usedAt) result = "DUPLICATE";
  const scanned_at = result === "DUPLICATE" && usedAt ? usedAt : new Date(now).toISOString();
  if (result === "ACCEPTED") state.used[ticket_id] = scanned_at;
  const response = { scan_id: crypto.randomUUID(), ticket_id, result, scanned_at };
  state.checkIns[key] = response;
  save(state);
  return response;
}

/** Quầy phát merch, cùng quy tắc với merch-service (modules/pickups). */
function pickupDesk(action: "lookup" | "hand-over", text: string, key: string): Response {
  const code = text.toUpperCase().replace("VENTIX-MERCH:", "").replace(/[\s-]/g, "");
  const index = DEMO_PICKUPS.findIndex((item) => item.code === code);
  const pickup = DEMO_PICKUPS[index];
  if (!pickup) return problem(404, "PICKUP_NOT_FOUND");
  if (pickup.otherEvent) return problem(403, "EVENT_NOT_ASSIGNED");

  const state = load();
  const earlier = new Date(Date.now() - 30 * 60_000).toISOString();
  let handed =
    state.pickups[code] ?? (pickup.status === "PICKED_UP" ? { at: earlier, key: "" } : undefined);
  if (action === "hand-over") {
    if (pickup.status === "CANCELLED") return problem(409, "PICKUP_CANCELLED");
    if (handed && handed.key !== key) return problem(409, "ALREADY_PICKED_UP");
    handed ??= { at: new Date().toISOString(), key };
    state.pickups[code] = handed;
    save(state);
  }
  const id = `80000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`;
  return json({
    id,
    order_id: id,
    event_id: DEMO_EVENT.id,
    status: handed ? "PICKED_UP" : pickup.status,
    picked_up_at: handed?.at ?? null,
    created_at: earlier,
    items: pickup.items.map(({ name, attributes, quantity }, i) => ({
      sku_id: `${id.slice(0, -2)}9${i}`,
      product_name: name,
      attributes,
      thumbnail_url: null,
      quantity,
    })),
  } satisfies DeskPickup);
}

/** Trả lời một lời gọi `/api/<service>/v1/...`; phiên đăng nhập nằm trong localStorage thay cookie. */
export async function respond(
  method: string,
  path: string,
  body: unknown,
  key: string,
): Promise<Response> {
  const route = `${method} ${path.replace(/\?.*$/, "")}`;
  const token = { access_token: "demo", token_type: "Bearer", expires_in: 900 };

  if (route === "POST /identity/v1/auth/login") {
    const { email, password } = body as typeof DEMO_ACCOUNT;
    const valid =
      email.trim().toLowerCase() === DEMO_ACCOUNT.email && password === DEMO_ACCOUNT.password;
    if (!valid) return problem(401, "INVALID_CREDENTIALS");
    save({ ...load(), signedIn: true });
    return json(token);
  }
  if (route === "POST /identity/v1/auth/logout") {
    // Đăng xuất cũng trả các vé mẫu về chưa dùng.
    localStorage.removeItem(STORAGE_KEY);
    return json(undefined, 204);
  }
  if (!load().signedIn) return problem(401, "UNAUTHORIZED");

  if (route === "POST /identity/v1/auth/refresh") return json(token);
  if (route === `POST /identity/v1/auth/tenants/${ORGANIZER_ID}/token`) return json(token);
  if (route === "GET /identity/v1/auth/me") {
    return json({ memberships: [{ organizer_id: ORGANIZER_ID, role: "STAFF" }] });
  }
  if (route === `GET /event/v1/events/${DEMO_EVENT.id}`) return json(DEMO_EVENT);
  if (route === "GET /ticket/v1/gates/me") {
    return json({ items: DEMO_GATES satisfies Omit<Gate, "event_title">[], next_cursor: null });
  }
  if (route === "POST /ticket/v1/offline-devices") {
    return json(await registerDevice(body as Parameters<typeof registerDevice>[0]), 201);
  }
  if (route === "POST /ticket/v1/offline-sync") return json(syncBatch(body as ScanBatch));
  if (route === "POST /ticket/v1/check-ins") {
    return json(await checkInOnline(body as Parameters<typeof checkInOnline>[0], key));
  }
  const desk = /^POST \/merch\/v1\/pickup-desk\/(lookup|hand-over)$/.exec(route)?.[1];
  if (desk === "lookup" || desk === "hand-over") {
    return pickupDesk(desk, (body as { code: string }).code, key);
  }
  const packageGate = /^POST \/ticket\/v1\/gates\/([^/]+)\/verification-packages$/.exec(route)?.[1];
  if (packageGate) {
    const gate = DEMO_GATES.find((item) => item.id === packageGate);
    if (!gate) return problem(403, "FORBIDDEN");
    return json(await sealPackage(gate, (body as { public_key_pem: string }).public_key_pem), 201);
  }
  if (/^GET \/ticket\/v1\/offline-devices\/[^/]+\/revocations$/.test(route)) {
    const revoked = DEMO_TICKETS.filter((ticket) => ticket.revoked).map((ticket) => ticket.id);
    return json({ revoked_ticket_ids: revoked, ticket_updates: [], next_cursor: null });
  }
  return problem(404, "NOT_FOUND");
}

/** Chặn `fetch` tới `/api/`; request khác (file của app) đi tiếp như thường. */
export function installMockBackend(): void {
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    if (typeof input !== "string" || !input.startsWith("/api/")) return realFetch(input, init);
    if (!navigator.onLine) throw new TypeError("Failed to fetch");
    const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    const key = new Headers(init?.headers).get("Idempotency-Key") ?? crypto.randomUUID();
    return respond(init?.method ?? "GET", input.slice("/api".length), body, key);
  };
}
