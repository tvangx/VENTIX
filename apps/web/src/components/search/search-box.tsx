import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { CalendarDays, MapPin, Search } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Image } from "@/components/ui/image";
import { eventApi } from "@/lib/api";
import { formatDayMonth } from "@/lib/catalog/format";
import { bannerSrc, type CatalogCard } from "@/lib/catalog/sale";
import { cn } from "@/lib/utils";

// Ô tìm sự kiện có gợi ý (combobox ARIA 1.2): gõ từ 2 ký tự thì sau 250ms hỏi catalog và hiện tối đa
// 5 sự kiện; mũi tên lên/xuống để chọn, Enter mở sự kiện đang chọn, không chọn gì thì tìm cả từ khóa.

const MIN_CHARS = 2;
const DEBOUNCE_MS = 250;
const MAX_SUGGESTIONS = 5;

function useDebounced(value: string, ms: number): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), ms);
    return () => window.clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

function useSuggestions(q: string) {
  const term = useDebounced(q.trim(), DEBOUNCE_MS);
  return useQuery({
    queryKey: ["catalog", "suggest", term],
    enabled: term.length >= MIN_CHARS,
    staleTime: 60_000,
    queryFn: async ({ signal }) =>
      (
        await eventApi.get("/v1/events", { query: { q: term, sort: "start_at" }, signal })
      ).items.slice(0, MAX_SUGGESTIONS),
  });
}

export function SearchBox({
  initial = "",
  onSearch,
  placeholder = "Tên sự kiện, địa điểm, thành phố…",
  maxLength = 100,
  size = "lg",
  className,
}: {
  initial?: string;
  /** Tìm cả từ khóa (Enter khi không chọn gợi ý, hoặc bấm Tìm). */
  onSearch: (q: string) => void;
  placeholder?: string;
  maxLength?: number;
  size?: "md" | "lg";
  className?: string;
}) {
  const navigate = useNavigate();
  const [value, setValue] = useState(initial);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const rootRef = useRef<HTMLFormElement>(null);
  const id = useId();
  const listId = `${id}-list`;
  const suggestions = useSuggestions(value);
  const items: CatalogCard[] = value.trim().length >= MIN_CHARS ? (suggestions.data ?? []) : [];
  const showList = open && value.trim().length >= MIN_CHARS;

  useEffect(() => {
    if (!showList) return;
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [showList]);

  const pick = (card: CatalogCard) => {
    setOpen(false);
    navigate(`/events/${card.id}`);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const chosen = active >= 0 ? items[active] : undefined;
    if (chosen && showList) return pick(chosen);
    setOpen(false);
    onSearch(value.trim());
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" && items.length > 0) {
      event.preventDefault();
      setOpen(true);
      setActive((i) => (i + 1) % items.length);
    } else if (event.key === "ArrowUp" && items.length > 0) {
      event.preventDefault();
      setActive((i) => (i <= 0 ? items.length - 1 : i - 1));
    } else if (event.key === "Escape") {
      setOpen(false);
      setActive(-1);
    }
  };

  return (
    <form
      ref={rootRef}
      role="search"
      onSubmit={submit}
      className={cn(
        "relative flex w-full items-center gap-2 rounded-full border-2 border-foreground/12 bg-card p-1.5 pl-5 text-card-foreground shadow-[0_18px_40px_-24px_rgb(0_0_0/0.5)] transition-colors focus-within:border-emphasis",
        className,
      )}
    >
      <Search aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
      <input
        type="search"
        role="combobox"
        aria-label="Tìm sự kiện"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={showList && active >= 0 ? `${id}-opt-${active}` : undefined}
        autoComplete="off"
        maxLength={maxLength}
        placeholder={placeholder}
        value={value}
        onChange={(event) => {
          setValue(event.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
        className={cn(
          "min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground",
          size === "lg" ? "h-12 text-[17px] md:h-13 md:text-lg" : "h-11 text-base",
        )}
      />
      <Button type="submit" size={size === "lg" ? "default" : "sm"}>
        Tìm
      </Button>

      <div
        hidden={!showList}
        className="absolute inset-x-0 top-[calc(100%+8px)] z-40 animate-[pop-in_140ms_ease-out] overflow-hidden rounded-[20px] border-2 border-foreground/10 bg-card text-card-foreground shadow-[0_24px_60px_-20px_rgb(0_0_0/0.45)] motion-reduce:animate-none"
      >
        <ul id={listId} role="listbox" aria-label="Gợi ý sự kiện" className="m-0 list-none p-1.5">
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
                "flex cursor-pointer items-center gap-3 rounded-[14px] px-3 py-2.5 transition-colors",
                i === active ? "bg-accent text-accent-foreground" : "hover:bg-accent",
              )}
            >
              <span className="size-12 shrink-0 overflow-hidden rounded-[10px] bg-tier-2">
                <Image
                  src={bannerSrc(card.banner_key, card.banner_url)}
                  className="size-full object-cover"
                />
              </span>
              <span className="flex min-w-0 flex-col">
                <b className="truncate leading-snug">
                  <Highlight text={card.title} term={value.trim()} />
                </b>
                <span className="flex gap-3 text-sm text-muted-foreground">
                  <span className="inline-flex shrink-0 items-center gap-1">
                    <CalendarDays aria-hidden="true" className="size-3.5" />
                    {formatDayMonth(card.start_at)}
                  </span>
                  <span className="inline-flex min-w-0 items-center gap-1">
                    <MapPin aria-hidden="true" className="size-3.5 shrink-0" />
                    <span className="truncate">
                      <Highlight text={card.venue_name} term={value.trim()} />
                    </span>
                  </span>
                </span>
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
              ? `Không có sự kiện khớp “${value.trim()}”.`
              : `Enter để tìm tất cả kết quả cho “${value.trim()}”`}
        </p>
      </div>
    </form>
  );
}

/** Tô đậm phần khớp từ khóa (không phân biệt hoa thường). */
function Highlight({ text, term }: { text: string; term: string }) {
  const at = term ? text.toLocaleLowerCase("vi").indexOf(term.toLocaleLowerCase("vi")) : -1;
  if (at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <mark className="rounded-[3px] bg-tier-1 px-0.5 text-tier-1-foreground">
        {text.slice(at, at + term.length)}
      </mark>
      {text.slice(at + term.length)}
    </>
  );
}
