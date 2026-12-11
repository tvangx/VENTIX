import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { toProblem, type IdentitySchemas } from "@/lib/api";
import { orgKeys } from "./api";
import { organizerIdentityApi } from "./tenant";

// Nhân viên soát vé (STAFF) của ban tổ chức: identity-service, token tenant (issue #192).

export type StaffMember = IdentitySchemas["schemas"]["StaffMemberDto"];

const staffKey = (orgId: string) => [...orgKeys.all(orgId), "staff"] as const;

export function useStaff(orgId: string) {
  return useQuery({
    queryKey: staffKey(orgId),
    queryFn: async () =>
      (
        await organizerIdentityApi.get("/v1/organizers/{organizerId}/staff", {
          path: { organizerId: orgId },
        })
      ).data,
  });
}

export function useGrantStaff(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (email: string) =>
      organizerIdentityApi.post("/v1/organizers/{organizerId}/staff", {
        path: { organizerId: orgId },
        body: { email },
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: staffKey(orgId) }),
  });
}

export function useRevokeStaff(orgId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) =>
      organizerIdentityApi.delete("/v1/organizers/{organizerId}/staff/{userId}", {
        path: { organizerId: orgId, userId },
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: staffKey(orgId) }),
  });
}

const MESSAGES: Record<string, string> = {
  USER_NOT_FOUND: "Chưa có tài khoản với email này. Nhờ họ đăng ký tài khoản trước rồi thêm lại.",
  STAFF_SCOPE_CONFLICT: "Người này đang là nhân viên của ban tổ chức khác nên chưa thêm được.",
  USER_NOT_ACTIVE: "Tài khoản này đang bị khóa hoặc không khả dụng.",
  ORGANIZER_NOT_APPROVED: "Ban tổ chức chưa được duyệt nên chưa thêm nhân viên được.",
  TENANT_MISMATCH: "Phiên ban tổ chức đã hết. Tải lại trang để tiếp tục.",
  FORBIDDEN: "Tài khoản không có quyền quản lý nhân viên.",
};

export function staffErrorMessage(error: unknown): string {
  const problem = toProblem(error);
  const known = problem && MESSAGES[problem.code];
  if (known) return known;
  if (problem && problem.status < 500) return problem.detail ?? "Có lỗi xảy ra, thử lại sau.";
  if (isAxiosError(error) && error.response) {
    return `Máy chủ báo lỗi (HTTP ${error.response.status}). Thử lại sau.`;
  }
  return "Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.";
}
