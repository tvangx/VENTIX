import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Số dòng mỗi trang người dùng chọn được. */
export const PAGE_SIZES = [10, 20, 50] as const;
export type PageSize = (typeof PAGE_SIZES)[number];
export const DEFAULT_PAGE_SIZE: PageSize = 20;

export function toPageSize(value: string | number | null | undefined): PageSize {
  const n = Number(value);
  return (PAGE_SIZES as readonly number[]).includes(n) ? (n as PageSize) : DEFAULT_PAGE_SIZE;
}

/** Các số trang hiện ra: luôn có trang đầu, trang cuối và hai trang quanh trang hiện tại. */
function pageNumbers(page: number, total: number): (number | "gap")[] {
  const wanted = new Set([1, total, page - 1, page, page + 1].filter((p) => p >= 1 && p <= total));
  const sorted = [...wanted].sort((a, b) => a - b);
  const out: (number | "gap")[] = [];
  sorted.forEach((p, i) => {
    const prev = sorted[i - 1];
    if (prev !== undefined && p - prev > 1) out.push("gap");
    out.push(p);
  });
  return out;
}

/**
 * Thanh phân trang: chọn số dòng mỗi trang (10/20/50) và chuyển trang. Biết tổng số trang
 * (`totalPages`) thì hiện số trang để bấm; không biết (phân trang cursor) thì chỉ có trước/sau.
 */
export function Pagination({
  page,
  pageSize,
  onPageChange,
  onPageSizeChange,
  totalPages,
  hasNext,
  busy = false,
  label = "Phân trang",
  className,
}: {
  /** Trang hiện tại, tính từ 1. */
  page: number;
  pageSize: PageSize;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: PageSize) => void;
  totalPages?: number;
  /** Dùng khi không biết tổng số trang. */
  hasNext?: boolean;
  busy?: boolean;
  label?: string;
  className?: string;
}) {
  const canNext = totalPages !== undefined ? page < totalPages : Boolean(hasNext);
  return (
    <nav
      aria-label={label}
      className={cn("flex flex-wrap items-center justify-between gap-3 text-sm", className)}
    >
      <label className="flex items-center gap-2 font-semibold">
        Mỗi trang
        <select
          value={pageSize}
          onChange={(event) => onPageSizeChange(toPageSize(event.target.value))}
          className="h-10 min-w-[5rem] rounded-full border-2 border-foreground/15 bg-card px-3 text-sm font-semibold outline-none hover:border-emphasis focus-visible:border-emphasis focus-visible:ring-4 focus-visible:ring-ring/40"
        >
          {PAGE_SIZES.map((size) => (
            <option key={size} value={size}>
              {size}
            </option>
          ))}
        </select>
      </label>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-10 px-3"
          disabled={busy || page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          <ChevronLeft aria-hidden="true" />
          Trước
        </Button>
        {totalPages !== undefined ? (
          pageNumbers(page, totalPages).map((p, i) =>
            p === "gap" ? (
              <span key={`gap-${i}`} aria-hidden="true" className="px-1 text-muted-foreground">
                …
              </span>
            ) : (
              <Button
                key={p}
                type="button"
                variant={p === page ? "default" : "ghost"}
                size="sm"
                className="h-10 min-w-10 px-3"
                aria-label={`Trang ${p}`}
                aria-current={p === page ? "page" : undefined}
                disabled={busy && p !== page}
                onClick={() => onPageChange(p)}
              >
                {p}
              </Button>
            ),
          )
        ) : (
          <span aria-live="polite" className="px-2 font-semibold">
            Trang {page}
          </span>
        )}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-10 px-3"
          disabled={busy || !canNext}
          onClick={() => onPageChange(page + 1)}
        >
          Sau
          <ChevronRight aria-hidden="true" />
        </Button>
      </div>
    </nav>
  );
}
