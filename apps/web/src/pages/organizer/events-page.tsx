import { CalendarDays } from "lucide-react";
import { Badge, EmptyState } from "@/components/ui/panel";
import { Alert } from "@/components/ui/alert";
import { Link } from "react-router-dom";
import { CancelEvent } from "./cancel-event";
import { Button } from "@/components/ui/button";
import { PagedList } from "@/components/ui/paged-list";
import { formatDateTime, formatDayMonth } from "@/lib/catalog/format";
import { isEditable, STATUS_LABEL, useOrgEvents, type OrgEvent } from "@/lib/organizer/api";
import { organizerErrorMessage } from "@/lib/organizer/errors";
import { useOrganizer } from "./organizer-context";

const STATUS_TONE: Record<OrgEvent["status"], "neutral" | "positive" | "strong" | "muted"> = {
  DRAFT: "muted",
  PENDING: "neutral",
  APPROVED: "positive",
  REJECTED: "neutral",
  PUBLISHED: "strong",
  ENDED: "muted",
  CANCELLED: "muted",
};

/** Danh sách sự kiện của ban tổ chức, mới sửa gần nhất lên đầu. */
export function OrganizerEventsPage() {
  const { organizerId } = useOrganizer();
  const events = useOrgEvents(organizerId);
  const items = [...(events.data ?? [])].sort((a, b) => b.updated_at.localeCompare(a.updated_at));

  return (
    <section className="flex w-full flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-foreground/10 pb-5">
        <h1 className="m-0 text-4xl leading-[0.9] font-extrabold tracking-[-0.05em] md:text-[2.75rem]">
          Sự kiện <span className="font-serif font-medium text-emphasis italic">của bạn</span>
        </h1>
        <Button asChild size="lg">
          <Link to="/organizer/events/new">+ Tạo sự kiện</Link>
        </Button>
      </div>

      {events.isPending ? <p role="status">Đang tải sự kiện…</p> : null}
      {events.isError ? (
        <Alert
          action={
            <Button variant="paper" size="sm" onClick={() => void events.refetch()}>
              Thử lại
            </Button>
          }
        >
          {organizerErrorMessage(events.error)}
        </Alert>
      ) : null}
      {events.data && items.length === 0 ? (
        <EmptyState>Chưa có sự kiện nào. Bấm “Tạo sự kiện” để bắt đầu.</EmptyState>
      ) : null}

      {items.length > 0 ? (
        <PagedList items={items} label="sự kiện">
          {(visible) => (
            <ul aria-label="Danh sách sự kiện" className="m-0 flex list-none flex-col gap-3 p-0">
              {visible.map((event) => (
                <li
                  key={event.id}
                  className="lift group flex flex-wrap items-center justify-between gap-4 rounded-[1.125rem] border border-foreground/12 bg-card py-4 pr-5 pl-4 shadow-[0_14px_34px_-28px_rgb(0_0_0/0.55)] hover:border-emphasis/50"
                >
                  <div className="flex min-w-0 items-center gap-4">
                    <span
                      aria-hidden="true"
                      className="flex size-14 shrink-0 flex-col items-center justify-center rounded-[0.875rem] bg-secondary leading-none text-secondary-foreground transition-colors group-hover:bg-tier-2 group-hover:text-tier-2-foreground"
                    >
                      <b className="text-xl">{formatDayMonth(event.start_at).slice(0, 2)}</b>
                      <span className="mt-0.5 text-[0.6875rem] font-semibold">
                        th {Number(formatDayMonth(event.start_at).slice(3))}
                      </span>
                    </span>
                    <div className="flex min-w-0 flex-col gap-1">
                      <b className="text-xl break-words">{event.title}</b>
                      <span className="inline-flex items-center gap-1.5 text-[0.9375rem] text-muted-foreground">
                        <CalendarDays aria-hidden="true" className="size-4" />
                        {formatDateTime(event.start_at)}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <Badge tone={STATUS_TONE[event.status]}>{STATUS_LABEL[event.status]}</Badge>
                    <Button asChild variant="outline" size="sm">
                      <Link
                        to={`/organizer/events/${event.id}`}
                        aria-label={`${isEditable(event.status) ? "Tiếp tục" : "Xem"} ${event.title}`}
                      >
                        {isEditable(event.status) ? "Tiếp tục" : "Xem"}
                      </Link>
                    </Button>
                  </div>
                  <CancelEvent organizerId={organizerId} event={event} />
                </li>
              ))}
            </ul>
          )}
        </PagedList>
      ) : null}
    </section>
  );
}
