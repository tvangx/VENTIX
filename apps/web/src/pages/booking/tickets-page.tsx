import { Alert } from "@/components/ui/alert";
import { useState } from "react";
import { Link } from "react-router-dom";
import { useQueries } from "@tanstack/react-query";
import { QRCodeSVG } from "qrcode.react";
import { StageBeams } from "@/components/brand/stage-beams";
import { PickupPass } from "@/components/merch/pickup-pass";
import { Button } from "@/components/ui/button";
import { CarouselNav, SlideTrack } from "@/components/ui/carousel-nav";
import { PagedList } from "@/components/ui/paged-list";
import { formatDateTime, formatDayMonth, mapsUrl } from "@/lib/catalog/format";
import { eventDetailOptions, useNow } from "@/lib/catalog/queries";
import type { CatalogDetail } from "@/lib/catalog/sale";
import { useMyPickups } from "@/lib/merch/pickups";
import {
  bundleTickets,
  calendarUrl,
  ticketGroup,
  usePlace,
  useTicketToken,
  useTickets,
  type Ticket,
  type TicketBundle,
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
  const [openKey, setOpenKey] = useState<string>();
  const eventIds = [...new Set((tickets.data ?? []).map((ticket) => ticket.event_id))];
  const events = useQueries({ queries: eventIds.map(eventDetailOptions) });
  const eventOf = (ticket: Ticket) => events[eventIds.indexOf(ticket.event_id)]?.data;

  const loading = tickets.isPending || events.some((event) => event.isPending);
  const startOf = (ticket: Ticket) => eventOf(ticket)?.start_at ?? "";
  const sorted = [...(tickets.data ?? [])].sort((a, b) => startOf(a).localeCompare(startOf(b)));
  const inGroup = (id: TicketGroup) =>
    sorted.filter((ticket) => ticketGroup(ticket, eventOf(ticket), now) === id);
  const bundles = bundleTickets(inGroup(group), eventOf);
  const open = bundles.find((bundle) => bundle.key === openKey) ?? bundles[0];
  const others = bundles.filter((bundle) => bundle !== open);

  return (
    <div>
      <section className="relative overflow-hidden bg-stage text-stage-foreground">
        <StageBeams />
        <div className="relative mx-auto flex max-w-page flex-col gap-10 px-4 pt-6 pb-14 md:gap-14 md:px-8 md:pt-8 md:pb-24 xl:px-16">
          <div className="flex flex-wrap items-end justify-between gap-6">
            <h1 className="m-0 text-[2.75rem] leading-[0.86] font-extrabold tracking-[-0.055em] md:text-[4rem]">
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
              <Alert>Lỗi: chưa tải được vé.</Alert>
              <Button type="button" onClick={() => void tickets.refetch()}>
                Thử lại
              </Button>
            </div>
          ) : loading ? (
            <p role="status" className="m-0 text-lg">
              Đang tải vé…
            </p>
          ) : open ? (
            <TicketStack
              key={open.key}
              bundle={open}
              event={eventOf(open.tickets[0] as Ticket)}
              canResell={group === "upcoming"}
            />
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

      <MerchPickups />

      {!loading && others.length > 0 ? (
        <section className="mx-auto flex max-w-page flex-col gap-7 px-4 py-12 md:px-8 md:py-20 xl:px-16">
          <h2 className="m-0 text-[2rem] font-extrabold tracking-[-0.05em] md:text-[2.75rem]">
            Vé <span className="font-serif font-medium text-emphasis italic">khác</span>
          </h2>
          <PagedList items={others} label="vé" resetKey={group}>
            {(visible) => (
              <ul className="m-0 grid list-none gap-5 p-0 md:grid-cols-2 md:gap-7 lg:grid-cols-3">
                {visible.map((bundle, i) => (
                  <li key={bundle.key}>
                    <OtherTicket
                      bundle={bundle}
                      event={eventOf(bundle.tickets[0] as Ticket)}
                      className={
                        i % 2
                          ? "rotate-1 bg-tier-3 text-tier-3-foreground"
                          : "-rotate-1 bg-tier-1 text-tier-1-foreground"
                      }
                      onOpen={() => {
                        setOpenKey(bundle.key);
                        window.scrollTo({ top: 0, behavior: "smooth" });
                      }}
                    />
                  </li>
                ))}
              </ul>
            )}
          </PagedList>
        </section>
      ) : null}
    </div>
  );
}

