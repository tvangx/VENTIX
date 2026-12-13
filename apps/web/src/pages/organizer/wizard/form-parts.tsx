import type { ReactNode } from "react";
import { Alert } from "@/components/ui/alert";

// Phần riêng của wizard. Ô nhập dùng chung nằm ở components/ui/form-fields.

/** Thông báo lỗi chung của một bước (lỗi API). */
export function FormAlert({ message }: { message: string | null }) {
  if (!message) return null;
  return <Alert>{message}</Alert>;
}

/** Tiêu đề bước. */
export function StepHeading({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <h2 className="m-0 text-3xl font-extrabold tracking-[-0.04em] md:text-4xl">{title}</h2>
      {children ? <p className="m-0 max-w-[60ch] text-base leading-relaxed">{children}</p> : null}
    </div>
  );
}
