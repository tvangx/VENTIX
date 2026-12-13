import { useId, useState, type KeyboardEvent } from "react";
import { FieldError } from "@/components/ui/field-error";
import { cn } from "@/lib/utils";

export const PIN_LENGTH = 6;
const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"] as const;

/**
 * Nhập PIN kiểu màn khóa điện thoại: 6 chấm tròn và bàn phím số tròn. Bàn phím thật vẫn gõ được
 * khi khối đang được chọn (số, Backspace). "Hiện" cho xem các số đã nhập.
 */
export function PinPad({
  label,
  hint,
  error,
  value,
  onChange,
  disabled = false,
}: {
  label: string;
  hint?: string;
  error?: string;
  value: string;
  onChange: (next: string) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const [revealed, setRevealed] = useState(false);

  const press = (digit: string) => {
    if (!disabled && value.length < PIN_LENGTH) onChange(value + digit);
  };
  const back = () => {
    if (!disabled) onChange(value.slice(0, -1));
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (/^[0-9]$/.test(event.key)) {
      event.preventDefault();
      press(event.key);
    } else if (event.key === "Backspace") {
      event.preventDefault();
      back();
    }
  };

  const key =
    "flex size-[76px] cursor-pointer flex-col items-center justify-center rounded-full bg-foreground/10 text-foreground outline-none transition-colors duration-75 select-none active:bg-foreground/35 focus-visible:ring-[3px] focus-visible:ring-ring/60 disabled:cursor-not-allowed disabled:opacity-40";
  const textKey =
    "flex size-[76px] cursor-pointer items-center justify-center rounded-full text-[17px] font-semibold text-foreground outline-none select-none active:opacity-50 focus-visible:ring-[3px] focus-visible:ring-ring/60 disabled:invisible";

  return (
    <div
      role="group"
      aria-labelledby={`${id}-label`}
      aria-describedby={[error && `${id}-error`, hint && `${id}-hint`].filter(Boolean).join(" ")}
      tabIndex={0}
      onKeyDown={onKeyDown}
      className="flex flex-col items-center gap-5 rounded-[18px] py-2 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40"
    >
      <span id={`${id}-label`} className="text-center text-xl font-semibold">
        {label}
      </span>

      {/* Rung nhẹ khi có lỗi; lỗi bị xóa rồi hiện lại thì class gắn lại và rung lại. */}
      <div
        aria-live="polite"
        aria-label={`Đã nhập ${value.length} trên ${PIN_LENGTH} chữ số`}
        className={cn("flex h-7 items-center gap-4", error && "animate-[pin-shake_0.4s]")}
      >
        {Array.from({ length: PIN_LENGTH }, (_, i) => {
          const filled = i < value.length;
          return revealed && filled ? (
            <span key={i} aria-hidden className="w-3.5 text-center text-2xl font-bold">
              {value[i]}
            </span>
          ) : (
            <span
              key={i}
              aria-hidden
              className={cn(
                "size-3.5 rounded-full border-2 transition-colors duration-100",
                error ? "border-destructive" : "border-foreground",
                filled && (error ? "bg-destructive" : "bg-foreground"),
              )}
            />
          );
        })}
      </div>

      <div className="flex min-h-6 flex-col items-center gap-1 text-center">
        {error ? <FieldError id={`${id}-error`}>{error}</FieldError> : null}
        {hint && !error ? (
          <p id={`${id}-hint`} className="m-0 text-sm text-muted-foreground">
            {hint}
          </p>
        ) : null}
      </div>

      <div className="grid grid-cols-3 gap-x-6 gap-y-4">
        {KEYS.map((digit) => (
          <button
            key={digit}
            type="button"
            tabIndex={-1}
            disabled={disabled}
            className={key}
            onClick={() => press(digit)}
          >
            <span className="text-[34px] leading-none font-normal">{digit}</span>
          </button>
        ))}
        <button
          type="button"
          tabIndex={-1}
          aria-pressed={revealed}
          className={textKey}
          onClick={() => setRevealed((v) => !v)}
        >
          {revealed ? "Ẩn" : "Hiện"}
        </button>
        <button
          type="button"
          tabIndex={-1}
          disabled={disabled}
          className={key}
          onClick={() => press("0")}
        >
          <span className="text-[34px] leading-none font-normal">0</span>
        </button>
        <button
          type="button"
          tabIndex={-1}
          disabled={disabled || value.length === 0}
          aria-label="Xóa một số"
          className={textKey}
          onClick={back}
        >
          Xóa
        </button>
      </div>
    </div>
  );
}
