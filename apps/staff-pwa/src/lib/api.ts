import type { components as EventSchemas } from "@/lib/api/generated/event";
import type { components as IdentitySchemas } from "@/lib/api/generated/identity";
import type { components as TicketSchemas } from "@/lib/api/generated/ticket";

type Token = IdentitySchemas["schemas"]["AccessTokenDto"];
type Me = IdentitySchemas["schemas"]["MeDto"];
type GatePage = TicketSchemas["schemas"]["GatePage"];
export type VerificationPackage = TicketSchemas["schemas"]["VerificationPackage"];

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

async function call<T>(method: "GET" | "POST", path: string, token?: string, body?: object) {
  const response = await fetch(`/api${path}`, {
    method,
    headers: {
      ...(token && { Authorization: `Bearer ${token}` }),
      ...(body && { "Content-Type": "application/json", "Idempotency-Key": crypto.randomUUID() }),
    },
    body: body && JSON.stringify(body),
  });
  if (!response.ok) {
    const problem = (await response.json().catch(() => null)) as { code?: string } | null;
    throw new ApiError(response.status, problem?.code);
  }
  return (response.status === 204 ? undefined : await response.json()) as T;
}

export const login = (email: string, password: string) =>
  call<Token>("POST", "/identity/v1/auth/login", undefined, { email, password });

export const logout = () => call<void>("POST", "/identity/v1/auth/logout");

let pending: Promise<string> | null = null;

/** Token Staff của ban tổ chức. Refresh token xoay vòng nên các lời gọi cùng lúc dùng chung kết quả. */
function staffToken(): Promise<string> {
  pending ??= (async () => {
    const session = await call<Token>("POST", "/identity/v1/auth/refresh");
    const me = await call<Me>("GET", "/identity/v1/auth/me", session.access_token);
    const staff = me.memberships.find((membership) => membership.role === "STAFF");
    if (!staff) throw new ApiError(403, "NOT_STAFF");
    const path = `/identity/v1/auth/tenants/${staff.organizer_id}/token`;
    return (await call<Token>("POST", path, session.access_token)).access_token;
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
      const event = await call<EventSchemas["schemas"]["CatalogDetail"]>(
        "GET",
        `/event/v1/events/${gate.event_id}`,
      ).catch(() => null);
      return { ...gate, event_title: event?.title ?? "Sự kiện" };
    }),
  );
}

export async function requestPackage(gateId: string, publicKeyPem: string) {
  const path = `/ticket/v1/gates/${gateId}/verification-packages`;
  return call<VerificationPackage>("POST", path, await staffToken(), {
    public_key_pem: publicKeyPem,
  });
}
