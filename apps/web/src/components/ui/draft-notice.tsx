import { Alert } from "./alert";
import { Button } from "./button";
import type { DraftControls } from "@/lib/draft";

/** Báo form đang hiện nội dung nhập dở lần trước, kèm nút bỏ nháp. `drafts`: các phần nháp của form. */
export function DraftNotice({ drafts, note }: { drafts: DraftControls[]; note?: string }) {
  if (!drafts.some((draft) => draft.restored)) return null;
  return (
    <Alert
      tone="info"
      action={
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => drafts.forEach((draft) => draft.discard())}
        >
          Xóa nháp
        </Button>
      }
    >
      Đã lấy lại nội dung bạn nhập dở.{note ? ` ${note}` : ""}
    </Alert>
  );
}
