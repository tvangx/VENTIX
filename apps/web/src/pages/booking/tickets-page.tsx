import { useState } from "react";
import { Link } from "react-router-dom";
import { useQueries } from "@tanstack/react-query";
import { QRCodeSVG } from "qrcode.react";
import { StageBeams } from "@/components/brand/stage-beams";
import { Button } from "@/components/ui/button";
import { formatDateTime, formatDayMonth, mapsUrl } from "@/lib/catalog/format";
import { eventDetailOptions, useNow } from "@/lib/catalog/queries";
import type { CatalogDetail } from "@/lib/catalog/sale";
import { seatName } from "@/lib/seatmap/geometry";
import { usePublicSeats } from "@/lib/seatmap/seat-ids";
import {
  calendarUrl,
  ticketGroup,
  useTicketToken,
  useTickets,
  type Ticket,
  type TicketGroup,
} from "@/lib/tickets/tickets";
import { cn } from "@/lib/utils";

const GROUPS: [TicketGroup, string, string][] = [
  ["upcoming", "Sắp tới", "Chưa có vé sắp tới. Vé vừa mua sẽ hiện ở đây sau vài giây."],
  ["resale", "Đang bán lại", "Không có vé nào đang bán lại."],
  ["past", "Đã qua", "Chưa có vé đã qua."],
];
const STATUS_LABEL: Record<Ticket["status"], string> = {
  ACTIVE: "Vé hợp lệ",
  FROZEN: "Vé đang bán lại",
  CHECKED_IN: "Vé đã soát",
  REVOKED: "Vé đã bị thu hồi",
  REFUNDED: "Vé đã hoàn tiền",
};

