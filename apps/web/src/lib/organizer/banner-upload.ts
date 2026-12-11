import axios from "axios";
import type { EventSchemas } from "@/lib/api";
import { newUuid } from "@/lib/uuid";
import { ImageTooLargeError, StorageUploadError } from "./storage-error";
import { organizerApi } from "./tenant";

// Upload banner theo event-service (S-201b/S-605, PR #103), ba bước:
//   1. POST .../events/{eventId}/banner/presign { content_type, size_bytes } → upload_id, URL PUT có chữ ký
//   2. PUT ảnh lên URL đó, kèm đúng các header server trả về (vào khu staging, chưa công khai)
//   3. POST .../events/{eventId}/banner/confirm { upload_id, version } → server kiểm magic bytes,
//      đổi sang WebP + thumbnail, tự gắn `banner_key` và trả `version` mới của sự kiện.

type S = EventSchemas["schemas"];
export type BannerType = S["PresignBannerDto"]["content_type"];
export type BannerResult = S["ConfirmBannerResponse"];

export const BANNER_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const satisfies readonly BannerType[];
/** Giới hạn mặc định của server (`UPLOAD_MAX_BYTES`, 5 MiB); mock dùng làm giá trị trả về. */
export const BANNER_MAX_BYTES = 5 * 1024 * 1024;
/**
 * Kiểm sơ bộ ở trình duyệt, cố ý rộng hơn mặc định: giới hạn thật do server báo ở bước presign
 * (`max_bytes`) và được kiểm tra ngay sau đó, nên đổi `UPLOAD_MAX_BYTES` không cần sửa web.
 */
export const BANNER_PRESIGN_LIMIT_BYTES = 10 * 1024 * 1024;

export type BannerFileError = "type" | "size" | "empty";

function isBannerType(type: string): type is BannerType {
  return (BANNER_TYPES as readonly string[]).includes(type);
}

export function checkBannerFile(file: File): BannerFileError | null {
  if (!isBannerType(file.type)) return "type";
  if (file.size === 0) return "empty";
  if (file.size > BANNER_PRESIGN_LIMIT_BYTES) return "size";
  return null;
}

const idempotencyKey = () => ({ "Idempotency-Key": newUuid() });

/**
 * URL có chữ ký: gửi thẳng bằng axios gốc, không kèm Authorization hay cookie. Đọc thành
 * ArrayBuffer để mọi môi trường gửi đúng byte (kể cả jsdom khi test).
 */
export async function putFile(
  ticket: { method: string; url: string; headers: Record<string, string> },
  file: File,
): Promise<void> {
  const { method, url, headers } = ticket;
  const data = await file.arrayBuffer();
  try {
    await axios.request({ method, url, headers, data });
  } catch (error) {
    // Lỗi mạng/403/5xx của kho ảnh không phải lỗi API: đừng để giao diện báo "không kết nối được máy chủ".
    throw new StorageUploadError(
      undefined,
      axios.isAxiosError(error) ? error.response?.status : undefined,
    );
  }
}

/**
 * Tải ảnh lên và gắn làm banner. `version` là phiên bản sự kiện đang xem; kết quả có `version`
 * mới. Ném lỗi axios như các API khác (mã lỗi đọc bằng `toProblem`).
 */
export async function uploadBanner(
  eventId: string,
  file: File,
  version: number,
): Promise<BannerResult> {
  if (!isBannerType(file.type)) throw new Error(`Loại ảnh không hỗ trợ: ${file.type}`);
  const ticket = await organizerApi.post("/v1/organizer/events/{eventId}/banner/presign", {
    path: { eventId },
    body: { content_type: file.type, size_bytes: file.size },
    headers: idempotencyKey(),
  });
  assertWithinServerLimit(ticket, file);
  await putFile(ticket, file);
  return organizerApi.post("/v1/organizer/events/{eventId}/banner/confirm", {
    path: { eventId },
    body: { upload_id: ticket.upload_id, version },
    headers: idempotencyKey(),
  });
}

/** Giới hạn thật do server báo trong phản hồi presign. */
export function assertWithinServerLimit(ticket: { max_bytes?: number }, file: File): void {
  if (typeof ticket.max_bytes === "number" && file.size > ticket.max_bytes) {
    throw new ImageTooLargeError(ticket.max_bytes);
  }
}
