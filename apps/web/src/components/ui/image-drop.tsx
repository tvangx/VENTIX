import { useEffect, useId, useMemo, useRef, useState, type DragEvent } from "react";
import { ImagePlus, RefreshCw, X } from "lucide-react";
import { FieldError } from "@/components/ui/field-error";
import { cn } from "@/lib/utils";

/**
 * Ô kéo-thả ảnh: thả tệp vào, hoặc bấm để chọn. Có xem trước, đổi và bỏ ảnh. `validate` trả câu
 * lỗi thì không nhận tệp.
 */
export function ImageDrop({
  label,
  hint,
  value,
  currentUrl,
  currentAlt = "",
  onChange,
  validate,
  accept,
  aspect = "aspect-square",
  className,
}: {
  label: string;
  hint?: string;
  value: File | null;
  /** Ảnh đang có trên server (khi sửa); bị thay bởi tệp mới chọn. */
  currentUrl?: string | null;
  /** Mô tả ảnh đang có trên server cho trình đọc màn hình; ảnh vừa chọn vẫn là ảnh trang trí. */
  currentAlt?: string;
  onChange: (file: File | null) => void;
  validate?: (file: File) => string | null;
  accept: string;
  /** Tỉ lệ khung xem trước (lớp Tailwind), ví dụ "aspect-[16/9]" cho banner. */
  aspect?: string;
  className?: string;
}) {
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const preview = useMemo(
    () => (value && typeof URL.createObjectURL === "function" ? URL.createObjectURL(value) : null),
    [value],
  );
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );

  const take = (file: File | undefined) => {
    if (!file) return;
    const problem = validate?.(file) ?? null;
    setError(problem);
    if (!problem) onChange(file);
  };
  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setOver(false);
    take(event.dataTransfer.files[0]);
  };
  const shown = preview ?? (value ? null : currentUrl);

  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
      </label>
      <div
        onDragOver={(event) => {
          event.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        className={cn(
          "group relative flex w-full flex-col items-center justify-center gap-2 overflow-hidden rounded-[1.25rem] border-2 border-dashed text-center transition-colors",
          aspect,
          over
            ? "border-emphasis bg-accent"
            : "border-foreground/25 bg-field hover:border-emphasis hover:bg-accent/60",
        )}
      >
        {shown ? (
          <img
            src={shown}
            alt={preview ? "" : currentAlt}
            className="absolute inset-0 size-full object-cover"
          />
        ) : (
          <>
            <ImagePlus aria-hidden="true" className="size-9 text-muted-foreground" />
            <span className="px-4 text-[0.9375rem] font-semibold">
              Kéo thả ảnh vào đây
              <span className="block text-sm font-normal text-muted-foreground">
                hoặc bấm để chọn tệp
              </span>
            </span>
          </>
        )}
        <input
          ref={inputRef}
          id={id}
          type="file"
          accept={accept}
          aria-describedby={hint ? `${id}-hint` : undefined}
          onChange={(event) => {
            take(event.target.files?.[0]);
            event.target.value = "";
          }}
          className="absolute inset-0 cursor-pointer opacity-0"
        />
        {shown ? (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center gap-2 bg-gradient-to-t from-black/60 to-transparent p-3 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/90 px-3 py-1.5 text-sm font-bold text-[#1c1c20]">
              <RefreshCw aria-hidden="true" className="size-3.5" />
              Đổi ảnh
            </span>
          </div>
        ) : null}
      </div>
      {value ? (
        <button
          type="button"
          onClick={() => onChange(null)}
          className="inline-flex w-fit cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 text-sm font-semibold text-link transition-colors hover:bg-accent"
        >
          <X aria-hidden="true" className="size-3.5" />
          Bỏ ảnh vừa chọn ({value.name})
        </button>
      ) : null}
      {error ? <FieldError>{error}</FieldError> : null}
      {hint ? (
        <p id={`${id}-hint`} className="m-0 text-sm text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
