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
  if (header === undefined) return null;
  const [scheme, token] = header.split(" ");
  if (scheme?.toLowerCase() !== "bearer" || !token) {
    throw new ProblemException("UNAUTHORIZED", 401, "Thiếu access token");
  }
  return (await verifier.verify(token)).userId;
}
