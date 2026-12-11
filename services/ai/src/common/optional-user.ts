import type { JwtVerifier } from "@ticketing/auth-guard";
import { ProblemException } from "@ticketing/common";

/**
 * JWT tùy chọn cho endpoint `@Public` (chat, interactions): không có header → khách (null);
 * có header thì phải là Bearer hợp lệ (401 nếu sai), không âm thầm hạ thành khách.
 */
export async function optionalUserId(
  verifier: JwtVerifier,
  header: string | undefined,
): Promise<string | null> {
  return (await optionalAuth(verifier, header))?.userId ?? null;
}

/**
 * Như `optionalUserId` nhưng trả kèm access token đã kiểm, để công cụ chỉ đọc của chatbot (AI-14)
 * gọi API khác bằng chính JWT của người dùng. Token không được lưu hay log.
 */
export async function optionalAuth(
  verifier: JwtVerifier,
  header: string | undefined,
): Promise<{ userId: string; accessToken: string } | null> {
  if (header === undefined) return null;
  const [scheme, token] = header.split(" ");
  if (scheme?.toLowerCase() !== "bearer" || !token) {
    throw new ProblemException("UNAUTHORIZED", 401, "Thiếu access token");
  }
  return { userId: (await verifier.verify(token)).userId, accessToken: token };
}