/** Merch đã mua, chưa nhận xếp trước. Người chỉ mua merch cũng thấy dù không có vé nào. */
function MerchPickups() {
  const pickups = useMyPickups();
  const eventIds = [...new Set((pickups.data ?? []).map((pickup) => pickup.event_id))];
  const events = useQueries({ queries: eventIds.map(eventDetailOptions) });
  if (pickups.isError && !pickups.data) {
    return (
      <div className="mx-auto max-w-page px-4 pt-12 md:px-8 xl:px-16">
        <Alert
          action={
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void pickups.refetch()}
            >
              Thử lại
            </Button>
          }
        >
          Chưa tải được merch cần nhận.
        </Alert>
      </div>
    );
  }
  if (!pickups.data?.length) return null;
  const waiting = pickups.data.filter((pickup) => pickup.status === "PENDING");
  const closed = pickups.data.filter((pickup) => pickup.status !== "PENDING");
  return (
    <section
      aria-labelledby="merch-pickups"
      className="mx-auto flex max-w-page flex-col gap-7 px-4 pt-12 md:px-8 md:pt-20 xl:px-16"
    >
      <h2
        id="merch-pickups"
        className="m-0 text-[2rem] font-extrabold tracking-[-0.05em] md:text-[2.5rem]"
      >
        Merch <span className="font-serif font-medium text-emphasis italic">cần nhận</span>
      </h2>
      <PagedList items={[...waiting, ...closed]} label="merch cần nhận">
        {(visible) => (
          <ul className="m-0 grid list-none items-start gap-5 p-0 md:grid-cols-2 md:gap-7 lg:grid-cols-3">
            {visible.map((pickup) => (
              <li key={pickup.id}>
                <PickupPass
                  pickup={pickup}
                  eventTitle={events[eventIds.indexOf(pickup.event_id)]?.data?.title}
                />
              </li>
            ))}
          </ul>
        )}
      </PagedList>
    </section>
  );
}

/**
 * Nhóm vé cùng sự kiện, cùng ngày: các vé trượt ngang, chuyển bằng nút trước/sau, chấm chọn, hoặc vuốt
 * trên màn cảm ứng.
 */
function TicketStack({
  bundle,
  event,
  canResell,
}: {
  bundle: TicketBundle;
  event: CatalogDetail | undefined;
  canResell: boolean;
}) {
  const count = bundle.tickets.length;
  const [index, setIndex] = useState(0);
  const current = Math.min(index, count - 1);

  return (
    <div
      role="group"
      aria-roledescription="nhóm vé"
      aria-label={count > 1 ? `Vé ${current + 1} trên ${count}` : "Vé"}
      className="flex flex-col gap-6"
    >
      {/* Khung trượt cắt phần tràn: chừa lề để nhãn "n vé" và lớp giấy nghiêng phía sau không bị mất. */}
      <SlideTrack current={current} onChange={setIndex} viewportClassName="-m-6">
        {bundle.tickets.map((item) => (
          <div key={item.id} className="p-6">
            <TicketPass ticket={item} event={event} canResell={canResell} count={count} />
          </div>
        ))}
      </SlideTrack>
      {count > 1 ? (
        <CarouselNav
          count={count}
          current={current}
          onChange={setIndex}
          itemLabel="Vé"
          prevLabel="Vé trước"
          nextLabel="Vé sau"
          dotLabel={(i) => `Vé ${i + 1}`}
          showCounter
        />
      ) : null}
    </div>
  );
}

