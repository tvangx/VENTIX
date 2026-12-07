import type { ReactNode } from "react";
import { CircleAlert, CircleCheck, Info, TriangleAlert, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

// Khối báo lỗi / cảnh báo / thông tin: lỗi nền đỏ nhạt, vạch và icon đỏ; cảnh báo nền vàng nhạt, vạch
// và icon vàng hổ phách; thông tin xám; thành công xanh.

export type AlertTone = "error" | "warning" | "info" | "success";

const TONES: Record<AlertTone, { icon: LucideIcon; className: string }> = {
  error: {
    icon: CircleAlert,
    className:
      "border-l-[6px] border-destructive bg-destructive-soft text-foreground [&_svg]:text-destructive",
  },
  warning: {
    icon: TriangleAlert,
    className: "border-l-[6px] border-warning bg-warning-soft text-foreground [&_svg]:text-warning",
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
        "flex w-full max-w-full items-start gap-3 rounded-[0.875rem] px-4 py-3 text-left text-[0.9375rem] leading-snug",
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
