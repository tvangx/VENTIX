import { useEffect, useRef, useState } from "react";
import jsQR from "jsqr";
import { ImageUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";

const MAX_SIDE = 1600;

/** Đọc mã QR đầu tiên trong một ảnh (file chọn hoặc ảnh dán từ clipboard). */
async function decodeImage(blob: Blob): Promise<string | null> {
  const bitmap = await createImageBitmap(blob);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const frame = context.getImageData(0, 0, canvas.width, canvas.height);
  return jsQR(frame.data, frame.width, frame.height)?.data ?? null;
}

/**
 * Soát khi máy không có camera (PC, camera hỏng): chọn ảnh chụp mã QR hoặc dán ảnh chụp màn hình
 * (Ctrl+V). Mã đọc được đi chung đường với camera nên kết quả soát giống hệt.
 */
export function QrImageInput({
  paused,
  onCode,
}: {
  paused: boolean;
  onCode: (text: string) => void;
}) {
  const file = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const read = async (blob: Blob) => {
    if (paused || busy) return;
    setBusy(true);
    setError(null);
    try {
      const text = await decodeImage(blob);
      if (text) onCode(text);
      else setError("Không tìm thấy mã QR trong ảnh. Hãy chụp rõ, đủ cả mã.");
    } catch {
      setError("Không đọc được ảnh này.");
    } finally {
      setBusy(false);
    }
  };

  // Dán ảnh chụp màn hình ở bất kỳ đâu trên màn soát.
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const image = Array.from(event.clipboardData?.items ?? [])
        .find((item) => item.type.startsWith("image/"))
        ?.getAsFile();
      if (!image) return;
      event.preventDefault();
      void read(image);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  });

  return (
    <div className="flex flex-col gap-2">
      <input
        ref={file}
        type="file"
        accept="image/*"
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(event) => {
          const picked = event.target.files?.[0];
          event.target.value = "";
          if (picked) void read(picked);
        }}
      />
      <Button
        type="button"
        variant="outline"
        disabled={paused || busy}
        onClick={() => file.current?.click()}
      >
        <ImageUp aria-hidden />
        {busy ? "Đang đọc mã…" : "Soát từ ảnh mã QR"}
      </Button>
      {error ? <FieldError>{error}</FieldError> : null}
    </div>
  );
}
