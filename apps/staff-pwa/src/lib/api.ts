import type { components as EventSchemas } from "@/lib/api/generated/event";
import type { components as IdentitySchemas } from "@/lib/api/generated/identity";
import type { components as TicketSchemas } from "@/lib/api/generated/ticket";
import type { DeskPickup } from "@/lib/merch/pickups";

type Token = IdentitySchemas["schemas"]["AccessTokenDto"];
type Me = IdentitySchemas["schemas"]["MeDto"];
type GatePage = TicketSchemas["schemas"]["GatePage"];
export type VerificationPackage = TicketSchemas["schemas"]["VerificationPackage"];
export type OfflineDevice = TicketSchemas["schemas"]["OfflineDeviceView"];
export type ScanBatch = TicketSchemas["schemas"]["OfflineBatchInput"];
type SyncResponse = TicketSchemas["schemas"]["OfflineSyncResponse"];
export type ServerResult = SyncResponse["batch"]["items"][number]["result"];

export interface Gate {
  id: string;
  name: string;
  event_id: string;
  event_title: string;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | undefined,
  ) {
    super(`HTTP ${status} ${code ?? ""}`);
  }
}

async function call<T>(
  method: "GET" | "POST",
  path: string,
  token?: string,
  body?: object,
  key: string = crypto.randomUUID(),
) {
  const response = await fetch(`/api${path}`, {
    method,
    headers: {
      ...(token && { Authorization: `Bearer ${token}` }),
      ...(body && { "Content-Type": "application/json", "Idempotency-Key": key }),
    },
    body: body && JSON.stringify(body),
  });
  if (!response.ok) {
    const problem = (await response.json().catch(() => null)) as { code?: string } | null;
    throw new ApiError(response.status, problem?.code);
  }
  return (response.status === 204 ? undefined : await response.json()) as T;
}

let pending: Promise<string> | null = null;
let current = { token: "", expiresAt: 0 };

export async function login(email: string, password: string): Promise<void> {
  await call<Token>("POST", "/identity/v1/auth/login", undefined, { email, password });
  current.expiresAt = 0;
}

export async function logout(): Promise<void> {
  current.expiresAt = 0;
  await call<void>("POST", "/identity/v1/auth/logout");
}

/**
 * Token Staff của ban tổ chức, dùng lại tới gần hết hạn. Refresh token xoay vòng nên các lời gọi
 * cùng lúc dùng chung kết quả.
 */
async function staffToken(): Promise<string> {
  if (Date.now() < current.expiresAt) return current.token;
  pending ??= (async () => {
    const session = await call<Token>("POST", "/identity/v1/auth/refresh");
    const me = await call<Me>("GET", "/identity/v1/auth/me", session.access_token);
    const staff = me.memberships.find((membership) => membership.role === "STAFF");
    if (!staff) throw new ApiError(403, "NOT_STAFF");
    const path = `/identity/v1/auth/tenants/${staff.organizer_id}/token`;
    const { access_token, expires_in } = await call<Token>("POST", path, session.access_token);
    current = { token: access_token, expiresAt: Date.now() + (expires_in - 30) * 1000 };
    return access_token;
  })().finally(() => {
    pending = null;
  });
  return pending;
}

/** Các cổng được phân công, kèm tên sự kiện. */
export async function listGates(): Promise<Gate[]> {
  const { items } = await call<GatePage>(
    "GET",
    "/ticket/v1/gates/me?limit=100",
    await staffToken(),
  );
  return Promise.all(
    items.map(async (gate) => {
      return { ...gate, event_title: (await eventTitle(gate.event_id)) ?? "Sự kiện" };
    }),
  );
}

async function eventTitle(eventId: string): Promise<string | undefined> {
  const event = await call<EventSchemas["schemas"]["CatalogDetail"]>(
    "GET",
    `/event/v1/events/${eventId}`,
  ).catch(() => null);
  return event?.title;
}

async function withEventTitle(pickup: DeskPickup): Promise<DeskPickup> {
  return { ...pickup, event_title: await eventTitle(pickup.event_id) };
}

/** Các món của đơn merch theo mã nhận hàng của khách. */
export async function lookupPickup(code: string): Promise<DeskPickup> {
  const path = "/merch/v1/pickup-desk/lookup";
  return withEventTitle(await call<DeskPickup>("POST", path, await staffToken(), { code }));
}

/** Đánh dấu đã phát cả đơn; gửi lại cùng `key` thì nhận lại kết quả cũ. */
export async function handOverPickup(code: string, key: string): Promise<DeskPickup> {
  const path = "/merch/v1/pickup-desk/hand-over";
  return withEventTitle(await call<DeskPickup>("POST", path, await staffToken(), { code }, key));
}

export async function requestPackage(gateId: string, publicKeyPem: string) {
  const path = `/ticket/v1/gates/${gateId}/verification-packages`;
  return call<VerificationPackage>("POST", path, await staffToken(), {
    public_key_pem: publicKeyPem,
  });
}

/** Đăng ký máy để ký các lượt quét trong thời hạn của gói vé. */
export async function registerDevice(gate_id: string, package_id: string, public_key_pem: string) {
  return call<OfflineDevice>("POST", "/ticket/v1/offline-devices", await staffToken(), {
    gate_id,
    package_id,
    public_key_pem,
  });
}

export async function sendScans(batch: ScanBatch) {
  const token = await staffToken();
  return call<SyncResponse>("POST", "/ticket/v1/offline-sync", token, batch, batch.batch_id);
}

export type OnlineCheckIn = TicketSchemas["schemas"]["CheckinResponse"];
type CheckinInput = TicketSchemas["schemas"]["CheckinInput"];
type RevocationPage = TicketSchemas["schemas"]["RevocationPage"];
export type TicketUpdate = TicketSchemas["schemas"]["TicketUpdate"];

/**
 * Soát trực tiếp với máy chủ khi có mạng (ghi lượt vào ngay, không cần đồng bộ sau). Gửi lại cùng
 * `key` thì nhận lại kết quả cũ.
 */
export async function sendCheckIn(input: CheckinInput, key: string) {
  return call<OnlineCheckIn>("POST", "/ticket/v1/check-ins", await staffToken(), input, key);
}

/** Vé bị thu hồi hoặc đổi mã kể từ khi tải gói (hoàn tiền, đổi chủ...), đọc hết các trang. */
export async function fetchRevocations(deviceId: string) {
  const token = await staffToken();
  const revoked: string[] = [];
  const updates: TicketUpdate[] = [];
  let cursor: string | null = null;
  do {
    const query: string = cursor ? `?limit=500&cursor=${encodeURIComponent(cursor)}` : "?limit=500";
    const page: RevocationPage = await call<RevocationPage>(
      "GET",
      `/ticket/v1/offline-devices/${deviceId}/revocations${query}`,
      token,
    );
    revoked.push(...page.revoked_ticket_ids);
    updates.push(...page.ticket_updates);
    cursor = page.next_cursor;
  } while (cursor);
  return { revoked, updates };
}
