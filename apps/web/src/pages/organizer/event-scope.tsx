import { EmptyState } from "@/components/ui/panel";
import { Fragment, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { formatDate } from "@/lib/catalog/format";
import { useOrgEvents, type OrgEvent } from "@/lib/organizer/api";
import { QueryState } from "../admin/admin-layout";
import { useOrganizer } from "./organizer-context";

/** Trang làm việc theo từng sự kiện: tiêu đề, ô chọn sự kiện (giữ trên URL) và nội dung. */
export function EventScope({
  title,
  accepts = () => true,
  empty,
  heading = "h1",
  children,
}: {
  /** Không có thì lấy tên sự kiện. */
  title?: string;
  accepts?: (event: OrgEvent) => boolean;
  empty: string;
  /** h2 khi trang đã có h1 riêng (trang tổng quan). */
  heading?: "h1" | "h2";
  children: (event: OrgEvent) => ReactNode;
}) {
  const { organizerId } = useOrganizer();
  const [params, setParams] = useSearchParams();
  const query = useOrgEvents(organizerId);
  const Heading = heading;

  return (
    <QueryState query={query}>
      {(all) => {
        const events = all.filter(accepts).sort((a, b) => a.start_at.localeCompare(b.start_at));
        // Mặc định: sự kiện sắp diễn ra gần nhất, không có thì sự kiện cuối danh sách.
        const event =
          events.find((e) => e.id === params.get("event")) ??
          events.find(
            (e) => e.status === "PUBLISHED" && Date.parse(e.end_at) > query.dataUpdatedAt,
          ) ??
          events[events.length - 1];
        if (!event) return <EmptyState>{empty}</EmptyState>;
        return (
          <div className="flex w-full flex-col gap-6">
            <div className="flex flex-col items-start gap-3 border-b border-foreground/10 pb-5">
              <Heading className="m-0 text-[2.5rem] leading-[0.95] font-extrabold tracking-[-0.05em] break-words md:text-[2.5rem]">
                {title ?? event.title}
              </Heading>
              <select
                aria-label="Sự kiện"
                value={event.id}
                onChange={(e) => setParams({ event: e.target.value })}
                className="h-11 max-w-full cursor-pointer rounded-full border-2 border-foreground/15 bg-card px-4 font-bold text-card-foreground outline-none transition-colors hover:border-emphasis focus-visible:ring-[3px] focus-visible:ring-ring"
              >
                {events.map((e) => (
                  <option key={e.id} value={e.id}>
                    {formatDate(e.start_at)} · {e.title}
                  </option>
                ))}
              </select>
            </div>
            <Fragment key={event.id}>{children(event)}</Fragment>
          </div>
        );
      }}
    </QueryState>
  );
}
