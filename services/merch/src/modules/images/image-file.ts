import { randomUUID } from "node:crypto";

export const IMAGE_CONTENT_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type ImageContentType = (typeof IMAGE_CONTENT_TYPES)[number];

/** Số byte đầu cần đọc để nhận dạng định dạng (WebP cần 12). */
export const IMAGE_SNIFF_BYTES = 12;

/** Cạnh dài tối đa của ảnh và thumbnail sau khi xử lý (px). */
export const IMAGE_MAX_EDGE = 1920;
export const THUMBNAIL_MAX_EDGE = 480;

const PNG_MAGIC = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const JPEG_MAGIC = Buffer.from([255, 216, 255]);
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const PUBLIC_IMAGE = new RegExp(`^public/products/${UUID}/${UUID}\\.webp$`);

export function isImageContentType(value: string): value is ImageContentType {
  return (IMAGE_CONTENT_TYPES as readonly string[]).includes(value);
}

/** Khóa staging không công khai; upload_id do server sinh, client không chọn đường dẫn. */
export function stagingKey(productId: string, uploadId: string): string {
  return `staging/products/${productId.toLowerCase()}/${uploadId.toLowerCase()}`;
}

/** Cặp khóa công khai (ảnh + thumbnail) cho một lần confirm. */
export function newPublicImageKeys(productId: string): { image: string; thumbnail: string } {
  const base = `public/products/${productId.toLowerCase()}/${randomUUID()}`;
  return { image: `${base}.webp`, thumbnail: `${base}_thumb.webp` };
}

/** Khóa thumbnail của ảnh do hệ thống sinh; `null` khi chưa có ảnh. */
export function thumbnailKeyFor(imageKey: string | null): string | null {
  return imageKey && PUBLIC_IMAGE.test(imageKey)
    ? imageKey.replace(/\.webp$/, "_thumb.webp")
    : null;
}

/** Kiểm tra byte đầu file khớp định dạng khai báo. */
export function matchesMagicBytes(contentType: ImageContentType, head: Buffer): boolean {
  switch (contentType) {
    case "image/png":
      return (
        head.length >= PNG_MAGIC.length && head.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC)
      );
    case "image/jpeg":
      return (
        head.length >= JPEG_MAGIC.length && head.subarray(0, JPEG_MAGIC.length).equals(JPEG_MAGIC)
      );
    case "image/webp":
      return (
        head.length >= IMAGE_SNIFF_BYTES &&
        head.subarray(0, 4).toString("latin1") === "RIFF" &&
        head.subarray(8, 12).toString("latin1") === "WEBP"
      );
  }
}

/** Ghép URL công khai từ gốc cấu hình và khóa object. Chỉ khóa `public/` mới công khai. */
export function publicAssetUrl(baseUrl: string | undefined, key: string | null): string | null {
  if (!baseUrl || !key?.startsWith("public/")) return null;
  const base = baseUrl.replace(/\/+$/, "");
  return `${base}/${key.split("/").map(encodeURIComponent).join("/")}`;
}
