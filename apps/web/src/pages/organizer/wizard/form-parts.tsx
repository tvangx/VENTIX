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
import { groupThousands, isGroupedInteger } from "@/lib/organizer/forms";
import { cn } from "@/lib/utils";

// Ô nhập dùng trong wizard: cùng kiểu với `Input` (V-105: gạch chân đậm, lỗi gạch chân nét đứt),
// nhãn nối với ô và lỗi nối bằng aria-describedby.

// pt-1 bù gạch chân 4px ở cạnh dưới để chữ nằm giữa ô theo chiều dọc.
const control =
  "w-full min-w-0 rounded-[0.75rem] border-0 border-b-4 border-input bg-field px-3 pt-1 text-base text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-link focus-visible:ring-[3px] focus-visible:ring-ring/40 aria-invalid:border-dashed aria-invalid:border-destructive disabled:opacity-60";

interface Shared {
  label: string;
  error?: string;
  hint?: string;
  className?: string;
  /** Ẩn nhãn khỏi mắt (vẫn đọc được bằng trình đọc màn hình), khi nhãn nhóm đã nói đủ. */
  hideLabel?: boolean;
  /** Ô bắt buộc: nhãn có dấu sao đỏ (vẽ bằng CSS, không vào tên đọc của ô). */
  required?: boolean;
}

/** Dấu sao ô bắt buộc, vẽ bằng ::after để không lẫn vào chữ của nhãn. */
const REQUIRED_MARK = "after:ml-0.5 after:font-bold after:text-destructive after:content-['*']";

function Wrap({
  id,
  label,
  error,
  hint,
  className,
  hideLabel,
  required,
  children,
}: Shared & { id: string; children: ReactNode }) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <label
        htmlFor={id}
        className={cn(hideLabel ? "sr-only" : "text-sm font-semibold", required && REQUIRED_MARK)}
      >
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
  required,
  ...props
}: Shared & Omit<InputHTMLAttributes<HTMLInputElement>, "id" | "className">) {
  const id = useId();
  return (
    <Wrap id={id} label={label} error={error} hint={hint} className={className} required={required}>
      <input
        id={id}
        required={required}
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
  required,
  ...props
}: Shared & Omit<SelectHTMLAttributes<HTMLSelectElement>, "id" | "className">) {
  const id = useId();
  return (
    <Wrap id={id} label={label} error={error} hint={hint} className={className} required={required}>
      <select
        id={id}
        required={required}
        className={cn(control, "h-12 cursor-pointer truncate")}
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
  required,
  ...props
}: Shared & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "id" | "className">) {
  const id = useId();
  return (
    <Wrap id={id} label={label} error={error} hint={hint} className={className} required={required}>
      <textarea
        id={id}
        required={required}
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

const HOURS_12 = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, "0"));
const MINUTES = Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, "0"));
const PERIODS = ["AM", "PM"] as const;
type Period = (typeof PERIODS)[number];

/** "19:30" → { hour: "07", minute: "30", period: "PM" }; giá trị không hợp lệ → null. */
function to12h(value: string): { hour: string; minute: string; period: Period } | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  if (!match) return null;
  const h = Number(match[1]);
  return {
    hour: String(h % 12 === 0 ? 12 : h % 12).padStart(2, "0"),
    minute: match[2] ?? "00",
    period: h < 12 ? "AM" : "PM",
  };
}

function to24h(hour: string, minute: string, period: Period): string {
  const h = (Number(hour) % 12) + (period === "PM" ? 12 : 0);
  return `${String(h).padStart(2, "0")}:${minute}`;
}

/** Hiển thị giờ "HH:mm" dạng 12 giờ: "19:30" → "07:30 PM". */
function format12h(value: string): string {
  const parts = to12h(value);
  return parts ? `${parts.hour}:${parts.minute} ${parts.period}` : value;
}

/**
 * Đọc giờ người dùng gõ: "19:30", "7:30 PM", "07:30pm", "7 pm". Trả "HH:mm" (24 giờ) hoặc null.
 */
