import { isSafeImageUrl } from "@/lib/catalog/sale";
import { EmptyState, InfoGrid, Panel } from "@/components/ui/panel";
import { useMemo, useState, type FormEvent } from "react";
import { SeatMapCanvas } from "@/components/seat-map/seat-map-canvas";
import { Button } from "@/components/ui/button";
import { useDecideEvent, useEventReview, useOrganizerProfile, usePendingEvents } from "@/lib/admin";
import type { EventSchemas } from "@/lib/api";
import { formatDateTime, formatShortDateTime, formatVnd } from "@/lib/catalog/format";
import { tierTones } from "@/lib/catalog/sale";
import { TIER_COLORS } from "@/lib/seatmap/colors";
import { buildGeometry } from "@/lib/seatmap/geometry";
import { parseAnyLayout } from "@/lib/seatmap/layout";
import { TextAreaField } from "../organizer/wizard/form-parts";
import { ActionError, AdminPage, QueryState } from "./admin-layout";

type Review = EventSchemas["schemas"]["EventReviewResponse"];

const NO_STATUS = new Map<string, never>();
const NO_SELECTION = new Set<string>();
const noop = () => undefined;
const count = (value: number) => value.toLocaleString("vi-VN");

export function AdminEventsPage() {
  const [openId, setOpenId] = useState<string>();
  return (
    <AdminPage
      title="Duyệt"
      emphasis="sự kiện"
      description="Kiểm tra thông tin, hạng vé, đợt mở bán và sơ đồ ghế trước khi cho sự kiện lên sàn."
    >
      <QueryState query={usePendingEvents()}>
        {(items) => {
          const open = items.find((event) => event.id === openId) ?? items[0];
          if (!open) return <EmptyState>Không có sự kiện nào chờ duyệt.</EmptyState>;
          return (
            <>
              {items.length > 1 ? (
                <div role="group" aria-label="Sự kiện chờ duyệt" className="flex flex-wrap gap-2">
                  {items.map((event) => (
                    <Button
                      key={event.id}
                      type="button"
                      size="sm"
                      variant={event === open ? "default" : "outline"}
                      aria-pressed={event === open}
                      onClick={() => setOpenId(event.id)}
                    >
                      {event.title}
                    </Button>
                  ))}
                </div>
              ) : null}
              <EventReview key={open.id} id={open.id} />
            </>
          );
        }}
      </QueryState>
    </AdminPage>
  );
}

function EventReview({ id }: { id: string }) {
  const decide = useDecideEvent();
  return (
    <QueryState query={useEventReview(id)}>
      {(event) => {
        const reject = (form: FormEvent<HTMLFormElement>) => {
          form.preventDefault();
          const reason = String(new FormData(form.currentTarget).get("reason"));
          decide.mutate({ id, version: event.version, decision: "REJECTED", reason });
        };
        return (
          <div className="flex flex-wrap items-start gap-6">
            <EventSummary event={event} />
            <Panel
              title="Quyết định"
              description="Từ chối cần ghi lý do để ban tổ chức sửa lại."
              className="flex-[1_1_17.5rem] lg:sticky lg:top-6"
            >
              <form onSubmit={reject} className="flex flex-col gap-5">
                <TextAreaField label="Lý do từ chối" name="reason" maxLength={1000} required />
                <ActionError show={decide.isError} />
                <div className="flex flex-wrap gap-3">
                  <Button type="submit" variant="outline" disabled={decide.isPending}>
                    Từ chối
                  </Button>
                  <Button
                    type="button"
                    disabled={decide.isPending}
                    onClick={() =>
                      decide.mutate({ id, version: event.version, decision: "APPROVED" })
                    }
                  >
                    Duyệt
                  </Button>
                </div>
              </form>
            </Panel>
          </div>
        );
      }}
    </QueryState>
  );
}

function EventSummary({ event }: { event: Review }) {
  const organizer = useOrganizerProfile(event.organizer_id).data;
  const geometry = useMemo(() => {
    const layout = event.seat_map ? parseAnyLayout(event.seat_map.layout) : null;
    return layout ? buildGeometry(layout) : null;
  }, [event]);
  const colors = useMemo(
    () =>
      new Map([...tierTones(event.ticket_classes)].map(([id, tone]) => [id, TIER_COLORS[tone]])),
    [event],
  );
  const total = event.ticket_classes.reduce((sum, item) => sum + item.capacity, 0);
  const facts = [
    ["Ban tổ chức", organizer?.company_name ?? "…"],
    ["Tổng vé", `${count(total)} / sức chứa ${count(event.venue.capacity)}`],
    ["Bắt đầu", formatDateTime(event.start_at)],
    ["Kết thúc", formatDateTime(event.end_at)],
    [
      "Địa điểm",
      <>
        {event.venue.name}
        <span className="block text-sm font-normal text-muted-foreground">
          {event.venue.address}
        </span>
      </>,
    ],
  ] as const;
  const rows: [string, string[]][] = [
    [
      "Hạng vé",
      event.ticket_classes.map(
        (item) => `${item.name}: ${formatVnd(item.price_vnd)} × ${count(item.capacity)}`,
      ),
    ],
    [
      "Mở bán",
      event.sale_phases.map((phase) =>
        [
          `${formatShortDateTime(phase.starts_at)} đến ${formatShortDateTime(phase.ends_at)}`,
          `${phase.per_user_limit} vé/người`,
          phase.queue_enabled && "phòng chờ",
          phase.require_kyc && "cần CCCD",
        ]
          .filter(Boolean)
          .join(" · "),
      ),
    ],
  ];
  // EventResponse hiện chỉ có banner_key; hiện ảnh khi BE bổ sung banner_url (xem run report).
  const bannerUrl = (event as { banner_url?: string | null }).banner_url;
  return (
    <Panel as="article" title={event.title} className="flex-[999_1_26.25rem]">
      {bannerUrl && isSafeImageUrl(bannerUrl) ? (
        <img
          src={bannerUrl}
          alt={`Banner của ${event.title}`}
          className="aspect-[16/9] w-full rounded-[0.875rem] bg-field object-cover"
        />
      ) : null}
      <InfoGrid items={facts} />
      {rows.map(([name, lines]) => (
        <div key={name} className="flex flex-col gap-2">
          <h3 className="m-0 text-xs font-semibold tracking-[0.06em] text-muted-foreground uppercase">
            {name}
          </h3>
          <ul className="m-0 flex list-none flex-col divide-y divide-foreground/10 rounded-[0.875rem] border border-foreground/12 p-0">
            {lines.map((line) => (
              <li key={line} className="px-4 py-2.5 font-semibold break-words">
                {line}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {event.description ? (
        <div className="flex flex-col gap-2">
          <h3 className="m-0 text-xs font-semibold tracking-[0.06em] text-muted-foreground uppercase">
            Mô tả
          </h3>
          <p className="m-0 rounded-[0.875rem] bg-field px-4 py-3 break-words whitespace-pre-line">
            {event.description}
          </p>
        </div>
      ) : null}
      {geometry ? (
        <div className="relative h-[20rem] overflow-hidden rounded-[1.5rem]">
          <SeatMapCanvas
            geometry={geometry}
            classColors={colors}
            statuses={NO_STATUS}
            selected={NO_SELECTION}
            onSeatPress={noop}
            label="Sơ đồ ghế"
            className="size-full"
          />
        </div>
      ) : null}
    </Panel>
  );
}