function TicketPass({
  ticket,
  event,
  canResell,
  count = 1,
}: {
  ticket: Ticket;
  event: CatalogDetail | undefined;
  canResell: boolean;
  /** Số vé trong nhóm: nhiều vé thì xếp thêm lớp giấy phía sau. */
  count?: number;
}) {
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
      {count > 1 ? (
        <span className="absolute -top-4 right-4 z-10 rotate-3 rounded-full bg-stage-foreground px-3.5 py-1.5 text-sm font-extrabold text-stage shadow-lg">
          {count} vé
        </span>
      ) : null}
      <div className="relative flex flex-col bg-tier-2 text-tier-2-foreground lg:flex-row">
        <div className="flex min-w-0 flex-1 flex-col justify-center gap-6 px-5 py-6 md:px-9 md:py-9">
          <div>
            {event ? (
              <p className="m-0 text-sm font-semibold md:text-[1.0625rem]">
                {formatDateTime(event.start_at)} · {event.venue.name}
              </p>
            ) : null}
            <h2 className="m-0 mt-2 text-[2.375rem] leading-[0.95] font-extrabold tracking-[-0.05em] break-words md:text-[4rem]">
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
                  <dt className="text-[0.8125rem] font-semibold">{label}</dt>
                  <dd className="m-0 text-xl font-extrabold md:text-[1.75rem]">{value ?? "…"}</dd>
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
              {canResell ? (
                <Button asChild variant="outline" size="sm">
                  <Link to={`/resale?ticket=${ticket.id}`}>Bán lại vé này</Link>
                </Button>
              ) : null}
              {ticket.status === "FROZEN" ? (
                <Button asChild variant="outline" size="sm">
                  <Link to="/resale">Xem tin bán</Link>
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
        <div
          aria-hidden="true"
          className="mx-5 border-t-[3px] border-dashed border-current lg:mx-0 lg:my-5 lg:border-t-0 lg:border-l-[3px]"
        />
        <div className="flex flex-col items-center justify-center gap-4 px-5 py-7 lg:w-[23.75rem]">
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
        <Alert className="max-w-[28ch]">
          Chưa lấy được mã vé. Kiểm tra kết nối mạng rồi thử lại.
        </Alert>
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
      <div className="rounded-[1.125rem] bg-white p-4">
        <QRCodeSVG value={code.payload} size={250} title="Mã QR vé" className="block max-w-full" />
      </div>
      <div className="flex w-[17.625rem] max-w-full flex-col gap-2">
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
      <p className="m-0 max-w-[26ch] text-center font-serif text-[1.0625rem] leading-snug italic">
        Ảnh chụp màn hình không dùng được. Tăng độ sáng khi soát vé.
      </p>
    </>
  );
}

function OtherTicket({
  bundle,
  event,
  className,
  onOpen,
}: {
  bundle: TicketBundle;
  event: CatalogDetail | undefined;
  className: string;
  onOpen: () => void;
}) {
  const first = bundle.tickets[0] as Ticket;
  const { label } = usePlace(first, event);
  const count = bundle.tickets.length;
  return (
    <div className="group relative">
      {count > 1 ? (
        <>
          <span
            aria-hidden="true"
            className="absolute inset-0 translate-x-2 translate-y-2 rotate-2 bg-tier-2 transition-transform duration-300 group-hover:translate-x-3 group-hover:translate-y-3 group-hover:rotate-3"
          />
          {count > 2 ? (
            <span
              aria-hidden="true"
              className="absolute inset-0 translate-x-1 translate-y-1 rotate-1 bg-tier-4 transition-transform duration-300 group-hover:translate-x-1.5 group-hover:translate-y-1.5 group-hover:rotate-[1.5deg]"
            />
          ) : null}
        </>
      ) : null}
      <button
        type="button"
        onClick={onOpen}
        className={cn(
          "relative flex w-full cursor-pointer items-center gap-4 px-5 py-5 text-left shadow-[0_10px_30px_-20px_rgb(0_0_0/0.6)] outline-none transition-transform duration-300 group-hover:-translate-y-1 group-hover:rotate-0 focus-visible:ring-4 focus-visible:ring-ring",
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
          <span className="text-[0.9375rem]">{count > 1 ? `${count} vé` : label}</span>
        </span>
        <b className="border-l-[3px] border-dashed border-current py-3 pl-4">Mở</b>
      </button>
    </div>
  );
}