function parseTime(text: string): string | null {
  const t = text.trim().toUpperCase().replace(/\s+/g, " ");
  const h24 = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(t);
  if (h24) return `${(h24[1] ?? "").padStart(2, "0")}:${h24[2]}`;
  const h12 = /^(0?[1-9]|1[0-2])(?::([0-5]\d))? ?(AM|PM)$/.exec(t);
  if (h12) return to24h(h12[1] ?? "12", h12[2] ?? "00", h12[3] as Period);
  return null;
}

/**
 * Ô giờ: chỉ chọn, không gõ (tránh kiểu "vừa gõ vừa chọn"). Hiển thị dạng 12 giờ có AM/PM ("07:30 PM"),
 * giá trị trả ra vẫn là "HH:mm" (24 giờ). Bấm vào ô (hoặc Enter / mũi tên xuống) để mở bảng 3 cột:
 * giờ · phút · AM/PM, mỗi cột một hàng dọc, mở ra cuộn sẵn tới giá trị đang chọn.
 */
export function TimeField({
  label,
  value,
  onChange,
  error,
  hint,
  className,
  hideLabel,
  disabled,
  required,
}: Shared & { value: string; onChange: (value: string) => void; disabled?: boolean }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const current = to12h(value);

  useEffect(() => {
    if (!open) return;
    panelRef.current
      ?.querySelectorAll<HTMLElement>("[aria-pressed='true']")
      .forEach((el) => el.scrollIntoView?.({ block: "center" }));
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

  const pick = (change: Partial<{ hour: string; minute: string; period: Period }>) => {
    const base = current ?? { hour: "12", minute: "00", period: "PM" as Period };
    const next = { ...base, ...change };
    onChange(to24h(next.hour, next.minute, next.period));
  };

  const cell = (selected: boolean) =>
    cn(
      "h-9 w-full shrink-0 cursor-pointer rounded-[0.625rem] text-[0.9375rem] font-semibold tabular-nums transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/60",
      selected ? "bg-[#11804a] text-white" : "hover:bg-accent hover:text-accent-foreground",
    );
  const column = (title: string, children: ReactNode, wide = false) => (
    <div
      role="group"
      aria-label={title}
      className={cn("flex flex-col gap-1", wide ? "w-16" : "w-14")}
    >
      <span className="px-1 pt-1 text-xs font-semibold tracking-[0.06em] text-muted-foreground uppercase">
        {title}
      </span>
      <div className="flex max-h-56 flex-col gap-1 overflow-y-auto pr-0.5">{children}</div>
    </div>
  );

  return (
    <Wrap
      id={id}
      label={label}
      error={error}
      hint={hint}
      className={className}
      hideLabel={hideLabel}
      required={required}
    >
      <div ref={rootRef} className="relative">
        <input
          id={id}
          readOnly
          placeholder="Chọn giờ"
          autoComplete="off"
          value={format12h(value)}
          disabled={disabled}
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === "ArrowDown" || e.key === " ") {
              e.preventDefault();
              setOpen(true);
            }
          }}
          // Ô chỉ đọc với người dùng; giá trị đặt bằng mã (nạp bản nháp, test) vẫn được nhận.
          onChange={(e) => onChange(parseTime(e.target.value) ?? e.target.value)}
          className={cn(control, "h-12 cursor-pointer pr-12 tabular-nums")}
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
          <Clock aria-hidden="true" className="size-[1.125rem]" />
        </button>
        {open ? (
          <div
            ref={panelRef}
            role="dialog"
            aria-label={`Chọn ${label.toLowerCase()}`}
            className="absolute top-full left-0 z-30 mt-2 flex animate-[pop-in_140ms_ease-out] flex-col gap-2 rounded-[1.125rem] border-2 border-foreground/10 bg-card p-2 text-card-foreground shadow-[0_20px_50px_-20px_rgb(0_0_0/0.45)] motion-reduce:animate-none"
          >
            <div className="flex gap-2">
              {column(
                "Giờ",
                HOURS_12.map((h) => (
                  <button
                    key={h}
                    type="button"
                    aria-pressed={current?.hour === h}
                    className={cell(current?.hour === h)}
                    onClick={() => pick({ hour: h })}
                  >
                    {h}
                  </button>
                )),
              )}
              <div className="w-px bg-foreground/10" />
              {column(
                "Phút",
                MINUTES.map((m) => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={current?.minute === m}
                    className={cell(current?.minute === m)}
                    onClick={() => pick({ minute: m })}
                  >
                    {m}
                  </button>
                )),
              )}
              <div className="w-px bg-foreground/10" />
              {column(
                "Buổi",
                PERIODS.map((p) => (
                  <button
                    key={p}
                    type="button"
                    aria-pressed={current?.period === p}
                    className={cell(current?.period === p)}
                    onClick={() => pick({ period: p })}
                  >
                    {p}
                  </button>
                )),
                true,
              )}
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="h-9 cursor-pointer rounded-full bg-primary text-[0.9375rem] font-bold text-primary-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/60"
            >
              Xong
            </button>
          </div>
        ) : null}
      </div>
    </Wrap>
  );
}

