import { Alert, FieldError } from "@/components/ui/alert";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import { Clock } from "lucide-react";
import { cn } from "@/lib/utils";

// Ô nhập dùng trong wizard: cùng kiểu với `Input` (V-105: gạch chân đậm, lỗi gạch chân nét đứt),
// nhãn nối với ô và lỗi nối bằng aria-describedby.

const control =
  "w-full min-w-0 rounded-[12px] border-0 border-b-4 border-input bg-field px-3 text-base text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-link focus-visible:ring-[3px] focus-visible:ring-ring/40 aria-invalid:border-dashed disabled:opacity-60";

interface Shared {
  label: string;
  error?: string;
  hint?: string;
  className?: string;
}

function Wrap({
  id,
  label,
  error,
  hint,
  className,
  children,
}: Shared & { id: string; children: ReactNode }) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
      </label>
      {children}
      {error ? <FieldError id={`${id}-error`}>{error}</FieldError> : null}
      {hint ? (
        <p id={`${id}-hint`} className="m-0 text-sm text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

function describedBy(id: string, error?: string, hint?: string) {
  return (
    [error ? `${id}-error` : null, hint ? `${id}-hint` : null].filter(Boolean).join(" ") ||
    undefined
  );
}

export function TextField({
  label,
  error,
  hint,
  className,
  ...props
}: Shared & Omit<InputHTMLAttributes<HTMLInputElement>, "id" | "className">) {
  const id = useId();
  return (
    <Wrap id={id} label={label} error={error} hint={hint} className={className}>
      <input
        id={id}
        className={cn(control, "h-12")}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, error, hint)}
        {...props}
      />
    </Wrap>
  );
}

export function SelectField({
  label,
  error,
  hint,
  className,
  children,
  ...props
}: Shared & Omit<SelectHTMLAttributes<HTMLSelectElement>, "id" | "className">) {
  const id = useId();
  return (
    <Wrap id={id} label={label} error={error} hint={hint} className={className}>
      <select
        id={id}
        className={cn(control, "h-12 cursor-pointer")}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, error, hint)}
        {...props}
      >
        {children}
      </select>
    </Wrap>
  );
}

export function TextAreaField({
  label,
  error,
  hint,
  className,
  ...props
}: Shared & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "id" | "className">) {
  const id = useId();
  return (
    <Wrap id={id} label={label} error={error} hint={hint} className={className}>
      <textarea
        id={id}
        className={cn(control, "min-h-32 py-3 leading-relaxed")}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, error, hint)}
        {...props}
      />
    </Wrap>
  );
}

export function CheckField({
  label,
  hint,
  ...props
}: { label: string; hint?: string } & Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  const id = useId();
  return (
    <div className="flex items-start gap-3">
      <input
        id={id}
        type="checkbox"
        className="mt-0.5 size-6 shrink-0 cursor-pointer accent-[#11804a]"
        aria-describedby={hint ? `${id}-hint` : undefined}
        {...props}
      />
      <div className="flex flex-col gap-0.5">
        <label htmlFor={id} className="cursor-pointer font-semibold">
          {label}
        </label>
        {hint ? (
          <span id={`${id}-hint`} className="text-sm text-muted-foreground">
            {hint}
          </span>
        ) : null}
      </div>
    </div>
  );
}

const HOURS = Array.from({ length: 24 }, (_, h) => String(h).padStart(2, "0"));
const MINUTES = Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, "0"));

/**
 * Ô giờ "HH:mm" (24 giờ): gõ trực tiếp, hoặc bấm đồng hồ để chọn giờ và phút trong bảng bật ra
 * (bo tròn, có hover), thay cho bảng chọn giờ của trình duyệt vốn không chỉnh kiểu được.
 */
