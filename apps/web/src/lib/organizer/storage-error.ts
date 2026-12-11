/** Lỗi ở bước PUT ảnh lên kho ảnh (MinIO/S3), tách khỏi lỗi của API để báo đúng chỗ hỏng. */
export class StorageUploadError extends Error {
  constructor(
    message = "Không tải được ảnh lên kho ảnh. Thử lại sau.",
    readonly status?: number,
  ) {
    super(message);
    this.name = "StorageUploadError";
  }
}

/** Ảnh lớn hơn giới hạn máy chủ báo ở bước presign. */
export class ImageTooLargeError extends Error {
  constructor(readonly maxBytes: number) {
    super(`Ảnh vượt giới hạn ${formatMb(maxBytes)} của máy chủ. Chọn ảnh nhỏ hơn.`);
    this.name = "ImageTooLargeError";
  }
}

export const formatMb = (bytes: number) => `${Math.round((bytes / 1024 / 1024) * 10) / 10} MB`;
