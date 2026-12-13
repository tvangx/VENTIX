import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { CalendarDays, MapPin, Search, X } from "lucide-react";
import { Highlight } from "@/components/search/search-box";
import { FieldError } from "@/components/ui/field-error";
import { MIN_CHARS, useEventSuggestions } from "@/lib/catalog/suggestions";
import { formatDayMonth } from "@/lib/catalog/format";
import { normalize } from "@/lib/catalog/provinces";
import type { EventRef } from "@/lib/catalog/sale";

/** Một gợi ý: sự kiện catalog có địa điểm, sự kiện từ nguồn khác có thể không có. */
type Option = EventRef & { venue_name?: string };
import { cn } from "@/lib/utils";

// Chọn một sự kiện bằng cách gõ tên: catalog tìm phía server nên bao nhiêu sự kiện cũng chọn được
// (lọc merch, hoàn tiền cả sự kiện). Combobox ARIA 1.2 giống ô tìm kiếm ở đầu trang.

const MAX_OPTIONS = 8;

export function EventPicker({
  selected,
  onChange,
  label = "Sự kiện",
  inputLabel = "Lọc theo sự kiện",
  hint = "Chọn một sự kiện để xem toàn bộ merch của sự kiện đó.",
  error,
  extraEvents = [],
}: {
  selected: EventRef | null;
  onChange: (event: EventRef | null) => void;
  label?: string;
  /** Tên của ô gõ cho trình đọc màn hình. */
  inputLabel?: string;
  /** Dòng gợi ý cuối danh sách khi có kết quả. */
  hint?: string;
  error?: string;
  /**
   * Sự kiện ngoài catalog công khai (ví dụ đã kết thúc / đã hủy, lấy từ finance), lọc theo tên ở trình
   * duyệt rồi gộp với kết quả tìm của catalog.
   */
  extraEvents?: readonly EventRef[];
}) {
  const [value, setValue] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const rootRef = useRef<HTMLDivElement>(null);
  const id = useId();
  const listId = `${id}-list`;
  const suggestions = useEventSuggestions(value, MAX_OPTIONS);
  const term = value.trim();
  const needle = normalize(term);
  const items: Option[] =
    term.length >= MIN_CHARS
      ? [
          ...new Map(
            [
              ...(suggestions.data ?? []),
              ...extraEvents.filter((event) => normalize(event.title).includes(needle)),
            ].map((event) => [event.id, event as Option]),
          ).values(),
        ].slice(0, MAX_OPTIONS)
      : [];
  const showList = open && term.length >= MIN_CHARS;

  useEffect(() => {
    if (!showList) return;
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [showList]);

  const pick = (card: Option) => {
    onChange({ id: card.id, title: card.title, start_at: card.start_at });
    setValue("");
    setOpen(false);
    setActive(-1);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" && items.length > 0) {
      event.preventDefault();
      setOpen(true);
      setActive((i) => (i + 1) % items.length);
    } else if (event.key === "ArrowUp" && items.length > 0) {
      event.preventDefault();
      setActive((i) => (i <= 0 ? items.length - 1 : i - 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      const chosen = items[active >= 0 ? active : 0];
      if (chosen && showList) pick(chosen);
    } else if (event.key === "Escape") {
      setOpen(false);
      setActive(-1);
    }
  };

  return (
    <div ref={rootRef} className="relative flex w-full max-w-xl flex-col gap-2">
      <span className="text-sm font-bold tracking-[0.08em] text-muted-foreground uppercase">
        {label}
      </span>
      {selected ? (
        <span className="inline-flex w-fit max-w-full items-center gap-2 rounded-full bg-primary py-1.5 pr-1.5 pl-4 text-[0.9375rem] font-bold text-primary-foreground">
          <span className="truncate">
            {formatDayMonth(selected.start_at)} · {selected.title}
          </span>
          <button
            type="button"
            aria-label="Bỏ chọn sự kiện"
            onClick={() => onChange(null)}
            className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full outline-none hover:bg-primary-foreground/15 focus-visible:ring-[3px] focus-visible:ring-primary-foreground/70"
          >
            <X aria-hidden="true" className="size-4" />
          </button>
        </span>
      ) : null}
      <label className="relative block">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <input
          type="search"
          role="combobox"
          aria-label={inputLabel}
          aria-invalid={error ? true : undefined}
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={showList && active >= 0 ? `${id}-opt-${active}` : undefined}
          autoComplete="off"
          maxLength={100}
          placeholder={selected ? "Đổi sang sự kiện khác…" : "Gõ tên sự kiện hoặc địa điểm…"}
          value={value}
          onChange={(event) => {
            setValue(event.target.value);
            setOpen(true);
            setActive(-1);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          className="h-11 w-full rounded-full border-2 border-foreground/15 bg-field pr-4 pl-10 text-base outline-none transition-colors placeholder:text-muted-foreground hover:border-emphasis focus-visible:border-emphasis focus-visible:ring-4 focus-visible:ring-ring/40 aria-invalid:border-destructive"
        />
      </label>
      {error ? <FieldError>{error}</FieldError> : null}

      <div
        hidden={!showList}
        className="absolute inset-x-0 top-[calc(100%+0.5rem)] z-40 animate-[pop-in_140ms_ease-out] overflow-hidden rounded-[1.25rem] border-2 border-foreground/10 bg-card text-card-foreground shadow-[0_24px_60px_-20px_rgb(0_0_0/0.45)] motion-reduce:animate-none"
      >
        <ul id={listId} role="listbox" aria-label="Sự kiện khớp" className="m-0 list-none p-1.5">
          {items.map((card, i) => (
            <li
              key={card.id}
              id={`${id}-opt-${i}`}
              role="option"
              aria-selected={i === active}
              onPointerEnter={() => setActive(i)}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => pick(card)}
              className={cn(
                "flex cursor-pointer flex-col rounded-[0.875rem] px-3 py-2.5 transition-colors",
                i === active ? "bg-accent text-accent-foreground" : "hover:bg-accent",
              )}
            >
              <b className="truncate leading-snug">
                <Highlight text={card.title} term={term} />
              </b>
              <span className="flex gap-3 text-sm text-muted-foreground">
                <span className="inline-flex shrink-0 items-center gap-1">
                  <CalendarDays aria-hidden="true" className="size-3.5" />
                  {formatDayMonth(card.start_at)}
                </span>
                {card.venue_name ? (
                  <span className="inline-flex min-w-0 items-center gap-1">
                    <MapPin aria-hidden="true" className="size-3.5 shrink-0" />
                    <span className="truncate">
                      <Highlight text={card.venue_name} term={term} />
                    </span>
                  </span>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
        <p
          aria-live="polite"
          className="m-0 border-t border-foreground/10 px-5 py-3 text-sm text-muted-foreground"
        >
          {suggestions.isFetching && items.length === 0
            ? "Đang tìm…"
            : items.length === 0
              ? `Không có sự kiện khớp “${term}”.`
              : hint}
        </p>
      </div>
    </div>
  );
}
