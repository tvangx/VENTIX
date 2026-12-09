import { z } from "zod";

/**
 * Định danh khách chưa đăng nhập: chuỗi ngẫu nhiên do client sinh (ví dụ UUID/nanoid).
 * Khớp CHECK interactions_anonymous_id_format_chk; chặn việc dùng email/số điện thoại làm ID.
 * BẮT BUỘC dùng ở mọi endpoint/consumer nhận anonymous_id (AI-02 ingest, AI-03 gợi ý); chưa có
 * endpoint nào ở AI-01.
 */
export const ANONYMOUS_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

export const anonymousIdSchema = z
  .string()
  .regex(ANONYMOUS_ID_PATTERN, "anonymous_id must be 8-64 chars of [A-Za-z0-9_-]");
