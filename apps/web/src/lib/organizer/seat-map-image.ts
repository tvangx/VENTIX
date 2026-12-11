import type { SeatMapBackground, SeatMapCanvasSize } from "@/lib/seatmap/layout";
import { newUuid } from "@/lib/uuid";
import { assertWithinServerLimit, putFile } from "./banner-upload";
import { organizerApi } from "./tenant";

// Ảnh nền sơ đồ ghế (#106 phần 3): presign → PUT thẳng MinIO → confirm. Server chuyển ảnh sang WebP
// (tối đa 4096px) và trả `image_key` để gắn vào `layout.background`.

export const SEAT_MAP_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
type ImageType = (typeof SEAT_MAP_IMAGE_TYPES)[number];

const isImageType = (type: string): type is ImageType =>
  (SEAT_MAP_IMAGE_TYPES as readonly string[]).includes(type);

const key = () => ({ "Idempotency-Key": newUuid() });

/**
 * Địa chỉ công khai của ảnh nền đã lưu. Ưu tiên URL server đã trả (`background_url` của sơ đồ,
 * `image_url` sau khi tải lên); chỉ khi thiếu mới dựng từ `VITE_PUBLIC_ASSET_BASE_URL` (nếu có cấu hình).
 * Không còn mặc định `localhost:9000` vì trên môi trường thật nó trỏ nhầm về máy người dùng.
 */
export function seatMapImageUrl(imageKey: string, serverUrl?: string | null): string {
  if (serverUrl) return serverUrl;
  const base = import.meta.env.VITE_PUBLIC_ASSET_BASE_URL;
  return base ? `${base.replace(/\/+$/, "")}/${imageKey}` : "";
}

export async function uploadSeatMapImage(eventId: string, file: File) {
  if (!isImageType(file.type)) throw new Error(`Loại ảnh không hỗ trợ: ${file.type}`);
  const ticket = await organizerApi.post("/v1/organizer/events/{eventId}/seat-map-image/presign", {
    path: { eventId },
    body: { content_type: file.type, size_bytes: file.size },
    headers: key(),
  });
  assertWithinServerLimit(ticket, file);
  await putFile(ticket, file);
  return organizerApi.post("/v1/organizer/events/{eventId}/seat-map-image/confirm", {
    path: { eventId },
    body: { upload_id: ticket.upload_id },
    headers: key(),
  });
}

/**
 * Vị trí ảnh trong canvas, giống cách trình kéo thả vẽ ảnh: thu vừa canvas, giữ tỉ lệ, đặt giữa.
 * Làm tròn 2 chữ số để lưu gọn và so sánh được với bản đã lưu.
 */
export function backgroundPlacement(
  imageKey: string,
  image: { width: number; height: number },
  canvas: SeatMapCanvasSize,
  opacity: number,
): SeatMapBackground {
  const round = (n: number) => Math.round(n * 100) / 100;
  const fit = Math.min(canvas.width / image.width, canvas.height / image.height);
  const width = image.width * fit;
  const height = image.height * fit;
  return {
    image_key: imageKey,
    x: round((canvas.width - width) / 2),
    y: round((canvas.height - height) / 2),
    width: round(width),
    height: round(height),
    opacity: round(opacity),
  };
}
