import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { z } from "zod";
import { SERVICE_PREFIX } from "@/lib/api";
import { useAccount } from "@/lib/auth/account";
import { apiClient } from "@/lib/http/client";

// Quản lý người dùng của Admin theo hợp đồng ĐỀ XUẤT trong issue #192 (identity chưa có các API này,
// OpenAPI chưa sinh kiểu). Chạy được với mock MSW; khi identity làm xong thì thay bằng client sinh từ
// OpenAPI và bỏ schema tay ở đây. Phản hồi được kiểm tra bằng zod để lệch hợp đồng lộ ra ngay.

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

const MembershipSchema = z.object({
  organizer_id: z.string(),
  role: z.enum(["ORGANIZER", "STAFF"]),
});

export const AdminUserSchema = z.object({
  id: z.string(),
  email: z.string(),
  roles: z.array(z.string()),
  memberships: z.array(MembershipSchema),
  status: z.enum(USER_STATUSES),
  providers: z.array(z.enum(["password", "google"])),
  created_at: z.string(),
  last_login_at: z.string().nullable(),
  version: z.number(),
});
export type AdminUser = z.infer<typeof AdminUserSchema>;

const PageSchema = z.object({
  data: z.array(AdminUserSchema),
  next_cursor: z.string().nullable(),
});

export const AdminUserDetailSchema = AdminUserSchema.extend({
  kyc_status: z.enum(["NONE", "PENDING", "VERIFIED", "REJECTED"]),
  active_sessions: z.number(),
  organizer_applications: z.array(
    z.object({ id: z.string(), company_name: z.string(), status: z.string() }),
  ),
});
export type AdminUserDetail = z.infer<typeof AdminUserDetailSchema>;

export interface UserFilters {
  q: string;
  role: UserRole | "";
  status: UserStatus | "";
}

const BASE = `${SERVICE_PREFIX.identity}/v1/admin/users`;
const PAGE_SIZE = 20;

/** Server chưa có API (identity chưa làm #192): route không tồn tại trả 404 không kèm mã nghiệp vụ. */
export function isMissingApi(error: unknown): boolean {
  if (!isAxiosError(error) || error.response?.status !== 404) return false;
  const code = (error.response.data as { code?: string } | undefined)?.code;
  return code === undefined || code === "NOT_FOUND";
}

export function useAdminUsers(filters: UserFilters) {
  const account = useAccount();
  return useInfiniteQuery({
    queryKey: ["admin", account, "users", filters],
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }) => {
      const params = {
        q: filters.q || undefined,
        role: filters.role || undefined,
        status: filters.status || undefined,
        cursor: pageParam,
        limit: PAGE_SIZE,
      };
      const { data } = await apiClient.get(BASE, { params, signal });
      return PageSchema.parse(data);
    },
    getNextPageParam: (last) => last.next_cursor ?? undefined,
    retry: (count, error) => !isMissingApi(error) && count < 2,
  });
}

export function useAdminUser(id: string) {
  const account = useAccount();
  return useQuery({
    queryKey: ["admin", account, "user", id],
    queryFn: async ({ signal }) =>
      AdminUserDetailSchema.parse((await apiClient.get(`${BASE}/${id}`, { signal })).data),
    retry: (count, error) => !isMissingApi(error) && count < 2,
  });
}

/** Khóa / mở khóa tài khoản; bắt buộc lý do, kèm `version` để không ghi đè thay đổi của Admin khác. */
export function useSetUserLock() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { id: string; lock: boolean; reason: string; version: number }) => {
      const { data } = await apiClient.post(
        `${BASE}/${input.id}/${input.lock ? "lock" : "unlock"}`,
        { reason: input.reason, version: input.version },
        { headers: { "Idempotency-Key": crypto.randomUUID() } },
      );
      return AdminUserSchema.parse(data);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["admin"] }),
  });
}
