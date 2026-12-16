import { useQuery, type QueryClient } from "@tanstack/react-query";
import { identityApi } from "@/lib/api";
import { clearDrafts } from "@/lib/draft";
import { useAuthStore } from "@/lib/http/auth-store";
import { restoreSession } from "./session";
import type { Credentials } from "./validation";

export const ME_QUERY_KEY = ["identity", "me"] as const;

export async function login(credentials: Credentials): Promise<void> {
  // Khôi phục phiên thất bại sẽ xóa refresh cookie: đợi nó xong để không xóa mất phiên sắp tạo.
  await restoreSession();
  const { access_token } = await identityApi.post("/v1/auth/login", { body: credentials });
  useAuthStore.getState().setAccessToken(access_token);
}

/**
 * Đăng ký với Idempotency-Key do form giữ: gửi lại cùng nội dung dùng cùng key (identity trả
 * lại kết quả cũ), đổi nội dung thì form tạo key mới.
 */
export async function register(
  credentials: Credentials,
  idempotencyKey: string,
): Promise<{ verificationRequired: boolean }> {
  const created = await identityApi.post("/v1/auth/register", {
    body: credentials,
    headers: { "Idempotency-Key": idempotencyKey },
  });
  return { verificationRequired: created.verification_required === true };
}

/** Xác minh email bằng mã OTP 6 số; xong thì đăng nhập được (identity không tự cấp phiên). */
export async function verifyEmail(email: string, code: string): Promise<void> {
  await identityApi.post("/v1/auth/email/verify", { body: { email, code } });
}

/** Gửi lại mã; identity luôn trả 202 dù email có tồn tại hay không. */
export async function resendEmailCode(email: string): Promise<void> {
  await identityApi.post("/v1/auth/email/resend", { body: { email } });
}

export async function logout(queryClient: QueryClient): Promise<void> {
  try {
    await identityApi.post("/v1/auth/logout");
  } finally {
    // Dù server lỗi vẫn xóa phiên ở trình duyệt; cookie hết hạn sẽ tự vô hiệu.
    useAuthStore.getState().clearSession();
    clearDrafts();
    queryClient.removeQueries({ queryKey: ME_QUERY_KEY });
  }
}

export function useMe() {
  const status = useAuthStore((state) => state.status);
  return useQuery({
    queryKey: ME_QUERY_KEY,
    queryFn: () => identityApi.get("/v1/auth/me"),
    enabled: status === "authenticated",
  });
}
