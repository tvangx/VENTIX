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
    <AdminPage title="Duyệt" emphasis="sự kiện">
      <QueryState query={usePendingEvents()}>
        {(items) => {
          const open = items.find((event) => event.id === openId) ?? items[0];
          if (!open) return <p className="m-0 text-lg">Không có sự kiện nào chờ duyệt.</p>;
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
          <div className="flex flex-wrap items-start gap-8">
            <EventSummary event={event} />
            <form onSubmit={reject} className="flex flex-[1_1_280px] flex-col gap-5">
              <TextAreaField label="Lý do từ chối" name="reason" maxLength={1000} required />
              <ActionError show={decide.isError} />
              <div className="flex gap-3">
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
  const rows: [string, string[]][] = [
    ["Ban tổ chức", [organizer?.company_name ?? "…"]],
    ["Thời gian", [`${formatDateTime(event.start_at)} đến ${formatDateTime(event.end_at)}`]],
    ["Địa điểm", [event.venue.name, event.venue.address]],
    ["Tổng vé", [`${count(total)} (sức chứa ${count(event.venue.capacity)})`]],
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
  return (
    <article className="flex min-w-0 flex-[999_1_420px] flex-col gap-5 bg-card p-5 text-card-foreground md:p-7">
      <h2 className="m-0 text-3xl leading-tight font-extrabold break-words">{event.title}</h2>
      <dl className="m-0 grid grid-cols-[96px_minmax(0,1fr)] gap-x-5 gap-y-3">
        {rows.map(([name, lines]) => (
          <div key={name} className="contents">
            <dt className="font-semibold">{name}</dt>
            <dd className="m-0 break-words">
              {lines.map((line) => (
                <div key={line}>{line}</div>
              ))}
            </dd>
          </div>
        ))}
      </dl>
      {event.description ? (
        <p className="m-0 break-words whitespace-pre-line">{event.description}</p>
      ) : null}
      {geometry ? (
        <div className="relative h-[320px] overflow-hidden rounded-[24px]">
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
    </article>
  );
}
