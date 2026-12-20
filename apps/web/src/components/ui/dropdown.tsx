import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

// Ô chọn thay cho <select>: danh sách bật ra bo tròn đều, có hover và dấu chọn. Theo mẫu "select-only
// combobox" của ARIA APG: nút có role combobox, mũi tên/Home/End để đi, Enter/Space để chọn, Esc để đóng.

export interface DropdownOption<T extends string> {
  value: T;
  /** Chuỗi thì tự cắt "…" và có tooltip; phần tử thì tự lo việc cắt. */
  label: ReactNode;
}

const tooltip = (label: ReactNode) => (typeof label === "string" ? label : undefined);

export function Dropdown<T extends string>({
  value,
  options,
  onChange,
  labelledBy,
  className,
  buttonClassName,
  listClassName,
}: {
  value: T;
  options: readonly DropdownOption<T>[];
  onChange: (value: T) => void;
  labelledBy: string;
  className?: string;
  buttonClassName?: string;
  listClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const selected = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );
  const [active, setActive] = useState(selected);
  const rootRef = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [open]);

  // Danh sách dài đi bằng phím: mục đang chọn luôn nằm trong khung cuộn.
  useEffect(() => {
    if (open)
      document.getElementById(`${id}-opt-${active}`)?.scrollIntoView?.({ block: "nearest" });
  }, [open, active, id]);

  const choose = (index: number) => {
    const option = options[index];
    setOpen(false);
    if (option && option.value !== value) onChange(option.value);
  };
  const show = () => {
    setActive(selected);
    setOpen(true);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const last = options.length - 1;
    const keys: Record<string, () => void> = {
      ArrowDown: () => (open ? setActive((i) => Math.min(last, i + 1)) : show()),
      ArrowUp: () => (open ? setActive((i) => Math.max(0, i - 1)) : show()),
      Home: () => setActive(0),
      End: () => setActive(last),
      Enter: () => (open ? choose(active) : show()),
      " ": () => (open ? choose(active) : show()),
      Escape: () => setOpen(false),
    };
    const action = keys[event.key];
    if (!action) return;
    event.preventDefault();
    action();
  };

  return (
    <div ref={rootRef} className={cn("relative", className)}>
      <button
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-labelledby={labelledBy}
        aria-activedescendant={open ? `${id}-opt-${active}` : undefined}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onKeyDown}
        className={cn(
          "inline-flex h-11 w-full max-w-[20rem] min-w-[11.25rem] cursor-pointer items-center justify-between gap-3 rounded-full border-2 border-foreground/20 bg-card px-4 text-[0.9375rem] font-semibold text-card-foreground outline-none transition-colors hover:border-emphasis focus-visible:ring-4 focus-visible:ring-ring",
          buttonClassName,
          open && "border-emphasis",
        )}
      >
        {/* Tên dài: cắt bằng "…", tên đầy đủ hiện khi rê chuột. */}
        <span className="min-w-0 truncate" title={tooltip(options[selected]?.label)}>
          {options[selected]?.label}
        </span>
        <ChevronDown aria-hidden="true" className="size-4 shrink-0" />
      </button>
      <ul
        id={`${id}-list`}
        role="listbox"
        aria-labelledby={labelledBy}
        hidden={!open}
        className={cn(
          "absolute top-full right-0 z-30 mt-2 max-h-80 w-max max-w-[min(24rem,90vw)] min-w-full overflow-y-auto animate-[pop-in_140ms_ease-out] list-none rounded-[1.125rem] border-2 border-foreground/10 bg-card p-1.5 text-card-foreground shadow-[0_20px_50px_-20px_rgb(0_0_0/0.45)] motion-reduce:animate-none",
          listClassName,
        )}
      >
        {options.map((option, i) => (
          <li
            key={option.value}
            id={`${id}-opt-${i}`}
            role="option"
            aria-selected={i === selected}
            onPointerEnter={() => setActive(i)}
            onClick={() => choose(i)}
            className={cn(
              "flex cursor-pointer items-center justify-between gap-4 rounded-[0.75rem] px-3.5 py-2.5 text-[0.9375rem] font-semibold whitespace-nowrap transition-colors",
              i === active ? "bg-accent text-accent-foreground" : "",
            )}
          >
            <span className="min-w-0 truncate" title={tooltip(option.label)}>
              {option.label}
            </span>
            <Check
              aria-hidden="true"
              className={cn(
                "size-4 shrink-0 text-emphasis",
                i === selected ? "opacity-100" : "opacity-0",
              )}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}
