import { useId, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/panel";
import { draftEventDescription, organizerAiErrorMessage } from "@/lib/ai/client";
import { cn } from "@/lib/utils";

// Công cụ AI cho ban tổ chức (F19, AI-15): gợi ý bản nháp mô tả theo tên, địa điểm và phong cách/ngữ
// điệu do organizer nhập. Chỉ chạy khi organizer bấm nút (không tự gọi LLM), kết quả luôn là bản
// nháp để organizer tự quyết định dùng và sửa. AI lỗi thì backend trả bản mẫu.

const STYLE_PROMPT_MAX_CHARS = 300;

const STYLE_PRESETS = [
  { label: "Sôi động, trẻ trung", prompt: "Sôi động, trẻ trung, giàu năng lượng" },
  { label: "Trang trọng, chuyên nghiệp", prompt: "Trang trọng, chuyên nghiệp, tinh tế" },
  { label: "Ấm cúng, gần gũi", prompt: "Ấm cúng, gần gũi, giàu cảm xúc" },
  { label: "Ngắn gọn, súc tích", prompt: "Ngắn gọn, súc tích, hiện đại" },
] as const;

const TEMPLATE_NOTE =
  "AI chưa tạo được nội dung phù hợp (hoặc tạm thời không khả dụng) nên đây là bản mẫu cố định.";
const INJECTION_TEMPLATE_NOTE =
  "Yêu cầu phong cách chứa nội dung không phù hợp nên hệ thống trả về bản mẫu cố định.";

/**
 * Gợi ý mô tả sự kiện từ tên, địa điểm và yêu cầu phong cách/ngữ điệu trong bước "Thông tin sự
 * kiện" (không để người dùng chọn thể loại để nhất quán với "Thể loại do AI tự phân loại" ở trang
 * Khám phá). Ô Mô tả đã có chữ thì organizer chọn thay hẳn hay thêm vào cuối, không ghi đè ngầm.
 */
export function DescriptionDraftAssist({
  title,
  venueName,
  current,
  onUse,
}: {
  title: string;
  venueName: string | undefined;
  /** Nội dung ô Mô tả hiện tại. */
  current: string;
  /** Nhận nội dung MỚI của ô Mô tả. */
  onUse: (description: string) => void;
}) {
  const styleInputId = useId();
  const [stylePrompt, setStylePrompt] = useState("");
  const [triedWithoutInput, setTriedWithoutInput] = useState(false);
  const draft = useMutation({ mutationFn: draftEventDescription });
  const hasTitle = title.trim() !== "";
  const hasVenue = !!venueName;
  const ready = hasTitle && hasVenue;
  const missingMessage =
    !hasTitle && !hasVenue
      ? "Vui lòng nhập Tên sự kiện và chọn Địa điểm trước khi dùng gợi ý mô tả bằng AI."
      : !hasTitle
        ? "Vui lòng nhập Tên sự kiện để dùng gợi ý mô tả bằng AI."
        : !hasVenue
          ? "Vui lòng chọn Địa điểm để dùng gợi ý mô tả bằng AI."
          : null;
  const showMissingAlert = triedWithoutInput && !ready && !!missingMessage;
  const result = draft.data;
  const hasText = current.trim() !== "";
  const apply = (description: string) => {
    onUse(description);
    draft.reset();
  };

  const togglePreset = (prompt: string) => {
    setStylePrompt((prev) => (prev.trim() === prompt ? "" : prompt));
  };

  const run = () => {
    if (!ready) {
      setTriedWithoutInput(true);
      return;
    }
    setTriedWithoutInput(false);
    const trimmedStyle = stylePrompt.trim();
    draft.mutate({
      title: title.trim(),
      venue: venueName ?? "",
      ...(trimmedStyle ? { style_prompt: trimmedStyle } : {}),
    });
  };

  const templateNote =
    result?.mode === "TEMPLATE"
      ? `${result.reason === "INJECTION_SUSPECTED" ? INJECTION_TEMPLATE_NOTE : TEMPLATE_NOTE} `
      : "";

  return (
    <div
      role="group"
      aria-label="Gợi ý mô tả bằng AI"
      className="flex flex-col gap-3 rounded-[1.125rem] border-2 border-dashed border-foreground/20 p-4"
    >
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={styleInputId} className="text-sm font-semibold text-foreground">
            Phong cách / ngữ điệu mong muốn{" "}
            <span className="font-normal text-muted-foreground">(tùy chọn)</span>
          </label>
          {stylePrompt.length > 0 ? (
            <span className="text-xs text-muted-foreground">
              {stylePrompt.length}/{STYLE_PROMPT_MAX_CHARS}
            </span>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Gợi ý phong cách nhanh">
          {STYLE_PRESETS.map((preset) => {
            const active = stylePrompt.trim() === preset.prompt;
            return (
              <button
                key={preset.label}
                type="button"
                aria-pressed={active}
                onClick={() => togglePreset(preset.prompt)}
                className={cn(
                  "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                  active
                    ? "border-foreground bg-foreground text-background"
                    : "border-foreground/20 bg-background text-foreground/85 hover:border-foreground/50 hover:bg-accent/50",
                )}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-2">
          <input
            id={styleInputId}
            type="text"
            value={stylePrompt}
            maxLength={STYLE_PROMPT_MAX_CHARS}
            onChange={(e) => setStylePrompt(e.target.value)}
            placeholder="Ví dụ: Sôi động, trẻ trung, hướng tới sinh viên yêu nhạc indie…"
            className="h-10 w-full rounded-[0.75rem] border-2 border-foreground/15 bg-background px-3 text-sm text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
          />
          {stylePrompt.length > 0 ? (
            <Button type="button" variant="ghost" size="sm" onClick={() => setStylePrompt("")}>
              Xóa
            </Button>
          ) : null}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={draft.isPending}
          aria-disabled={!ready || draft.isPending}
          onClick={run}
          className={cn(!ready && "opacity-75")}
        >
          <Sparkles aria-hidden="true" />
          {draft.isPending ? "Đang gợi ý…" : "Gợi ý mô tả bằng AI"}
        </Button>
        {!ready && missingMessage && !showMissingAlert ? (
          <p className="m-0 text-sm font-medium text-foreground/80">{missingMessage}</p>
        ) : null}
      </div>
      {showMissingAlert && missingMessage ? <Alert>{missingMessage}</Alert> : null}
      {draft.isError ? <Alert>{organizerAiErrorMessage(draft.error)}</Alert> : null}
      {result ? (
        <div className="flex flex-col gap-3 rounded-[0.75rem] bg-accent/40 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="strong">Bản nháp</Badge>
            {result.mode === "TEMPLATE" ? <Badge tone="muted">Bản mẫu</Badge> : null}
          </div>
          <p className="m-0 whitespace-pre-line leading-relaxed">{result.text}</p>
          <p className="m-0 text-sm text-muted-foreground">
            {templateNote}
            {result.notice}
          </p>
          <div className="flex flex-wrap gap-3">
            {hasText ? (
              <>
                <Button type="button" size="sm" onClick={() => apply(result.text)}>
                  Thay mô tả hiện tại
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => apply(`${current.trimEnd()}\n\n${result.text}`)}
                >
                  Thêm vào cuối mô tả
                </Button>
              </>
            ) : (
              <Button type="button" size="sm" onClick={() => apply(result.text)}>
                Dùng bản nháp này
              </Button>
            )}
            <Button type="button" variant="ghost" size="sm" onClick={() => draft.reset()}>
              Bỏ
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
