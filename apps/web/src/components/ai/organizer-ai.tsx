import { useId, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/panel";
import { draftEventDescription, organizerAiErrorMessage } from "@/lib/ai/client";
import { cn } from "@/lib/utils";

// Công cụ AI cho ban tổ chức (F19, AI-15): gợi ý bản nháp mô tả từ tên, địa điểm và prompt tự do
// của organizer (ý tưởng, khách mời, điểm nhấn, lịch trình, giọng điệu, bố cục…). Chỉ chạy khi
// organizer bấm nút (không tự gọi LLM), kết quả luôn là bản nháp để organizer tự duyệt và sửa.

const USER_PROMPT_MAX_CHARS = 1000;

const PROMPT_PRESETS = [
  {
    label: "Trẻ trung, sôi động",
    prompt:
      "Viết giọng trẻ trung, sôi động, hướng tới khán giả trẻ và nhấn mạnh không khí bùng nổ.",
  },
  {
    label: "Trang trọng, chuyên nghiệp",
    prompt:
      "Viết giọng trang trọng, chuyên nghiệp, tinh tế, phù hợp sự kiện nghệ thuật hoặc hội thảo.",
  },
  {
    label: "Nêu bật điểm nhấn",
    prompt:
      "Viết đoạn mở đầu ngắn gọn, sau đó liệt kê các điểm nhấn trải nghiệm bằng gạch đầu dòng.",
  },
  {
    label: "Ấm cúng, gần gũi",
    prompt: "Viết giọng ấm cúng, giàu cảm xúc, nhấn mạnh sự kết nối gần gũi với khán giả.",
  },
] as const;

const TEMPLATE_NOTE =
  "AI chưa tạo được nội dung phù hợp (hoặc tạm thời không khả dụng) nên đây là bản mẫu cố định.";
const INJECTION_TEMPLATE_NOTE =
  "Yêu cầu bạn nhập chứa nội dung không phù hợp nên hệ thống trả về bản mẫu cố định.";

/**
 * Gợi ý mô tả sự kiện từ tên, địa điểm và yêu cầu prompt tự do trong bước "Thông tin sự kiện"
 * (không để người dùng chọn thể loại để nhất quán với "Thể loại do AI tự phân loại" ở trang Khám
 * phá). Ô Mô tả đã có chữ thì organizer chọn thay hẳn hay thêm vào cuối, không ghi đè ngầm.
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
  const promptInputId = useId();
  const [userPrompt, setUserPrompt] = useState("");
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

  const togglePreset = (presetPrompt: string) => {
    setUserPrompt((prev) => (prev.trim() === presetPrompt ? "" : presetPrompt));
  };

  const run = () => {
    if (!ready) {
      setTriedWithoutInput(true);
      return;
    }
    setTriedWithoutInput(false);
    const trimmedPrompt = userPrompt.trim();
    draft.mutate({
      title: title.trim(),
      venue: venueName ?? "",
      ...(trimmedPrompt ? { prompt: trimmedPrompt } : {}),
    });
  };

  const onPromptKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && !draft.isPending) {
      event.preventDefault();
      run();
    }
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
          <label htmlFor={promptInputId} className="text-sm font-semibold text-foreground">
            Yêu cầu gợi ý cho AI{" "}
            <span className="font-normal text-muted-foreground">(tùy chọn)</span>
          </label>
          <div className="flex items-center gap-2">
            {userPrompt.length > 0 ? (
              <>
                <span className="text-xs text-muted-foreground">
                  {userPrompt.length}/{USER_PROMPT_MAX_CHARS}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  onClick={() => setUserPrompt("")}
                >
                  Xóa
                </Button>
              </>
            ) : null}
          </div>
        </div>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Mẫu yêu cầu nhanh">
          {PROMPT_PRESETS.map((preset) => {
            const active = userPrompt.trim() === preset.prompt;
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
        <textarea
          id={promptInputId}
          rows={3}
          value={userPrompt}
          maxLength={USER_PROMPT_MAX_CHARS}
          onChange={(e) => setUserPrompt(e.target.value)}
          onKeyDown={onPromptKeyDown}
          placeholder="Nhập ý tưởng và yêu cầu cho AI: nghệ sĩ/khách mời, điểm nhấn, lịch trình, dress code, đối tượng khán giả, giọng điệu, bố cục… (Ctrl+Enter để gợi ý)"
          className="min-h-[5.25rem] w-full resize-y rounded-[0.75rem] border-2 border-foreground/15 bg-background px-3 py-2 text-sm leading-relaxed text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
        />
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