/** Ngày và giờ trong một ô (datetime-local), giá trị dạng "YYYY-MM-DDTHH:mm". */
export function DateTimeField({
  label,
  value,
  onChange,
  error,
  required,
  min,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  required?: boolean;
  min?: string;
}) {
  const id = useId();
  return (
    <Wrap id={id} label={label} error={error} required={required}>
      <input
        id={id}
        type="datetime-local"
        value={value}
        min={min}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, error)}
        className={cn(control, "h-12 cursor-pointer")}
      />
    </Wrap>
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

/** Ô số nguyên (input number): chỉ nhận số, không âm. Giá trị vẫn là chuỗi như các ô khác. */
export function NumberField(
  props: Shared & Omit<InputHTMLAttributes<HTMLInputElement>, "id" | "className" | "type">,
) {
  return <TextField type="number" inputMode="numeric" min={0} step={1} {...props} />;
}

export const MONEY_SEPARATOR_ERROR = "Chỉ nhập chữ số, không dùng dấu . , hoặc -";

/**
 * Ô tiền (VND): gõ tới đâu tự chèn dấu chấm ngăn nghìn tới đó ("1000" hiện "1.000" ngay, không cần
 * Enter); giá trị trả ra là chuỗi chữ số không dấu chấm ("1000"). Chữ cái bị bỏ qua.
 *
 * Người dùng tự gõ/dán dấu `.`, `,` hoặc `-` thì KHÔNG lọc âm thầm (lọc thì "1,5" thành 15, sai gấp 10;
 * "-5" thành 5):
 * ô giữ nguyên chữ đã gõ, báo lỗi, và trả chuỗi thô đó ra để form cha từ chối khi gửi.
 */
export function MoneyField({
  value,
  onChange,
  error,
  ...props
}: Shared &
  Omit<
    InputHTMLAttributes<HTMLInputElement>,
    "id" | "className" | "type" | "value" | "onChange"
  > & {
    value: string;
    onChange: (digits: string) => void;
  }) {
  const raw = value !== "" && !isGroupedInteger(value);
  return (
    <TextField
      inputMode="numeric"
      autoComplete="off"
      value={raw ? value : groupThousands(value.replace(/\D/g, ""))}
      onChange={(e) => {
        const next = e.target.value;
        const native = e.nativeEvent as Partial<InputEvent>;
        const inserted = native.data ?? (native.inputType === "insertFromPaste" ? next : "");
        const typedSeparator = /[.,-]/.test(inserted ?? "") && !isGroupedInteger(next);
        // Đang ở chế độ thô (đã có dấu sai) thì giữ nguyên tới khi người dùng xóa dấu đi.
        if (raw || typedSeparator) {
          const kept = next.replace(/[^\d.,-]/g, "");
          onChange(isGroupedInteger(kept) ? kept.replace(/\./g, "") : kept);
        } else {
          onChange(next.replace(/\D/g, ""));
        }
      }}
      error={error ?? (raw ? MONEY_SEPARATOR_ERROR : undefined)}
      {...props}
    />
  );
}
