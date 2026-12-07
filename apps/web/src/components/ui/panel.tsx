import { useId, type ReactNode } from "react";
import { Inbox } from "lucide-react";
import { cn } from "@/lib/utils";

// Khối nội dung cho khu làm việc (hậu trường, quản trị): viền mảnh, bo góc, tiêu đề tách khỏi thân
// bằng đường kẻ để từng nhóm thông tin không trôi vào nhau.

export function Panel({
  title,
  description,
  actions,
  children,
  className,
  bodyClassName,
  as: Tag = "section",
  interactive = false,
  ...rest
}: {
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
  className?: string;
  bodyClassName?: string;
  as?: "section" | "article" | "li" | "div";
  /** Nổi lên khi rê chuột (dùng cho phần tử trong danh sách). */
  interactive?: boolean;
  "aria-label"?: string;
}) {
  // Tiêu đề làm tên của vùng (section) cho trình đọc màn hình, trừ khi đã có aria-label riêng.
  const titleId = useId();
  const named = title && !rest["aria-label"];
  return (
    <Tag
      aria-labelledby={named ? titleId : undefined}
      className={cn(
        "flex min-w-0 flex-col overflow-hidden rounded-[1.25rem] border border-foreground/12 bg-card text-card-foreground shadow-[0_14px_34px_-28px_rgb(0_0_0/0.55)]",
        interactive && "lift hover:border-emphasis/50",
        className,
      )}
      {...rest}
    >
      {title || actions ? (
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-foreground/10 px-5 py-4 md:px-6">
          <div className="flex min-w-0 flex-col gap-1">
            {title ? (
              <h2
                id={titleId}
                className="m-0 text-xl leading-tight font-extrabold tracking-[-0.02em] break-words md:text-2xl"
              >
                {title}
              </h2>
            ) : null}
            {description ? (
              <p className="m-0 text-sm text-muted-foreground">{description}</p>
            ) : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </header>
      ) : null}
      <div className={cn("flex flex-col gap-4 px-5 py-5 md:px-6", bodyClassName)}>{children}</div>
    </Tag>
  );
}

/** Bảng nhãn – giá trị: mỗi trường một ô có viền, nhãn nhỏ phía trên, giá trị đậm. */
export function InfoGrid({
  items,
  columns = 2,
  className,
}: {
  items: readonly (readonly [label: string, value: ReactNode])[];
  columns?: 2 | 3 | 4;
  className?: string;
}) {
  // @container: số cột theo bề rộng thật của khung chứa (bảng thường nằm trong Panel hẹp), không
  // theo màn hình. Mỗi ô là subgrid 2 hàng để giá trị các ô cùng hàng thẳng nhau dù nhãn dài.
  return (
    <div className={cn("@container", className)}>
      <dl
        className={cn(
          "m-0 grid gap-px overflow-hidden rounded-[0.875rem] border border-foreground/12 bg-foreground/12",
          columns >= 2 && "@min-[30rem]:grid-cols-2",
          columns >= 3 && "@min-[46rem]:grid-cols-3",
          columns === 4 && "@min-[60rem]:grid-cols-4",
        )}
      >
        {items.map(([label, value]) => (
          <div
            key={label}
            className="row-span-2 grid min-w-0 grid-rows-subgrid gap-y-1 bg-card px-4 py-3"
          >
            <dt className="text-xs font-semibold tracking-[0.06em] text-muted-foreground uppercase">
              {label}
            </dt>
            <dd className="m-0 font-bold break-words">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** Danh sách trống: khung nét đứt, icon và lời nhắn. */
export function EmptyState({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-[1.25rem] border-2 border-dashed border-foreground/20 px-6 py-10 text-center">
      <Inbox aria-hidden="true" className="size-8 text-muted-foreground" />
      <p className="m-0 text-lg font-semibold">{children}</p>
      {action}
    </div>
  );
}

/** Nhãn trạng thái dạng viên thuốc. */
export function Badge({
  tone = "neutral",
  children,
}: {
  tone?: "neutral" | "positive" | "strong" | "muted";
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full px-3 text-[0.8125rem] font-bold whitespace-nowrap",
        tone === "neutral" && "bg-accent text-accent-foreground",
        tone === "positive" && "bg-tier-1 text-tier-1-foreground",
        tone === "strong" && "bg-tier-2 text-tier-2-foreground",
        tone === "muted" && "bg-muted text-muted-foreground",
      )}
    >
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      {children}
    </span>
  );
}
