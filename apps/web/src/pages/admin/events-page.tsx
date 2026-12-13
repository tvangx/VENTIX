import { Alert } from "@/components/ui/alert";
import { Badge, EmptyState, InfoGrid, Panel } from "@/components/ui/panel";
import { useMemo, useState, type FormEvent } from "react";
import { SeatMapCanvas } from "@/components/seat-map/seat-map-canvas";
import { Button } from "@/components/ui/button";
import { useDecideEvent, useEventReview, useOrganizerProfile, usePendingEvents } from "@/lib/admin";
import type { EventSchemas } from "@/lib/api";
import { formatDateTime, formatShortDateTime, formatVnd } from "@/lib/catalog/format";
import { isSafeImageUrl, tierTones } from "@/lib/catalog/sale";
import { TIER_COLORS } from "@/lib/seatmap/colors";
import { buildGeometry } from "@/lib/seatmap/geometry";
import { parseAnyLayout } from "@/lib/seatmap/layout";
import { TextAreaField } from "@/components/ui/form-fields";
import { PagedList } from "@/components/ui/paged-list";
import { ActionError, AdminPage, QueryState } from "./admin-layout";

type Review = EventSchemas["schemas"]["EventReviewResponse"];

const NO_STATUS = new Map<string, never>();
const NO_SELECTION = new Set<string>();
const noop = () => undefined;
const count = (value: number) => value.toLocaleString("vi-VN");

const DECISION_LABEL: Record<Decision, string> = { APPROVED: "Đã duyệt", REJECTED: "Đã từ chối" };

type Decision = "APPROVED" | "REJECTED";
interface Decided {
  review: Review;
  status: Decision;
}

/**
 * Sự kiện chờ duyệt. Duyệt / từ chối xong, sự kiện vẫn ở lại danh sách (đổi trạng thái, không còn nút
 * quyết định) cho tới khi rời trang, kèm thông báo kết quả.
 */
export function AdminEventsPage() {
  const [openId, setOpenId] = useState<string>();
  const [decided, setDecided] = useState<ReadonlyMap<string, Decided>>(new Map());
  const [notice, setNotice] = useState<string | null>(null);
  const onDecided = (review: Review, status: Decision) => {
    setDecided((all) => new Map(all).set(review.id, { review, status }));
    setOpenId(review.id);
    setNotice(
      status === "APPROVED"
        ? `Đã duyệt sự kiện “${review.title}”. Ban tổ chức đã có thể công khai.`
        : `Đã từ chối sự kiện “${review.title}”. Ban tổ chức sẽ thấy lý do để sửa lại.`,
    );
  };
  return (
    <AdminPage title="Duyệt" emphasis="sự kiện">
      {notice ? <Alert tone="success">{notice}</Alert> : null}
      <QueryState query={usePendingEvents()}>
        {(pending) => {
          const items = [
            ...pending.map((event) => ({ id: event.id, title: event.title })),
            ...[...decided.values()]
              .filter(({ review }) => !pending.some((event) => event.id === review.id))
              .map(({ review }) => ({ id: review.id, title: review.title })),
          ];
          const open = items.find((event) => event.id === openId) ?? items[0];
          if (!open) return <EmptyState>Không có sự kiện nào chờ duyệt.</EmptyState>;
          const done = decided.get(open.id);
          return (
            <>
              {items.length > 1 ? (
                <PagedList items={items} label="sự kiện chờ duyệt">
                  {(visible) => (
                    <div
                      role="group"
                      aria-label="Sự kiện chờ duyệt"
                      className="flex flex-wrap gap-2"
                    >
                      {visible.map((event) => {
                        const status = decided.get(event.id)?.status;
                        return (
                          <Button
                            key={event.id}
                            type="button"
                            size="sm"
                            variant={event === open ? "default" : "outline"}
                            aria-pressed={event === open}
                            onClick={() => setOpenId(event.id)}
                            className="max-w-[18rem]"
                          >
                            <span className="truncate">{event.title}</span>
                            {status ? (
                              <span className="shrink-0 font-semibold opacity-75">
                                · {DECISION_LABEL[status]}
                              </span>
                            ) : null}
                          </Button>
                        );
                      })}
                    </div>
                  )}
                </PagedList>
              ) : null}
              {done ? (
                <div className="flex flex-wrap items-start gap-6">
                  <EventSummary event={done.review} />
                  <Panel
                    title="Quyết định"
                    actions={
                      <Badge tone={done.status === "APPROVED" ? "positive" : "muted"}>
                        {DECISION_LABEL[done.status]}
                      </Badge>
                    }
                    className="flex-[1_1_17.5rem] lg:sticky lg:top-6"
                  >
                    <p className="m-0">
                      Trạng thái: <b>{DECISION_LABEL[done.status]}</b>
                    </p>
                  </Panel>
                </div>
              ) : (
                <EventReview key={open.id} id={open.id} onDecided={onDecided} />
              )}
            </>
          );
        }}
      </QueryState>
    </AdminPage>
  );
}

function EventReview({
  id,
  onDecided,
}: {
  id: string;
  onDecided: (review: Review, status: Decision) => void;
}) {
  const decide = useDecideEvent();
  return (
    <QueryState query={useEventReview(id)}>
      {(event) => {
        // mutateAsync: danh sách chờ duyệt tải lại xong thì thẻ này đã rời màn hình, callback của
        // mutate() sẽ không chạy. Lỗi đã hiện qua decide.isError.
        const send = (decision: Decision, reason?: string) =>
          void decide
            .mutateAsync({ id, version: event.version, decision, reason })
            .then(() => onDecided(event, decision))
            .catch(() => undefined);
        const reject = (form: FormEvent<HTMLFormElement>) => {
          form.preventDefault();
          send("REJECTED", String(new FormData(form.currentTarget).get("reason")));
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
                    onClick={() => send("APPROVED")}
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
  const bannerUrl = event.banner_url;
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
