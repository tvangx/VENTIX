import { ProblemException } from "@ticketing/common";
import type { BannerStorage } from "./banner.storage";
import { isBannerContentType, matchesMagicBytes } from "./banner-file";

/**
 * Kiểm tra object staging (tồn tại, kích thước, Content-Type, magic bytes) rồi đọc nội dung.
 * Mọi ca từ chối đều xóa object để file giả mạo không nằm lại kho. Dùng chung cho banner và sơ đồ.
 */
export async function verifyStagedImage(
  storage: BannerStorage,
  maxBytes: number,
  key: string,
): Promise<Buffer> {
  const stored = await storage.inspect(key);
  if (!stored) {
    throw new ProblemException(
      "UPLOAD_NOT_FOUND",
      404,
      "Không thấy ảnh tải lên (chưa PUT, đã xác nhận hoặc đã hết hạn)",
    );
  }
  const reject = async (code: string, detail: string): Promise<never> => {
    await storage.remove(key);
    throw new ProblemException(code, 400, detail);
  };
  if (stored.size < 1) await reject("INVALID_IMAGE_CONTENT", "Ảnh rỗng");
  if (stored.size > maxBytes) await reject("IMAGE_TOO_LARGE", `Ảnh tối đa ${maxBytes} byte`);
  const declared = stored.contentType?.split(";")[0].trim().toLowerCase() ?? "";
  if (!isBannerContentType(declared)) {
    await reject("INVALID_IMAGE_TYPE", "Content-Type của ảnh không được hỗ trợ");
  } else if (!matchesMagicBytes(declared, stored.head)) {
    await reject("INVALID_IMAGE_CONTENT", "Nội dung file không đúng định dạng ảnh khai báo");
  }
  return storage.read(key);
}
