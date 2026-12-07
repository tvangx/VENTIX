import { useRef, useState, type PointerEvent, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Thanh chuyển giữa các mục (vé cùng nhóm, sự kiện nổi bật): nút trước, chấm chọn, số thứ tự, nút
 * sau, gói trong một viên bo tròn. Dùng trên nền sân khấu (tối).
 */
export function CarouselNav({
  count,
  current,
  onChange,
  itemLabel,
  prevLabel,
  nextLabel,
  dotLabel,
  showCounter = false,
  loop = false,
  className,
}: {
  count: number;
  current: number;
  onChange: (index: number) => void;
  /** Ví dụ "Vé" → "Vé 2 / 4". */
  itemLabel?: string;
  prevLabel: string;
  nextLabel: string;
  dotLabel: (index: number) => string;
  showCounter?: boolean;
  /** Đi vòng: từ mục cuối bấm sau về mục đầu. */
  loop?: boolean;
  className?: string;
}) {
  const atStart = !loop && current === 0;
  const atEnd = !loop && current === count - 1;
  const step = (delta: 1 | -1) => onChange((current + delta + count) % count);
  const arrow =
    "inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full border border-stage-foreground/20 bg-stage-foreground/5 text-stage-foreground outline-none transition-[background-color,border-color,transform,opacity] duration-200 hover:border-stage-emphasis hover:bg-stage-emphasis hover:text-stage active:scale-90 focus-visible:ring-[3px] focus-visible:ring-stage-emphasis/60 disabled:cursor-default disabled:opacity-35 disabled:hover:border-stage-foreground/20 disabled:hover:bg-stage-foreground/5 disabled:hover:text-stage-foreground disabled:active:scale-100";
  return (
    <div
      className={cn(
        "mx-auto inline-flex items-center gap-3 rounded-full border border-stage-foreground/12 bg-stage-foreground/[0.06] p-1.5 backdrop-blur-sm",
        className,
      )}
    >
      <button
        type="button"
        aria-label={prevLabel}
        disabled={atStart}
        onClick={() => step(-1)}
        className={arrow}
      >
        <ChevronLeft
          aria-hidden="true"
          strokeWidth={2.25}
          className="size-[1.125rem] -translate-x-px"
        />
      </button>
      <div className="flex items-center gap-1.5">
        {Array.from({ length: count }, (_, i) => (
          <button
            key={i}
            type="button"
            aria-label={dotLabel(i)}
            aria-current={i === current ? "true" : undefined}
            onClick={() => onChange(i)}
            className="group flex h-6 cursor-pointer items-center rounded-full px-0.5 outline-none focus-visible:ring-[3px] focus-visible:ring-stage-emphasis/60"
          >
            <span
              className={cn(
                "block h-1.5 rounded-full transition-all duration-300",
                i === current
                  ? "w-6 bg-stage-emphasis"
                  : "w-1.5 bg-stage-foreground/35 group-hover:bg-stage-foreground/70",
              )}
            />
          </button>
        ))}
      </div>
      {showCounter ? (
        <span
          aria-live="polite"
          className="min-w-[7ch] text-center text-sm font-bold tabular-nums text-stage-foreground/85"
        >
          {itemLabel ? `${itemLabel} ` : ""}
          {current + 1} / {count}
        </span>
      ) : null}
      <button
        type="button"
        aria-label={nextLabel}
        disabled={atEnd}
        onClick={() => step(1)}
        className={arrow}
      >
        <ChevronRight
          aria-hidden="true"
          strokeWidth={2.25}
          className="size-[1.125rem] translate-x-px"
        />
      </button>
    </div>
  );
}

const SWIPE_RATIO = 0.18;

/**
 * Các mục xếp thành một hàng ngang, cả hàng trượt tới mục đang chọn. Trên màn cảm ứng vuốt ngang để
 * chuyển (hàng chạy theo ngón tay, thả ra thì trượt tới mục kế bên); chuột dùng nút và chấm chọn.
 * Mục khuất bị ẩn khỏi trình đọc màn hình và không nhận focus (`inert`).
 */
export function SlideTrack({
  current,
  onChange,
  onDragging,
  children,
  className,
  viewportClassName,
}: {
  current: number;
  /** Có thì vuốt được. */
  onChange?: (index: number) => void;
  /** Báo đang kéo (để dừng tự chạy). */
  onDragging?: (dragging: boolean) => void;
  children: readonly ReactNode[];
  className?: string;
  /** Thêm đệm cho khung nhìn khi mục có bóng đổ, xoay nghiêng tràn ra ngoài. */
  viewportClassName?: string;
}) {
  const count = children.length;
  const [dx, setDx] = useState(0);
  const drag = useRef<{ id: number; x: number; y: number; on: boolean; moved: boolean } | null>(
    null,
  );
  const swipeable = Boolean(onChange) && count > 1;

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!swipeable || e.pointerType === "mouse") return;
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, on: false, moved: false };
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const mx = e.clientX - d.x;
    const my = e.clientY - d.y;
    if (!d.on) {
      if (Math.abs(mx) < 8 && Math.abs(my) < 8) return;
      // Kéo dọc là cuộn trang.
      if (Math.abs(my) > Math.abs(mx)) {
        drag.current = null;
        return;
      }
      d.on = true;
      e.currentTarget.setPointerCapture?.(e.pointerId);
      onDragging?.(true);
    }
    d.moved = true;
    // Ở hai đầu thì kéo nặng tay hơn.
    const edge = (current === 0 && mx > 0) || (current === count - 1 && mx < 0);
    setDx(edge ? mx / 3 : mx);
  };
  const onPointerEnd = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const width = e.currentTarget.clientWidth || 1;
    if (d.on) {
      onDragging?.(false);
      if (dx <= -width * SWIPE_RATIO && current < count - 1) onChange?.(current + 1);
      else if (dx >= width * SWIPE_RATIO && current > 0) onChange?.(current - 1);
    }
    setDx(0);
    // Giữ lại để chặn cú bấm ngay sau khi vuốt (không mở link).
    window.setTimeout(() => {
      if (drag.current === d) drag.current = null;
    }, 0);
  };

  return (
    <div
      className={cn("overflow-hidden", swipeable && "touch-pan-y", viewportClassName)}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onClickCapture={(e) => {
        if (drag.current?.moved) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
    >
      <div
        className={cn(
          "flex items-start motion-reduce:transition-none",
          dx === 0 && "transition-transform duration-500 ease-[cubic-bezier(0.22,0.61,0.36,1)]",
          className,
        )}
        style={{ transform: `translateX(calc(${-current * 100}% + ${dx}px))` }}
      >
        {children.map((child, i) => (
          <div
            key={i}
            aria-hidden={i === current ? undefined : true}
            ref={(node) => node?.toggleAttribute("inert", i !== current)}
            className="w-full shrink-0"
          >
            {child}
          </div>
        ))}
      </div>
    </div>
  );
}
