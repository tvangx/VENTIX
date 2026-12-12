import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { identityApi, type IdentitySchemas } from "@/lib/api";
import { useAccount } from "@/lib/auth/account";

// Quản lý người dùng của Admin (identity-service, issue #192): kiểu lấy từ OpenAPI sinh ra.

export const USER_ROLES = ["USER", "ORGANIZER", "STAFF", "ADMIN"] as const;
export const USER_STATUSES = ["ACTIVE", "LOCKED"] as const;
export type UserRole = (typeof USER_ROLES)[number];
export type UserStatus = (typeof USER_STATUSES)[number];

export const ROLE_LABELS: Record<UserRole, string> = {
  USER: "Người mua",
  ORGANIZER: "Ban tổ chức",
  STAFF: "Soát vé",
  ADMIN: "Admin",
};

export const STATUS_LABELS: Record<UserStatus, string> = {
  ACTIVE: "Đang hoạt động",
  LOCKED: "Đã khóa",
};

/** Vai trò hiển thị: role toàn hệ thống và role theo ban tổ chức, bỏ trùng. */
export function rolesOfUser(user: Pick<AdminUser, "roles" | "memberships">): UserRole[] {
  const all = new Set<string>([...user.roles, ...user.memberships.map((m) => m.role)]);
  return USER_ROLES.filter((role) => all.has(role));
}

export type AdminUser = IdentitySchemas["schemas"]["AdminUserDto"];
export type AdminUserDetail = IdentitySchemas["schemas"]["AdminUserDetailDto"];

export interface UserFilters {
  q: string;
  role: UserRole | "";
  status: UserStatus | "";
}

/** Một trang người dùng (phân trang cursor); giữ trang cũ trên màn trong lúc tải trang mới. */
export function useAdminUsers(filters: UserFilters, page: { limit: number; cursor?: string }) {
  const account = useAccount();
  return useQuery({
    queryKey: ["admin", account, "users", filters, page.limit, page.cursor ?? null],
    queryFn: ({ signal }) =>
      identityApi.get("/v1/admin/users", {
        query: {
          q: filters.q || undefined,
          role: filters.role || undefined,
          status: filters.status || undefined,
          limit: page.limit,
          cursor: page.cursor,
        },
        signal,
      }),
    placeholderData: keepPreviousData,
  });
}

export function useAdminUser(id: string) {
  const account = useAccount();
  return useQuery({
    queryKey: ["admin", account, "user", id],
    queryFn: ({ signal }) =>
      identityApi.get("/v1/admin/users/{userId}", { path: { userId: id }, signal }),
  });
}

/** Khóa / mở khóa tài khoản; bắt buộc lý do, kèm `version` để không ghi đè thay đổi của Admin khác. */
export function useSetUserLock() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { id: string; lock: boolean; reason: string; version: number }) =>
      identityApi.post(
        input.lock ? "/v1/admin/users/{userId}/lock" : "/v1/admin/users/{userId}/unlock",
        {
          path: { userId: input.id },
          body: { reason: input.reason, version: input.version },
          headers: { "Idempotency-Key": crypto.randomUUID() },
        },
      ),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["admin"] }),
  });
}
