import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Badge, Panel } from "@/components/ui/panel";
import {
  draftEventDescription,
  ORGANIZER_AI_NOTICE,
  organizerAiErrorMessage,
  summarizeEventSales,
} from "@/lib/ai/client";
import { useCategories } from "@/lib/ai/queries";

// Công cụ AI cho ban tổ chức (F19, AI-15). Chỉ chạy khi organizer bấm nút (không tự gọi LLM), kết
// quả luôn là bản nháp để organizer tự quyết định dùng và sửa. AI lỗi thì backend trả bản mẫu.

const TEMPLATE_NOTE =
  "AI chưa tạo được nội dung phù hợp (hoặc tạm thời không khả dụng) nên đây là bản mẫu cố định.";

/**
 * Gợi ý mô tả sự kiện từ tên, địa điểm và thể loại (tùy chọn) trong bước "Thông tin sự kiện".
 * Ô Mô tả đã có chữ thì organizer chọn thay hẳn hay thêm vào cuối, không ghi đè ngầm (review AI-15).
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
  const categories = useCategories();
  const [category, setCategory] = useState("");
  const draft = useMutation({ mutationFn: draftEventDescription });
  const ready = title.trim() !== "" && !!venueName;
  const result = draft.data;
  const hasText = current.trim() !== "";
  const apply = (description: string) => {
    onUse(description);
    draft.reset();
  };

  const run = () =>
    draft.mutate({
      title: title.trim(),
      venue: venueName ?? "",
      ...(category ? { category } : {}),
    });

  return (
    <div
      role="group"
      aria-label="Gợi ý mô tả bằng AI"
      className="flex flex-col gap-3 rounded-[1.125rem] border-2 border-dashed border-foreground/20 p-4"
    >
      <div className="flex flex-wrap items-end gap-3">
        {categories.data && categories.data.length > 0 ? (
          <label className="flex flex-col gap-1.5 text-sm font-semibold">
            Thể loại (cho AI)
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="h-10 cursor-pointer rounded-[0.75rem] border-2 border-foreground/15 bg-background px-3 font-normal"
            >
              <option value="">Không chọn</option>
              {categories.data.map((c) => (
                <option key={c.slug} value={c.slug}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!ready || draft.isPending}
          onClick={run}
        >
          <Sparkles aria-hidden="true" />
          {draft.isPending ? "Đang gợi ý…" : "Gợi ý mô tả bằng AI"}
        </Button>
      </div>
      <p className="m-0 text-sm text-muted-foreground">
        {ready ? ORGANIZER_AI_NOTICE : "Nhập tên sự kiện và chọn địa điểm để AI gợi ý mô tả."}
      </p>
      {draft.isError ? <Alert>{organizerAiErrorMessage(draft.error)}</Alert> : null}
      {result ? (
        <div className="flex flex-col gap-3 rounded-[0.75rem] bg-accent/40 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="strong">Bản nháp</Badge>
            {result.mode === "TEMPLATE" ? <Badge tone="muted">Bản mẫu</Badge> : null}
          </div>
          <p className="m-0 whitespace-pre-line leading-relaxed">{result.text}</p>
          <p className="m-0 text-sm text-muted-foreground">
            {result.mode === "TEMPLATE" ? `${TEMPLATE_NOTE} ` : ""}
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

/** Tóm tắt bán vé một sự kiện bằng lời; số liệu gốc hiện ngay bên dưới để đối chiếu. */
export function SalesSummaryPanel({ eventId }: { eventId: string }) {
  const summary = useMutation({ mutationFn: () => summarizeEventSales(eventId) });
  const vnd = (n: number) => `${n.toLocaleString("vi-VN")} VND`;

  return (
    <Panel
      title="Tóm tắt bằng AI"
      description={ORGANIZER_AI_NOTICE}
      actions={
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={summary.isPending}
          onClick={() => summary.mutate()}
        >
          <Sparkles aria-hidden="true" />
          {summary.isPending ? "Đang tóm tắt…" : summary.data ? "Tóm tắt lại" : "Tạo tóm tắt"}
        </Button>
      }
    >
      {summary.isError ? <Alert>{organizerAiErrorMessage(summary.error)}</Alert> : null}
      {summary.data ? (
        <div className="flex flex-col gap-3">
          {summary.data.mode === "TEMPLATE" ? (
            <div>
              <Badge tone="muted">Bản mẫu</Badge>
            </div>
          ) : null}
          <p className="m-0 leading-relaxed">{summary.data.text}</p>
          <dl className="m-0 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
            {(
              [
                ["Vé đã bán", summary.data.figures.tickets_sold.toLocaleString("vi-VN")],
                ["Doanh thu gộp", vnd(summary.data.figures.gross_vnd)],
                ["Từ vé", vnd(summary.data.figures.ticket_gross_vnd)],
                ["Từ merch", vnd(summary.data.figures.merch_gross_vnd)],
                ["VAT", vnd(summary.data.figures.vat_vnd)],
                ["Doanh thu thuần", vnd(summary.data.figures.net_vnd)],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="flex justify-between gap-4">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="m-0 font-semibold tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="m-0 text-sm text-muted-foreground">
            {summary.data.mode === "TEMPLATE" ? `${TEMPLATE_NOTE} ` : ""}
            {summary.data.notice}
          </p>
        </div>
      ) : summary.isError ? null : (
        <p className="m-0 text-muted-foreground">
          Bấm “Tạo tóm tắt” để AI diễn đạt số liệu bán vé của sự kiện này thành vài câu.
        </p>
      )}
    </Panel>
  );
}
