import { useState, type ImgHTMLAttributes, type ReactNode } from "react";

/** Ảnh trang trí; chưa có ảnh hoặc tải lỗi thì hiện `fallback` thay cho biểu tượng ảnh vỡ. */
export function Image({
  src,
  fallback = null,
  ...props
}: Omit<ImgHTMLAttributes<HTMLImageElement>, "src"> & {
  src: string | null | undefined;
  fallback?: ReactNode;
}) {
  const [failedSrc, setFailedSrc] = useState<string>();
  if (!src || src === failedSrc) return <>{fallback}</>;
  return <img alt="" {...props} src={src} onError={() => setFailedSrc(src)} />;
}