export function TimeField({
  label,
  value,
  onChange,
  error,
  hint,
  className,
  disabled,
}: Shared & { value: string; onChange: (value: string) => void; disabled?: boolean }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const [hour = "", minute = ""] = /^\d{2}:\d{2}$/.test(value) ? value.split(":") : [];

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const cell = (selected: boolean) =>
    cn(
      "h-9 w-full cursor-pointer rounded-[10px] text-[15px] font-semibold tabular-nums transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/60",
      selected ? "bg-[#11804a] text-white" : "hover:bg-accent hover:text-accent-foreground",
    );

  return (
    <Wrap id={id} label={label} error={error} hint={hint} className={className}>
      <div ref={rootRef} className="relative">
        <input
          id={id}
          inputMode="numeric"
          placeholder="hh:mm"
          maxLength={5}
          autoComplete="off"
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          className={cn(control, "h-12 pr-12 tabular-nums")}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy(id, error, hint)}
        />
        <button
          type="button"
          aria-label={`Chọn ${label.toLowerCase()}`}
          aria-expanded={open}
          disabled={disabled}
          onClick={() => setOpen(!open)}
          className="absolute top-1/2 right-1.5 inline-flex size-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-[3px] focus-visible:ring-ring/60 disabled:cursor-not-allowed"
        >
          <Clock aria-hidden="true" className="size-[18px]" />
        </button>
        {open ? (
          <div
            role="dialog"
            aria-label={`Chọn ${label.toLowerCase()}`}
            className="absolute left-0 z-30 mt-2 flex w-[260px] animate-[pop-in_140ms_ease-out] gap-2 rounded-[18px] border-2 border-foreground/10 bg-card p-2 text-card-foreground shadow-[0_20px_50px_-20px_rgb(0_0_0/0.45)] motion-reduce:animate-none"
          >
            <div className="flex flex-1 flex-col gap-1">
              <span className="px-1 pt-1 text-xs font-semibold tracking-[0.06em] text-muted-foreground uppercase">
                Giờ
              </span>
              <div className="grid max-h-56 grid-cols-3 gap-1 overflow-y-auto pr-1">
                {HOURS.map((h) => (
                  <button
                    key={h}
                    type="button"
                    className={cell(h === hour)}
                    onClick={() => onChange(`${h}:${minute || "00"}`)}
                  >
                    {h}
                  </button>
                ))}
              </div>
            </div>
            <div className="w-px bg-foreground/10" />
            <div className="flex w-[84px] flex-col gap-1">
              <span className="px-1 pt-1 text-xs font-semibold tracking-[0.06em] text-muted-foreground uppercase">
                Phút
              </span>
              <div className="grid max-h-56 grid-cols-2 gap-1 overflow-y-auto pr-1">
                {MINUTES.map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={cell(m === minute)}
                    onClick={() => {
                      onChange(`${hour || "00"}:${m}`);
                      setOpen(false);
                    }}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </Wrap>
  );
}

/** Ngày + giờ tách hai ô, giá trị chung dạng "YYYY-MM-DDTHH:mm" như ô datetime-local. */
export function DateTimeField({
  label,
  value,
  onChange,
  error,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
}) {
  const [date = "", time = ""] = value.split("T");
  const join = (d: string, t: string) => (d || t ? `${d}T${t}` : "");
  const lower = label.toLowerCase();
  return (
    <div role="group" aria-label={label} className="flex min-w-0 flex-col gap-1.5">
      <span className="text-sm font-semibold">{label}</span>
      <div className="grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] gap-2">
        <input
          type="date"
          aria-label={`Ngày ${lower}`}
          value={date}
          onChange={(e) => onChange(join(e.target.value, time))}
          aria-invalid={error ? true : undefined}
          className={cn(control, "h-12 cursor-pointer")}
        />
        <TimeField label={`Giờ ${lower}`} value={time} onChange={(t) => onChange(join(date, t))} />
      </div>
      {error ? <FieldError>{error}</FieldError> : null}
    </div>
  );
}

/** Nút gạt bật/tắt (role="switch"), nhãn và gợi ý nối với nút. */
export function SwitchField({
  label,
  hint,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex items-start gap-3">
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={`${id}-label`}
        aria-describedby={hint ? `${id}-hint` : undefined}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          "relative mt-0.5 inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/60 disabled:cursor-not-allowed disabled:opacity-60",
          checked ? "bg-[#11804a]" : "bg-muted",
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            "inline-block size-5 rounded-full bg-white shadow transition-transform duration-200",
            checked ? "translate-x-6" : "translate-x-1",
          )}
        />
      </button>
      <div className="flex flex-col gap-0.5">
        <label id={`${id}-label`} htmlFor={id} className="cursor-pointer font-semibold">
          {label}
          <span className="ml-2 text-sm font-bold text-muted-foreground">
            {checked ? "Bật" : "Tắt"}
          </span>
        </label>
        {hint ? (
          <span id={`${id}-hint`} className="text-sm text-muted-foreground">
            {hint}
          </span>
        ) : null}
      </div>
    </div>
  );
}

/** Thông báo lỗi chung của một bước (lỗi API). */
export function FormAlert({ message }: { message: string | null }) {
  if (!message) return null;
  return <Alert>{message}</Alert>;
}

/** Tiêu đề bước. */
export function StepHeading({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <h2 className="m-0 text-3xl font-extrabold tracking-[-0.04em] md:text-4xl">{title}</h2>
      {children ? <p className="m-0 max-w-[60ch] text-base leading-relaxed">{children}</p> : null}
    </div>
  );
}
