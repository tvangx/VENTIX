import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { identityApi, toProblem } from "@/lib/api";
import { shouldRetry } from "@/app/query-client";
import { useAccount } from "@/lib/auth/account";

// Xác thực danh tính (S-305): gửi số CCCD + họ tên để nhận mã OTP qua email, rồi nhập mã. Số CCCD chỉ
// gửi lên server (lưu dạng băm), không giữ trong storage của trình duyệt.

export const ID_NUMBER_RE = /^[0-9]{12}$/;
export const OTP_RE = /^[0-9]{6}$/;

const kycKey = (account: string) => ["kyc", account] as const;

export function useKycStatus() {
  const account = useAccount();
  return useQuery({
    queryKey: kycKey(account),
    queryFn: ({ signal }) => identityApi.get("/v1/kyc/me", { signal }),
    // Tính năng đang tắt thì thử lại vô ích; lỗi 5xx khác vẫn thử lại một lần như mặc định.
    retry: (count, error) => !isKycDisabled(error) && shouldRetry(count, error),
  });
}

/** Identity trả mã này khi hệ thống chưa bật xác thực danh tính (`KYC_ENABLED=false`). */
export function isKycDisabled(error: unknown): boolean {
  return toProblem(error)?.code === "KYC_UNAVAILABLE";
}

export function useKycChallenge() {
  return useMutation({
    mutationFn: (body: { id_number: string; full_name: string }) =>
      identityApi.post("/v1/kyc/challenges", {
        body,
        headers: { "Idempotency-Key": crypto.randomUUID() },
      }),
  });
}

export function useKycVerify() {
  const account = useAccount();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { challenge_id: string; code: string }) =>
      identityApi.post("/v1/kyc/verify", {
        body,
        headers: { "Idempotency-Key": crypto.randomUUID() },
      }),
    onSuccess: (status) => queryClient.setQueryData(kycKey(account), status),
  });
}

const KYC_ERRORS: Record<string, string> = {
  KYC_ALREADY_VERIFIED: "Tài khoản đã được xác thực.",
  OTP_RATE_LIMITED: "Bạn yêu cầu mã quá nhiều lần. Đợi một lát rồi thử lại.",
  OTP_INVALID_OR_EXPIRED: "Mã không đúng hoặc đã hết hạn.",
  OTP_ATTEMPTS_EXCEEDED: "Nhập sai quá số lần cho phép. Hãy gửi lại mã mới.",
  OTP_ALREADY_USED: "Mã này đã được dùng. Hãy gửi lại mã mới.",
  OTP_DELIVERY_PENDING: "Mã đang được gửi tới email của bạn, đợi vài giây.",
  OTP_DELIVERY_UNAVAILABLE: "Chưa gửi được email lúc này. Thử lại sau.",
  OTP_STORE_UNAVAILABLE: "Hệ thống xác thực đang bận. Thử lại sau.",
  KYC_UNAVAILABLE: "Tính năng xác thực danh tính hiện chưa mở.",
  KYC_VERSION_CONFLICT: "Trạng thái xác thực vừa thay đổi. Tải lại trang rồi thử lại.",
};

export function kycErrorMessage(error: unknown): string {
  const problem = toProblem(error);
  if (problem?.status === 429) return KYC_ERRORS.OTP_RATE_LIMITED ?? "";
  return KYC_ERRORS[problem?.code ?? ""] ?? "Lỗi: chưa thực hiện được. Thử lại nhé.";
}

/** Bắt đầu liên kết Google: server trả địa chỉ đăng nhập Google, trình duyệt chuyển tới đó. */
export async function startGoogleLink(): Promise<void> {
  const { authorization_url } = await identityApi.get("/v1/auth/google/link");
  window.location.assign(authorization_url);
}
