import { http, HttpResponse } from "msw";
import { SERVICE_PREFIX } from "@/lib/api";
import { API_BASE_URL } from "@/lib/http/client";
import { setRefreshSession, state, userById, type MockUser } from "../db";
import { authenticate, problem } from "./typed";

// Quản lý người dùng của Admin theo hợp đồng ĐỀ XUẤT (issue #192); identity thật chưa có. Path chưa có
// trong OpenAPI nên đăng ký bằng `http` thường thay cho `mockService` có kiểu.

const BASE = `*${API_BASE_URL}${SERVICE_PREFIX.identity}/v1/admin/users`;
const MAX_LIMIT = 100;

type Status = "ACTIVE" | "LOCKED";

function view(user: MockUser) {
  return {
    id: user.id,
    email: user.email,
    roles: user.roles,
    memberships: user.memberships,
    status: user.status ?? "ACTIVE",
    providers: user.password === null ? (["google"] as const) : (["password"] as const),
    created_at: user.created_at ?? "2026-09-01T00:00:00.000Z",
    last_login_at: user.last_login_at ?? null,
    version: user.version ?? 0,
  };
}

/** Role hiệu lực để lọc: role toàn hệ thống + role theo tenant (ORGANIZER/STAFF). */
function hasRole(user: MockUser, role: string): boolean {
  return user.roles.includes(role) || user.memberships.some((m) => m.role === role);
}

function requireAdmin(request: Request) {
  const auth = authenticate(request);
  if (!auth.ok) return { error: auth.response };
  if (!auth.roles.includes("ADMIN")) return { error: problem(403, "FORBIDDEN", "Cần quyền Admin") };
  return { userId: auth.grant.userId };
}

/** Thu hồi mọi phiên của người dùng: access token hết hiệu lực ngay, refresh session bị xóa. */
function revokeSessions(userId: string): void {
  for (const [token, grant] of state.tokens)
    if (grant.userId === userId) state.tokens.delete(token);
  if (state.refreshUserId === userId) setRefreshSession(null);
}

function setLock(lock: boolean) {
  return async ({ request, params }: { request: Request; params: Record<string, unknown> }) => {
    const admin = requireAdmin(request);
    if (admin.error) return admin.error;
    const user = userById(String(params.id));
    if (!user) return problem(404, "USER_NOT_FOUND", "Không tìm thấy người dùng");
    const body = (await request.json()) as { reason?: unknown; version?: unknown };
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    if (!reason || reason.length > 255) {
      return problem(400, "INVALID_INPUT", "Cần lý do (1–255 ký tự)");
    }
    if (body.version !== (user.version ?? 0)) {
      return problem(409, "USER_VERSION_CONFLICT", "Tài khoản vừa được thay đổi, tải lại để xem");
    }
    if (lock && user.id === admin.userId) {
      return problem(409, "CANNOT_LOCK_SELF", "Không thể tự khóa tài khoản của mình");
    }
    if (lock && user.roles.includes("ADMIN")) {
      const activeAdmins = [...state.users.values()].filter(
        (u) => u.roles.includes("ADMIN") && (u.status ?? "ACTIVE") === "ACTIVE",
      );
      if (activeAdmins.length <= 1) {
        return problem(409, "LAST_ADMIN", "Không thể khóa Admin cuối cùng");
      }
    }
    const status: Status = lock ? "LOCKED" : "ACTIVE";
    if ((user.status ?? "ACTIVE") !== status) {
      user.status = status;
      user.locked_at = lock ? new Date().toISOString() : null;
      user.lock_reason = lock ? reason : null;
      user.version = (user.version ?? 0) + 1;
      if (lock) revokeSessions(user.id);
      const previous = state.audit[state.audit.length - 1];
      state.audit.push({
        id: String(state.audit.length + 1),
        message_id: crypto.randomUUID(),
        actor_id: admin.userId ?? null,
        action: lock ? "USER_LOCKED" : "USER_UNLOCKED",
        resource_type: "user",
        resource_id: user.id,
        before_state: { status: lock ? "ACTIVE" : "LOCKED" },
        after_state: { status, reason },
        prev_hash: previous?.hash ?? "0".repeat(64),
        hash: (lock ? "b" : "c").repeat(64),
        created_at: new Date().toISOString(),
      });
    }
    return HttpResponse.json(view(user));
  };
}

export const adminUserHandlers = [
  http.get(BASE, ({ request }) => {
    const admin = requireAdmin(request);
    if (admin.error) return admin.error;
    const query = new URL(request.url).searchParams;
    const q = (query.get("q") ?? "").trim().toLowerCase();
    const role = query.get("role");
    const status = query.get("status");
    const limit = Math.min(Math.max(Number(query.get("limit") ?? 20) || 20, 1), MAX_LIMIT);
    const rows = [...state.users.values()]
      .filter(
        (user) =>
          (!q || user.email.toLowerCase().includes(q)) &&
          (!role || hasRole(user, role)) &&
          (!status || (user.status ?? "ACTIVE") === status),
      )
      .sort((a, b) => a.email.localeCompare(b.email));
    const cursor = query.get("cursor");
    const start = cursor ? rows.findIndex((user) => user.id === cursor) + 1 : 0;
    const slice = rows.slice(start, start + limit);
    const last = slice[slice.length - 1];
    return HttpResponse.json({
      data: slice.map(view),
      next_cursor: start + limit < rows.length && last ? last.id : null,
    });
  }),

  http.get(`${BASE}/:id`, ({ request, params }) => {
    const admin = requireAdmin(request);
    if (admin.error) return admin.error;
    const user = userById(String(params.id));
    if (!user) return problem(404, "USER_NOT_FOUND", "Không tìm thấy người dùng");
    const sessions = [...state.tokens.values()].filter(
      (grant) => grant.userId === user.id && grant.expiresAt > Date.now(),
    ).length;
    return HttpResponse.json({
      ...view(user),
      kyc_status: "NONE" as const,
      locked_at: user.status === "LOCKED" ? (user.locked_at ?? null) : null,
      lock_reason: user.status === "LOCKED" ? (user.lock_reason ?? null) : null,
      active_sessions: sessions,
      organizer_applications: [...state.applications.values()]
        .filter((app) => app.owner_user_id === user.id)
        .map((app) => ({ id: app.id, company_name: app.company_name, status: app.status })),
    });
  }),

  http.post(`${BASE}/:id/lock`, setLock(true)),
  http.post(`${BASE}/:id/unlock`, setLock(false)),
];
