import { FieldError } from "@/components/ui/field-error";
import { cn } from "@/lib/utils";
import { Eye, EyeOff, type LucideIcon } from "lucide-react";
import { useId, useState, type InputHTMLAttributes, type ReactNode } from "react";
import { Input } from "./input";
import { useNativeError } from "./native-validation";

interface FieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "id"> {
  label: string;
  error?: string;
  hint?: string;
  /** Phần tử bên phải nhãn (ví dụ link). */
  aside?: ReactNode;
  /** Icon ở đầu ô nhập (ví dụ Mail, LockKeyhole); đổi sang màu nhấn khi ô được focus. */
  icon?: LucideIcon;
}

/** Nhãn + ô nhập + gợi ý + lỗi, nối bằng aria-describedby để trình đọc màn hình đọc kèm. */
export function Field({
  label,
  error: formError,
  hint,
  aside,
  icon: Icon,
  type,
  className,
  ...inputProps
}: FieldProps) {
  const id = useId();
  const { error, ...native } = useNativeError(formError);
  const [revealed, setRevealed] = useState(false);
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [errorId, hintId].filter(Boolean).join(" ") || undefined;
  const isSecret = type === "password";
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <label
          htmlFor={id}
          className={cn(
            "text-[0.9375rem] font-semibold",
            inputProps.required &&
              "after:ml-0.5 after:font-bold after:text-destructive after:content-['*']",
          )}
        >
          {label}
        </label>
        {aside}
      </div>
      <div className="group/field relative">
        {Icon ? (
          <Icon
            aria-hidden="true"
            strokeWidth={2.2}
            className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted-foreground transition-colors group-focus-within/field:text-link"
          />
        ) : null}
        <Input
          id={id}
          type={isSecret && revealed ? "text" : type}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={cn(Icon && "pl-12", isSecret && "pr-14", className)}
          {...native}
          {...inputProps}
        />
        {isSecret ? (
          // Nút hiện/ẩn: type="button" để không gửi form; aria-pressed báo trạng thái cho trình đọc màn hình.
          <button
            type="button"
            onClick={() => setRevealed((v) => !v)}
            aria-label={revealed ? `Ẩn ${label.toLowerCase()}` : `Hiện ${label.toLowerCase()}`}
            aria-pressed={revealed}
            aria-controls={id}
            className="absolute inset-y-0 right-1 flex w-12 cursor-pointer items-center justify-center rounded-[0.625rem] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/40"
          >
            {revealed ? (
              <EyeOff aria-hidden="true" className="size-5" strokeWidth={2.2} />
            ) : (
              <Eye aria-hidden="true" className="size-5" strokeWidth={2.2} />
            )}
          </button>
        ) : null}
      </div>
      {error ? <FieldError id={errorId}>{error}</FieldError> : null}
      {hint ? (
        <p id={hintId} className="text-sm text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
