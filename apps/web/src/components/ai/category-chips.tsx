import { Sparkles } from "lucide-react";
import { useCategories } from "@/lib/ai/queries";
import { cn } from "@/lib/utils";
import { AiBoundary } from "./ai-boundary";

/**
 * Chip lọc theo thể loại do ai-service suy ra (UC-06, AI-09). Chỉ hiện thể loại đang có sự kiện;
 * AI lỗi, chậm hoặc chưa có thể loại nào thì không hiện gì, các bộ lọc khác vẫn dùng bình thường.
 * Bấm lại chip đang chọn để bỏ lọc.
 */
function CategoryChipsInner({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (category: string | null) => void;
}) {
  const categories = useCategories();
  const shown = (categories.data ?? []).filter((c) => c.event_count > 0 || c.slug === value);
  if (!categories.isSuccess || shown.length === 0) return null;
  return (
    <div className="flex flex-col gap-2.5">
      <span className="inline-flex items-center gap-1.5 text-sm font-bold tracking-[0.08em] text-muted-foreground uppercase">
        <Sparkles aria-hidden="true" className="size-4" />
        Thể loại (AI tự phân loại)
      </span>
      <div role="group" aria-label="Thể loại" className="flex flex-wrap gap-2.5">
        {shown.map((category) => {
          const active = category.slug === value;
          return (
            <button
              key={category.slug}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(active ? null : category.slug)}
              className={cn(
                "inline-flex h-11 cursor-pointer items-center gap-2 rounded-full border-2 px-4 font-bold outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/60",
                active
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-foreground/12 bg-card text-card-foreground hover:border-primary",
              )}
            >
              {category.name}
              <span className="text-sm opacity-75">{category.event_count}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function CategoryChips(props: {
  value: string | null;
  onChange: (category: string | null) => void;
}) {
  return (
    <AiBoundary>
      <CategoryChipsInner {...props} />
    </AiBoundary>
  );
}
