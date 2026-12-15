import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createServiceClient, SERVICE_PREFIX, toProblem } from "@/lib/api";
import { useAccount } from "@/lib/auth/account";
import { safeNextPath } from "@/lib/auth/redirect";
import { useAuthStore } from "@/lib/http/auth-store";
import { apiClient } from "@/lib/http/client";

// Xác thực số điện thoại một lần duy nhất trước khi mua vé. API dưới đây là ĐỀ XUẤT, identity chưa có
// (docs/agent/runs/ui-feedback-round3.md): mock đã chạy, backend thật thì chưa. Vì vậy tính năng nằm sau
// cờ `VITE_PHONE_VERIFICATION`, mặc định tắt. Khi identity bàn giao OpenAPI thì bỏ `PhonePaths`, dùng
// `identityApi`. Chặn ở giao diện chỉ để hướng dẫn người dùng; booking vẫn phải tự kiểm tra khi tạo đơn.

export interface PhoneStatus {
  verified: boolean;
  /** Số đã che, ví dụ "090****567"; null khi chưa xác thực. */
  phone_masked: string | null;
}

interface Json<T> {
  content: { "application/json": T };
}

export interface PhonePaths {
  "/v1/phone/me": { get: { responses: { 200: Json<PhoneStatus> } } };
  "/v1/phone/challenges": {
    post: {
      requestBody: Json<{ phone: string }>;
      responses: { 201: Json<{ challenge_id: string; expires_at: string }> };
    };
  };
  "/v1/phone/verify": {
    post: {
      requestBody: Json<{ challenge_id: string; code: string }>;
      responses: { 200: Json<PhoneStatus> };
    };
  };
}

const phoneApi = createServiceClient<PhonePaths>(apiClient, SERVICE_PREFIX.identity);

export const phoneVerificationEnabled = () => import.meta.env.VITE_PHONE_VERIFICATION === "true";

/** Số di động Việt Nam về dạng "0xxxxxxxxx" (nhận cả +84, dấu cách, dấu chấm); null khi sai. */
export function normalizePhone(input: string): string | null {
  const digits = input.replace(/[\s.-]/g, "").replace(/^\+?84/, "0");
  return /^0[35789]\d{8}$/.test(digits) ? digits : null;
}

const phoneKey = (account: string) => ["phone", account] as const;

export function usePhoneStatus() {
  const account = useAccount();
  const authenticated = useAuthStore((state) => state.status === "authenticated");
  return useQuery({
    queryKey: phoneKey(account),
    enabled: phoneVerificationEnabled() && authenticated,
    queryFn: ({ signal }) => phoneApi.get("/v1/phone/me", { signal }),
    // Đã xác thực thì không bao giờ phải hỏi lại.
    staleTime: ({ state }) => (state.data?.verified ? Infinity : 0),
  });
}

/** Chắc chắn chưa xác thực (đang tải hoặc lỗi thì `false`; trang đặt vé vẫn chặn lại sau). */
export function useNeedsPhone(): boolean {
  return usePhoneStatus().data?.verified === false;
}

/** Mã OTP gửi qua tin nhắn: đúng 6 chữ số. */
export const OTP_RE = /^[0-9]{6}$/;

/** Tham số trên /account: mở sẵn form xác thực số điện thoại (và quay lại `next` khi xong). */
export const VERIFY_PHONE_PARAM = "verify";

/** Trang tài khoản với form xác thực đã mở; xác thực xong thì quay lại trang `next`. */
export function verifyPhonePath(next: string): string {
  const query = new URLSearchParams({ [VERIFY_PHONE_PARAM]: "phone", next: safeNextPath(next) });
  return `/account?${query.toString()}`;
}

export function usePhoneChallenge() {
  return useMutation({
    mutationFn: (phone: string) =>
      phoneApi.post("/v1/phone/challenges", {
        body: { phone },
        headers: { "Idempotency-Key": crypto.randomUUID() },
      }),
  });
}

export function usePhoneVerify() {
  const account = useAccount();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { challenge_id: string; code: string }) =>
      phoneApi.post("/v1/phone/verify", {
        body,
        headers: { "Idempotency-Key": crypto.randomUUID() },
      }),
    onSuccess: (status) => queryClient.setQueryData(phoneKey(account), status),
  });
}

const PHONE_ERRORS: Record<string, string> = {
  PHONE_ALREADY_LINKED: "Số này đã được dùng cho tài khoản khác.",
  PHONE_ALREADY_VERIFIED: "Tài khoản đã xác thực số điện thoại.",
  OTP_INVALID_OR_EXPIRED: "Mã không đúng hoặc đã hết hạn.",
  OTP_ATTEMPTS_EXCEEDED: "Nhập sai quá số lần cho phép. Hãy gửi lại mã mới.",
  OTP_DELIVERY_UNAVAILABLE: "Chưa gửi được tin nhắn lúc này. Thử lại sau.",
};

export function phoneErrorMessage(error: unknown): string {
  const problem = toProblem(error);
  const known = PHONE_ERRORS[problem?.code ?? ""];
  if (known) return known;
  if (problem?.status === 429) return "Bạn yêu cầu mã quá nhiều lần. Đợi một lát rồi thử lại.";
  return "Lỗi: chưa thực hiện được. Thử lại nhé.";
}
