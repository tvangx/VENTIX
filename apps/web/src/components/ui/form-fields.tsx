import {
  useId,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import { groupThousands, isGroupedInteger } from "@/lib/organizer/forms";
import { cn } from "@/lib/utils";
import { FieldError } from "./field-error";
import { useNativeError } from "./native-validation";

// Ô nhập dùng chung cho form ban tổ chức, quản trị, tài khoản: cùng kiểu với `Input` (V-105: gạch chân đậm, lỗi gạch chân nét đứt),
// nhãn nối với ô, lỗi là chữ đỏ dưới ô (`FieldError`) nối bằng aria-describedby.

// pt-1 bù gạch chân 4px ở cạnh dưới để chữ nằm giữa ô theo chiều dọc.
const control =
  "w-full min-w-0 rounded-[0.75rem] border-0 border-b-4 border-input bg-field px-3 pt-1 text-base text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-link focus-visible:ring-[3px] focus-visible:ring-ring/40 aria-invalid:border-dashed aria-invalid:border-destructive disabled:opacity-60";

interface Shared {
  label: string;
  error?: string;
  hint?: string;
  className?: string;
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
  required,
  children,
}: Shared & { id: string; children: ReactNode }) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <label htmlFor={id} className={cn("text-sm font-semibold", required && REQUIRED_MARK)}>
        {label}
      </label>
      {children}
      <FieldError id={`${id}-error`}>{error}</FieldError>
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
  error: formError,
  hint,
  className,
  required,
  ...props
}: Shared & Omit<InputHTMLAttributes<HTMLInputElement>, "id" | "className">) {
  const id = useId();
  const { error, ...native } = useNativeError(formError);
  return (
    <Wrap id={id} label={label} error={error} hint={hint} className={className} required={required}>
      <input
        id={id}
        required={required}
        className={cn(control, "h-12")}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, error, hint)}
        {...native}
        {...props}
      />
    </Wrap>
  );
}

export function SelectField({
  label,
  error: formError,
  hint,
  className,
  children,
  required,
  ...props
}: Shared & Omit<SelectHTMLAttributes<HTMLSelectElement>, "id" | "className">) {
  const id = useId();
  const { error, ...native } = useNativeError(formError);
  return (
    <Wrap id={id} label={label} error={error} hint={hint} className={className} required={required}>
      <select
        id={id}
        required={required}
        className={cn(control, "h-12 cursor-pointer truncate")}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, error, hint)}
        {...native}
        {...props}
      >
        {children}
      </select>
    </Wrap>
  );
}

export function TextAreaField({
  label,
  error: formError,
  hint,
  className,
  required,
  ...props
}: Shared & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "id" | "className">) {
  const id = useId();
  const { error, ...native } = useNativeError(formError);
  return (
    <Wrap id={id} label={label} error={error} hint={hint} className={className} required={required}>
      <textarea
        id={id}
        required={required}
        className={cn(control, "min-h-32 py-3 leading-relaxed")}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, error, hint)}
        {...native}
        {...props}
      />
    </Wrap>
  );
}

export function CheckField({
  label,
  hint,
  error: formError,
  ...props
}: { label: string; hint?: string; error?: string } & Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "type"
>) {
  const id = useId();
  const { error, ...native } = useNativeError(formError);
  return (
    <div className="flex items-start gap-3">
      <input
        id={id}
        type="checkbox"
        className="mt-0.5 size-6 shrink-0 cursor-pointer accent-[#11804a]"
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy(id, error, hint)}
        {...native}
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
        <FieldError id={`${id}-error`}>{error}</FieldError>
      </div>
    </div>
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
