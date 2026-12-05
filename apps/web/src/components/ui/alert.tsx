import type { ReactNode } from "react";
import { CircleAlert, CircleCheck, Info, TriangleAlert, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

// Khối báo lỗi / cảnh báo / thông tin. Bảng màu chỉ có xanh lá + xám (V-105 bản 79) nên lỗi không
// dùng màu đỏ: lỗi là khối mực đảo màu (nền đậm, chữ sáng) kèm icon, khác hẳn chữ thường; cảnh báo
// là nền xanh nhạt với vạch xanh đậm bên trái và icon tam giác.

export type AlertTone = "error" | "warning" | "info" | "success";

const TONES: Record<AlertTone, { icon: LucideIcon; className: string }> = {
  error: {
    icon: CircleAlert,
    className: "bg-secondary text-secondary-foreground shadow-[0_10px_30px_-18px_rgb(0_0_0/0.6)]",
  },
  warning: {
    icon: TriangleAlert,
    className:
      "border-l-[6px] border-emphasis bg-accent text-accent-foreground [&_svg]:text-emphasis",
  },
  info: {
    icon: Info,
    className: "border-l-[6px] border-muted-foreground bg-field text-foreground",
  },
  success: {
    icon: CircleCheck,
    className: "bg-tier-1 text-tier-1-foreground",
  },
};

export function Alert({
  tone = "error",
  title,
  children,
  action,
  role,
  className,
}: {
  tone?: AlertTone;
  /** Dòng đậm phía trên; mặc định không có. */
  title?: ReactNode;
  children?: ReactNode;
  /** Nút đi kèm (ví dụ "Thử lại"), nằm bên phải hoặc xuống dòng khi hẹp. */
  action?: ReactNode;
  /** Mặc định `alert` cho lỗi/cảnh báo, `status` cho thông tin/thành công. */
  role?: "alert" | "status" | "note";
  className?: string;
}) {
  const { icon: Icon, className: toneClass } = TONES[tone];
  return (
    <div
      role={role ?? (tone === "error" || tone === "warning" ? "alert" : "status")}
      className={cn(
        "flex w-full max-w-full items-start gap-3 rounded-[14px] px-4 py-3 text-left text-[15px] leading-snug",
        toneClass,
        className,
      )}
    >
      <Icon aria-hidden="true" className="mt-px size-5 shrink-0" strokeWidth={2.4} />
      <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          {title ? <b className="text-base">{title}</b> : null}
          {children ? (
            <span className={cn("break-words", !title && "font-bold")}>{children}</span>
          ) : null}
        </div>
        {action}
      </div>
    </div>
  );
}

/** Lỗi dưới một ô nhập: icon + chữ đậm, gắn với ô qua id. */
export function FieldError({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <p id={id} className="m-0 flex items-start gap-1.5 text-sm font-bold text-destructive">
      <CircleAlert aria-hidden="true" className="mt-px size-4 shrink-0" strokeWidth={2.6} />
      <span>{children}</span>
    </p>
  );
}
