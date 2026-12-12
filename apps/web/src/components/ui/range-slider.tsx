import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

type Range = readonly [number, number];

const THUMB =
  "pointer-events-none absolute inset-0 m-0 h-full w-full cursor-pointer appearance-none bg-transparent outline-none " +
  "[&::-webkit-slider-thumb]:pointer-events-auto [&::-webkit-slider-thumb]:size-7 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-4 [&::-webkit-slider-thumb]:border-solid [&::-webkit-slider-thumb]:border-card [&::-webkit-slider-thumb]:bg-primary [&::-webkit-slider-thumb]:shadow-[0_0_0_2px_var(--foreground)] " +
  "[&::-moz-range-thumb]:pointer-events-auto [&::-moz-range-thumb]:box-border [&::-moz-range-thumb]:size-7 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-4 [&::-moz-range-thumb]:border-solid [&::-moz-range-thumb]:border-card [&::-moz-range-thumb]:bg-primary [&::-moz-range-thumb]:shadow-[0_0_0_2px_var(--foreground)] " +
  "focus-visible:[&::-webkit-slider-thumb]:shadow-[0_0_0_4px_var(--ring)] focus-visible:[&::-moz-range-thumb]:shadow-[0_0_0_4px_var(--ring)]";

/**
 * Thanh kéo hai đầu (thấp nhất, cao nhất) từ hai `<input type="range">` chồng nhau nên dùng được bằng
 * chuột, cảm ứng và bàn phím. `onCommit` chỉ gọi khi thả tay; trong lúc kéo chỉ đổi số hiển thị.
 */
export function RangeSlider({
  value,
  max,
  step,
  labels,
  format,
  onCommit,
}: {
  value: Range;
  max: number;
  step: number;
  labels: readonly [string, string];
  format: (value: number, end: 0 | 1) => string;
  onCommit: (value: Range) => void;
}) {
  // Giữ vị trí vừa kéo tới khi `value` từ ngoài đổi, để nút không giật về chỗ cũ trong lúc chờ cập nhật.
  const basis = value.join("-");
  const [dragged, setDragged] = useState<{ basis: string; range: Range } | null>(null);
  const shown = dragged?.basis === basis ? dragged.range : value;
  const inputs = useRef<(HTMLInputElement | null)[]>([]);

  const next = (end: 0 | 1, raw: string): Range =>
    end === 0
      ? [Math.min(Number(raw), shown[1] - step), shown[1]]
      : [shown[0], Math.max(Number(raw), shown[0] + step)];

  // Sự kiện `change` gốc chỉ bắn khi thả tay (React gộp `onChange` với `input` nên không dùng được).
  const commit = useRef<(end: 0 | 1, raw: string) => void>(() => undefined);
  useEffect(() => {
    commit.current = (end, raw) => {
      const range = next(end, raw);
      setDragged({ basis, range });
      onCommit(range);
    };
  });
  useEffect(() => {
    const abort = new AbortController();
    inputs.current.forEach((input, end) =>
      input?.addEventListener("change", () => commit.current(end as 0 | 1, input.value), {
        signal: abort.signal,
      }),
    );
    return () => abort.abort();
  }, []);

  const percent = (n: number) => (n / max) * 100;
  return (
    <div className="flex max-w-xl flex-col gap-3">
      <div className="flex items-baseline justify-between gap-4 text-lg font-extrabold">
        {shown.map((n, end) => (
          <span key={end}>{format(n, end as 0 | 1)}</span>
        ))}
      </div>
      <div className="relative h-11">
        <div className="absolute inset-x-0 top-1/2 h-2 -translate-y-1/2 rounded-full bg-foreground/15" />
        <div
          className="absolute top-1/2 h-2 -translate-y-1/2 rounded-full bg-primary"
          style={{ left: `${percent(shown[0])}%`, right: `${100 - percent(shown[1])}%` }}
        />
        {([0, 1] as const).map((end) => (
          <input
            key={end}
            ref={(element) => {
              inputs.current[end] = element;
            }}
            type="range"
            min={0}
            max={max}
            step={step}
            value={shown[end]}
            aria-label={labels[end]}
            aria-valuetext={format(shown[end], end)}
            onInput={(event) => setDragged({ basis, range: next(end, event.currentTarget.value) })}
            onChange={() => undefined}
            // Hai nút dồn về cuối thanh thì nút "thấp nhất" phải nằm trên mới kéo lại được.
            className={cn(THUMB, end === 0 && shown[0] > max / 2 && "z-10")}
          />
        ))}
      </div>
    </div>
  );
}