/** Ví vé (V-105 `Tickets-D`/`Tickets-M`). */
export function TicketsPage() {
  const tickets = useTickets();
  const now = useNow(60_000);
  const [group, setGroup] = useState<TicketGroup>("upcoming");
  const [openId, setOpenId] = useState<string>();
  const eventIds = [...new Set((tickets.data ?? []).map((ticket) => ticket.event_id))];
  const events = useQueries({ queries: eventIds.map(eventDetailOptions) });
  const eventOf = (ticket: Ticket) => events[eventIds.indexOf(ticket.event_id)]?.data;

  const loading = tickets.isPending || events.some((event) => event.isPending);
  const startOf = (ticket: Ticket) => eventOf(ticket)?.start_at ?? "";
  const sorted = [...(tickets.data ?? [])].sort((a, b) => startOf(a).localeCompare(startOf(b)));
  const inGroup = (id: TicketGroup) =>
    sorted.filter((ticket) => ticketGroup(ticket, eventOf(ticket), now) === id);
  const shown = inGroup(group);
  const open = shown.find((ticket) => ticket.id === openId) ?? shown[0];
  const others = shown.filter((ticket) => ticket !== open);

  return (
    <div>
      <section className="relative overflow-hidden bg-stage text-stage-foreground">
        <StageBeams />
        <div className="relative mx-auto flex max-w-[1312px] flex-col gap-10 px-4 pt-6 pb-14 md:gap-14 md:px-8 md:pt-8 md:pb-24 xl:px-16">
          <div className="flex flex-wrap items-end justify-between gap-6">
            <h1 className="m-0 text-[60px] leading-[0.86] font-extrabold tracking-[-0.055em] md:text-[104px]">
              Vé <span className="font-serif font-medium text-stage-emphasis italic">của tôi</span>
            </h1>
            <div role="group" aria-label="Lọc vé" className="flex flex-wrap gap-2 md:gap-3">
              {GROUPS.map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={group === id}
                  onClick={() => setGroup(id)}
                  className={cn(
                    "h-11 cursor-pointer px-2.5 text-sm font-bold outline-none focus-visible:ring-4 focus-visible:ring-ring md:h-12 md:px-5 md:text-base",
                    group === id
                      ? "-rotate-2 bg-tier-1 text-tier-1-foreground"
                      : "border-2 border-dashed border-current",
                  )}
                >
                  {label}
                  {loading ? "" : ` · ${inGroup(id).length}`}
                </button>
              ))}
            </div>
          </div>

          {tickets.isError && !tickets.data ? (
            <div className="flex flex-col items-start gap-4">
              <p role="alert" className="m-0 text-lg font-bold">
                Lỗi: chưa tải được vé.
              </p>
              <Button type="button" onClick={() => void tickets.refetch()}>
                Thử lại
              </Button>
            </div>
          ) : loading ? (
            <p role="status" className="m-0 text-lg">
              Đang tải vé…
            </p>
          ) : open ? (
            <TicketPass key={open.id} ticket={open} event={eventOf(open)} />
          ) : (
            <div className="flex flex-col items-start gap-4">
              <p className="m-0 text-lg">{GROUPS.find(([id]) => id === group)?.[2]}</p>
              <Button asChild>
                <Link to="/explore">Khám phá sự kiện</Link>
              </Button>
            </div>
          )}
        </div>
      </section>

      {!loading && others.length > 0 ? (
        <section className="mx-auto flex max-w-[1312px] flex-col gap-7 px-4 py-12 md:px-8 md:py-20 xl:px-16">
          <h2 className="m-0 text-[32px] font-extrabold tracking-[-0.05em] md:text-[56px]">
            Vé <span className="font-serif font-medium text-emphasis italic">khác</span>
          </h2>
          <ul className="m-0 grid list-none gap-5 p-0 md:grid-cols-2 md:gap-7 lg:grid-cols-3">
            {others.map((ticket, i) => (
              <li key={ticket.id}>
                <OtherTicket
                  ticket={ticket}
                  event={eventOf(ticket)}
                  className={
                    i % 2
                      ? "rotate-1 bg-tier-3 text-tier-3-foreground"
                      : "-rotate-1 bg-tier-1 text-tier-1-foreground"
                  }
                  onOpen={() => {
                    setOpenId(ticket.id);
                    window.scrollTo({ top: 0 });
                  }}
                />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function usePlace(ticket: Ticket, event: CatalogDetail | undefined) {
  const seats = usePublicSeats(
    ticket.event_id,
    event?.seat_map?.version,
    ticket.item_type === "TICKET_SEAT",
  );
  const seat = seats.data?.find((item) => item.seat_id === ticket.seat_id);
  const classId = seat?.ticket_class_id ?? ticket.ref_id;
  const className = event?.ticket_classes.find((tc) => tc.id === classId)?.name;
  return { seat, className, loading: seats.isLoading };
}

function TicketPass({ ticket, event }: { ticket: Ticket; event: CatalogDetail | undefined }) {
  const { seat, className, loading } = usePlace(ticket, event);
  const place: [string, string | number | undefined][] = [
    ["Hạng", className],
    ["Block", seat?.zone_name],
    ["Khu", seat?.block_name],
    ["Hàng", seat?.row_label],
    ["Ghế", seat?.seat_no],
  ];
  return (
    <article aria-label="Vé đang mở" className="relative">
      <div aria-hidden="true" className="absolute inset-x-2 -inset-y-2 -rotate-2 bg-tier-3" />
      <div aria-hidden="true" className="absolute inset-x-1 -inset-y-1 rotate-1 bg-tier-1" />
      <div className="relative flex flex-col bg-tier-2 text-tier-2-foreground lg:flex-row">
        <div className="flex min-w-0 flex-1 flex-col justify-center gap-6 px-5 py-6 md:px-9 md:py-9">
          <div>
            {event ? (
              <p className="m-0 text-sm font-semibold md:text-[17px]">
                {formatDateTime(event.start_at)} · {event.venue.name}
              </p>
            ) : null}
            <h2 className="m-0 mt-2 text-[38px] leading-[0.95] font-extrabold tracking-[-0.05em] break-words md:text-[64px]">
              {event?.title ?? "Vé sự kiện"}
            </h2>
          </div>
          <dl className="m-0 flex flex-wrap gap-2 md:gap-3">
            {place.map(([label, value]) =>
              value === undefined && !loading ? null : (
                <div
                  key={label}
                  className="bg-white px-3 py-2 text-[#1c1c20] odd:-rotate-1 even:rotate-1 last:bg-tier-1 md:px-4 md:py-3"
                >
                  <dt className="text-[13px] font-semibold">{label}</dt>
                  <dd className="m-0 text-xl font-extrabold md:text-[28px]">{value ?? "…"}</dd>
                </div>
              ),
            )}
          </dl>
          {event ? (
            <div className="flex flex-wrap gap-2">
              <Button asChild variant="outline" size="sm">
                <a href={calendarUrl(event)} target="_blank" rel="noreferrer">
                  Thêm vào lịch
                </a>
              </Button>
              <Button asChild variant="outline" size="sm">
                <a href={mapsUrl(event.venue)} target="_blank" rel="noreferrer">
                  Chỉ đường
                </a>
              </Button>
            </div>
          ) : null}
        </div>
        <div
          aria-hidden="true"
          className="mx-5 border-t-[3px] border-dashed border-current lg:mx-0 lg:my-5 lg:border-t-0 lg:border-l-[3px]"
        />
        <div className="flex flex-col items-center justify-center gap-4 px-5 py-7 lg:w-[380px]">
          {ticket.status === "ACTIVE" ? (
            <TicketQr ticket={ticket} />
          ) : (
            <p className="m-0 text-2xl font-extrabold">{STATUS_LABEL[ticket.status]}</p>
          )}
        </div>
      </div>
    </article>
  );
}

function TicketQr({ ticket }: { ticket: Ticket }) {
  const token = useTicketToken(ticket);
  const now = useNow(1000);
  const code = token.data;

  // Cổng soát vé nhận cả mã của bước liền trước, nên mã cũ còn dùng được thêm một bước.
  if (!code || now >= code.expiresAt + code.stepMs) {
    if (token.isFetching && !token.isError) {
      return (
        <p role="status" className="m-0 text-lg">
          Đang lấy mã vé…
        </p>
      );
    }
    return (
      <>
        <p role="alert" className="m-0 max-w-[28ch] text-center text-lg font-bold">
          Chưa lấy được mã vé. Kiểm tra kết nối mạng rồi thử lại.
        </p>
        <Button type="button" variant="outline" onClick={() => void token.refetch()}>
          Thử lại
        </Button>
      </>
    );
  }

  const seconds = Math.min(
    Math.max(Math.ceil((code.expiresAt - now) / 1000), 0),
    code.stepMs / 1000,
  );
  return (
    <>
      <div className="rounded-[18px] bg-white p-4">
        <QRCodeSVG value={code.payload} size={250} title="Mã QR vé" className="block max-w-full" />
      </div>
      <div className="flex w-[282px] max-w-full flex-col gap-2">
        <div aria-hidden="true" className="h-2.5 overflow-hidden rounded-full bg-black/30">
          <div
            className="h-full bg-tier-1 transition-[width] duration-1000 ease-linear motion-reduce:transition-none"
            style={{ width: `${(seconds * 100_000) / code.stepMs}%` }}
          />
        </div>
        <p role="timer" className="m-0 text-center font-bold tabular-nums">
          {seconds > 0 ? `Mã đổi sau ${seconds} giây` : "Đang lấy mã mới…"}
        </p>
      </div>
      <p className="m-0 max-w-[26ch] text-center font-serif text-[17px] leading-snug italic">
        Ảnh chụp màn hình không dùng được. Tăng độ sáng khi soát vé.
      </p>
    </>
  );
}

function OtherTicket({
  ticket,
  event,
  className,
  onOpen,
}: {
  ticket: Ticket;
  event: CatalogDetail | undefined;
  className: string;
  onOpen: () => void;
}) {
  const place = usePlace(ticket, event);
  const seat = place.seat
    ? seatName({ rowLabel: place.seat.row_label, seatNo: place.seat.seat_no })
    : "";
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        "flex w-full cursor-pointer items-center gap-4 px-5 py-5 text-left outline-none focus-visible:ring-4 focus-visible:ring-ring",
        className,
      )}
    >
      <span className="min-w-0 flex-1">
        <span className="text-sm font-semibold">
          {event ? formatDayMonth(event.start_at) : "Vé"}
        </span>
        <b className="mt-1 block text-xl leading-tight font-extrabold">
          {event?.title ?? "Vé sự kiện"}
        </b>
        <span className="text-[15px]">
          {[place.className, seat].filter((part) => part).join(" · ")}
        </span>
      </span>
      <b className="border-l-[3px] border-dashed border-current py-3 pl-4">Mở</b>
    </button>
  );
}
