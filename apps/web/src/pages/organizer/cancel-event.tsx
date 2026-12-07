import { useState, type FormEvent } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { CANCELLABLE, useCancelEvent, type OrgEvent } from "@/lib/organizer/api";
import { organizerErrorMessage } from "@/lib/organizer/errors";
import { TextAreaField } from "./wizard/form-parts";

// Hủy sự kiện: xác nhận hai bước (mở form, rồi đánh dấu đã hiểu hậu quả) và bắt buộc lý do. Sự kiện
// đã công khai thì vé đã bán bị hủy và đơn được hoàn tiền tự động — không hoàn tác được.

export function CancelEvent({ organizerId, event }: { organizerId: string; event: OrgEvent }) {
  const cancel = useCancelEvent(organizerId);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [understood, setUnderstood] = useState(false);
  const [error, setError] = useState<string>();
  if (!CANCELLABLE.includes(event.status)) return null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) {
      setError("Nhập lý do hủy");
      return;
    }
    if (!understood) {
      setError("Đánh dấu xác nhận trước khi hủy");
      return;
    }
    setError(undefined);
    cancel.mutate({ id: event.id, version: event.version, reason: reason.trim() });
  };

  if (!open) {
    return (
      <Button
        type="button"
        size="sm"
        variant="ghost"
        aria-label={`Hủy sự kiện ${event.title}`}
        onClick={() => setOpen(true)}
      >
        Hủy sự kiện
      </Button>
    );
  }

  return (
    <form
      noValidate
      onSubmit={submit}
      aria-label={`Hủy sự kiện ${event.title}`}
      className="flex w-full flex-col gap-3 rounded-[1rem] border-2 border-destructive/40 bg-destructive-soft p-4"
    >
      <TextAreaField
        label="Lý do hủy"
        value={reason}
        maxLength={1000}
        rows={2}
        onChange={(e) => setReason(e.target.value)}
      />
      <label className="flex items-start gap-2 text-[0.9375rem]">
        <input
          type="checkbox"
          checked={understood}
          onChange={(e) => setUnderstood(e.target.checked)}
          className="mt-1 size-4"
        />
        <span>
          Tôi hiểu sự kiện sẽ bị hủy vĩnh viễn
          {event.status === "PUBLISHED"
            ? "; vé đã bán bị hủy và mọi đơn đã thanh toán được hoàn tiền."
            : "."}
        </span>
      </label>
      {error ? <Alert>{error}</Alert> : null}
      {cancel.isError ? <Alert>{organizerErrorMessage(cancel.error)}</Alert> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" variant="destructive" disabled={cancel.isPending}>
          {cancel.isPending ? "Đang hủy…" : "Xác nhận hủy sự kiện"}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
          Không hủy
        </Button>
      </div>
    </form>
  );
}
