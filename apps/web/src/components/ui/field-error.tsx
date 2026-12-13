import type { ReactNode } from "react";
import { CircleAlert } from "lucide-react";

/**
 * Lỗi kiểm tra dữ liệu của một ô: chữ đỏ ngay dưới ô, gắn với ô qua id (aria-describedby). Mọi lỗi
 * nhập liệu dùng component này; `Alert` chỉ dành cho lỗi từ server hoặc lỗi của cả khối.
 */
export function FieldError({ id, children }: { id?: string; children?: ReactNode }) {
  if (!children) return null;
  return (
    <p id={id} className="m-0 flex items-start gap-1.5 text-sm font-bold text-destructive">
      <CircleAlert aria-hidden="true" className="mt-px size-4 shrink-0" strokeWidth={2.6} />
      <span>{children}</span>
    </p>
  );
}
