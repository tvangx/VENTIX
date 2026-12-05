import { randomUUID } from "node:crypto";

/** Cạnh dài tối đa của ảnh nền sơ đồ (px): sơ đồ cần chi tiết hơn banner (1920). */
export const SEAT_MAP_IMAGE_MAX_EDGE = 4096;

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
/** Khóa công khai hợp lệ của ảnh nền, không ràng buộc sự kiện (dùng khi chỉ kiểm hình thức). */
export const SEAT_MAP_IMAGE_KEY = new RegExp(`^public/seat-maps/${UUID}/${UUID}\\.webp$`);

/** Khóa staging không công khai; upload_id do server sinh, client không chọn đường dẫn. */
export function seatMapStagingKey(eventId: string, uploadId: string): string {
  return `staging/seat-maps/${eventId.toLowerCase()}/${uploadId.toLowerCase()}`;
}

/** Khóa công khai bất biến cho một lần confirm; tên chứa UUID nên cache dài hạn là an toàn. */
export function newSeatMapImageKey(eventId: string): string {
  return `public/seat-maps/${eventId.toLowerCase()}/${randomUUID()}.webp`;
}

/** Khóa thuộc đúng sự kiện này: chặn trỏ nền vào ảnh (và xóa ảnh) của sự kiện/tenant khác. */
export function isSeatMapImageKeyOf(eventId: string, key: string): boolean {
  return (
    SEAT_MAP_IMAGE_KEY.test(key) && key.startsWith(`public/seat-maps/${eventId.toLowerCase()}/`)
  );
}
