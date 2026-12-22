import { Alert } from "@/components/ui/alert";
import { useId, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useQueries } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { DraftNotice } from "@/components/ui/draft-notice";
import { Dropdown } from "@/components/ui/dropdown";
import { MoneyField } from "@/components/ui/form-fields";
import { PagedList } from "@/components/ui/paged-list";
import { Pager, usePages } from "@/components/ui/pager";
import { useNeedsPhone, verifyPhonePath } from "@/lib/auth/phone";
import { loginPathFor } from "@/lib/auth/redirect";
import { TONE_CLASS } from "@/lib/booking/ticket-lines";
import { formatDayMonth, formatVnd } from "@/lib/catalog/format";
import { eventDetailOptions, useEventDetail, useNow } from "@/lib/catalog/queries";
import type { CatalogDetail } from "@/lib/catalog/sale";
import { useAuthStore } from "@/lib/http/auth-store";
import {
  useCancelListing,
  useMarket,
  useMyListings,
  usePriceCap,
  purchaseErrorMessage,
  usePurchaseListing,
  useSellTicket,
  type Listing,
} from "@/lib/resale";
import { ticketGroup, usePlace, useTickets, type Ticket } from "@/lib/tickets/tickets";
import { useDraftState } from "@/lib/draft";
import { parseIntegerInput } from "@/lib/organizer/forms";
import { cn } from "@/lib/utils";

/** Sàn bán lại (V-105 `Resale-D`/`Resale-M`). */
export function ResalePage() {
  const status = useAuthStore((state) => state.status);
  const { pathname, search } = useLocation();
  return (
    <div>
      <section className="bg-tier-3 text-tier-3-foreground">
        <div className="mx-auto flex max-w-page flex-col gap-6 px-4 py-10 md:px-8 md:py-16 xl:px-16">
          <h1 className="m-0 text-[2.75rem] leading-[0.86] font-extrabold tracking-[-0.055em] md:text-[4.5rem]">
            Sàn bán lại
          </h1>
          <p className="m-0 max-w-[44ch] text-lg md:text-xl">
            Bán lại vé không dùng nữa, giá tối đa 120% giá gốc.
          </p>
        </div>
      </section>
      <div className="mx-auto flex max-w-page flex-col gap-12 px-4 py-10 md:px-8 md:py-16 xl:px-16">
        {status === "authenticated" ? (
          <>
            {/* Phần bán ngắn nên nằm thành một dải ở trên; sàn bên dưới dùng hết chiều ngang để danh
                sách nhiều vé không chỉ chiếm nửa trang và phân trang không bị đẩy xuống quá xa. */}
            <aside className="grid min-w-0 items-start gap-12 lg:grid-cols-2">
              <SellForm />
              <MyListings />
            </aside>
            <Market />
          </>
        ) : status === "anonymous" ? (
          <Button asChild size="lg" className="self-start">
            <Link to={loginPathFor(`${pathname}${search}`)}>Đăng nhập để xem vé bán lại</Link>
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function Market() {
  const [params, setParams] = useSearchParams();
  const eventId = params.get("event") ?? undefined;
  const market = useMarket(eventId);
  const mine = new Set(useMyListings().data?.map((listing) => listing.id));
  const pages = usePages(market, eventId);
  const listings = pages.items.filter((listing) => !mine.has(listing.id));
  return (
    <section className="flex min-w-0 flex-col items-start gap-7">
      <h2 className="m-0 text-[2rem] font-extrabold tracking-[-0.05em] md:text-[2.75rem]">
        Đang <span className="font-serif font-medium text-emphasis italic">chờ chủ mới</span>
      </h2>
      <p className="m-0">
        Giá do người bán đặt, tối đa 120% giá gốc. Tiền được giữ trung gian tới khi vé sang tên bạn.
      </p>
      {eventId ? (
        <Button type="button" variant="outline" onClick={() => setParams({})}>
          Xem mọi sự kiện
        </Button>
      ) : null}
      {market.isPending ? (
        <p role="status" className="m-0">
          Đang tải vé…
        </p>
      ) : market.isError && !market.data ? (
        <>
          <Alert>Lỗi: chưa tải được vé bán lại.</Alert>
          <Button type="button" onClick={() => void market.refetch()}>
            Thử lại
          </Button>
        </>
      ) : listings.length === 0 ? (
        <p className="m-0 text-lg">
          {pages.hasPrev || pages.hasNext
            ? "Trang này chỉ có vé của bạn."
            : "Chưa có ai bán lại vé."}
        </p>
      ) : (
        <ul
          aria-label="Vé đang bán"
          className="m-0 grid w-full list-none gap-6 p-0 sm:grid-cols-2 md:gap-7 lg:grid-cols-3 xl:grid-cols-4"
        >
          {listings.map((listing, i) => (
            <ListingCard
              key={listing.id}
              listing={listing}
              className={cn(
                TONE_CLASS[((i % 3) + 1) as 1 | 2 | 3],
                i % 2 ? "rotate-1" : "-rotate-1",
              )}
              onPickEvent={eventId ? undefined : () => setParams({ event: listing.event_id })}
            />
          ))}
        </ul>
      )}
      <Pager pages={pages} label="vé đang bán trên sàn" />
    </section>
  );
}

function ListingCard({
  listing,
  className,
  onPickEvent,
}: {
  listing: Listing;
  className: string;
  onPickEvent?: () => void;
}) {
  const event = useEventDetail(listing.event_id).data;
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const needsPhone = useNeedsPhone();
  const purchase = usePurchaseListing();
  const original = Number(listing.original_price_vnd);
  const price = Number(listing.ask_price_vnd);
  const change = original > 0 ? Math.round((price / original - 1) * 100) : 0;
  const { label: place } = usePlace(listing, event);
  const buy = () => {
    if (needsPhone) {
      navigate(verifyPhonePath(`${pathname}${search}`));
      return;
    }
    purchase.mutate(listing.id, { onSuccess: (order) => navigate(`/resale/orders/${order.id}`) });
  };
  return (
    <li className={cn("flex flex-col items-start gap-2 p-5 md:p-6", className)}>
      {event ? (
        <span className="text-sm font-semibold">{formatDayMonth(event.start_at)}</span>
      ) : null}
      <b className="text-2xl leading-tight">{event?.title ?? "Vé sự kiện"}</b>
      {place ? <span className="font-semibold">{place}</span> : null}
      <span>
        Giá gốc {formatVnd(original)}
        {change === 0 ? "" : ` · ${change > 0 ? "+" : ""}${change}%`}
      </span>
      <b className="text-[1.75rem] leading-none">{formatVnd(price)}</b>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={purchase.isPending}
          onClick={buy}
          aria-label={`Mua vé ${event?.title ?? "này"} giá ${formatVnd(price)}`}
        >
          {purchase.isPending ? "Đang giữ vé…" : "Mua vé này"}
        </Button>
        {onPickEvent ? (
          <Button type="button" variant="outline" size="sm" onClick={onPickEvent}>
            Vé cùng sự kiện
          </Button>
        ) : null}
      </div>
      {purchase.isError ? (
        <p role="alert" className="m-0 text-sm font-bold">
          {purchaseErrorMessage(purchase.error)}
        </p>
      ) : null}
    </li>
  );
}

function SellForm() {
  const [params] = useSearchParams();
  const labelId = useId();
  const now = useNow(60_000);
  const tickets = useTickets();
  const sell = useSellTicket();
  const [picked, setPicked] = useState(params.get("ticket"));
  const all = tickets.data ?? [];
  const eventIds = [...new Set(all.map((ticket) => ticket.event_id))];
  const events = useQueries({ queries: eventIds.map(eventDetailOptions) });
  const eventOf = (ticket: Ticket) => events[eventIds.indexOf(ticket.event_id)]?.data;
  const sellable = all.filter((ticket) => ticketGroup(ticket, eventOf(ticket), now) === "upcoming");
  const ticket = sellable.find((item) => item.id === picked) ?? sellable[0];
  const [price, setPrice, draft] = useDraftState(ticket ? `resale-price:${ticket.id}` : null, "");
  const [priceError, setPriceError] = useState<string>();
  const cap = usePriceCap(ticket?.id).data;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!ticket) return;
    const amount = parseIntegerInput(price);
    if (!amount) {
      setPriceError("Nhập giá bán, chỉ gồm chữ số");
      return;
    }
    if (cap && amount > Number(cap.maximum_price_vnd)) {
      setPriceError(`Giá bán tối đa ${formatVnd(Number(cap.maximum_price_vnd))}`);
      return;
    }
    setPriceError(undefined);
    sell.run({ ticket_id: ticket.id, ask_price_vnd: amount }, draft.clear);
  };
  return (
    <section className="flex min-w-0 flex-col gap-5 bg-card p-6 text-card-foreground rounded-[1.125rem]">
      <h2 className="m-0 text-4xl leading-none font-extrabold tracking-[-0.04em]">
        Bán <span className="font-serif font-medium text-emphasis italic">vé của bạn</span>
      </h2>
      {tickets.isPending ? (
        <p role="status" className="m-0">
          Đang tải vé…
        </p>
      ) : tickets.isError && !tickets.data ? (
        <Alert>Lỗi: chưa tải được vé của bạn.</Alert>
      ) : !ticket ? (
        <p className="m-0">Bạn không có vé nào bán được.</p>
      ) : (
        <form noValidate className="flex flex-col gap-5" onSubmit={submit}>
          <div className="flex flex-col gap-2">
            <span id={labelId} className="text-[0.9375rem] font-semibold">
              Vé muốn bán
            </span>
            <Dropdown
              labelledBy={labelId}
              value={ticket.id}
              options={sellable.map((item) => ({
                value: item.id,
                label: <TicketLabel ticket={item} event={eventOf(item)} />,
              }))}
              onChange={(id) => {
                setPicked(id);
                setPriceError(undefined);
              }}
              buttonClassName="h-14 max-w-none min-w-0 rounded-[0.875rem] border-0 border-b-4 border-input bg-field px-3 text-[1.0625rem] font-normal text-foreground"
              listClassName="w-full max-w-none"
            />
          </div>
          <DraftNotice drafts={[draft]} />
          <MoneyField
            label="Giá bán (đồng)"
            required
            placeholder="500.000"
            value={price}
            onChange={setPrice}
            error={priceError}
            hint={
              cap
                ? `Giá gốc ${formatVnd(Number(cap.original_price_vnd))}, bán tối đa ${formatVnd(Number(cap.maximum_price_vnd))}.`
                : undefined
            }
          />
          <p className="m-0 text-sm">
            Mã QR của vé bị khóa trong lúc bán. Bạn hủy bán được khi vé chưa có người mua.
          </p>
          {sell.isError ? <Alert>Lỗi: chưa đăng bán được vé. Hãy thử lại.</Alert> : null}
          <Button type="submit" size="lg" disabled={sell.isPending}>
            {sell.isPending ? "Đang đăng bán…" : "Đăng bán"}
          </Button>
        </form>
      )}
    </section>
  );
}

/** Chỉ tên sự kiện bị cắt "…": vị trí phải còn nguyên để phân biệt các vé cùng sự kiện. */
function TicketLabel({ ticket, event }: { ticket: Ticket; event: CatalogDetail | undefined }) {
  const { label } = usePlace(ticket, event);
  const title = event?.title ?? "Vé sự kiện";
  return (
    <span className="flex min-w-0">
      <span className="truncate" title={title}>
        {title}
      </span>
      {label ? <span className="shrink-0 whitespace-pre">{` · ${label}`}</span> : null}
    </span>
  );
}

function MyListings() {
  const listings = useMyListings().data ?? [];
  const tickets = useTickets().data ?? [];
  const cancel = useCancelListing();
  if (listings.length === 0) return null;
  return (
    <section className="flex flex-col gap-5">
      <h2 className="m-0 text-4xl leading-none font-extrabold tracking-[-0.04em]">
        Bạn <span className="font-serif font-medium text-emphasis italic">đang bán</span>
      </h2>
      {cancel.isError ? <Alert>Lỗi: chưa hủy bán được. Hãy thử lại.</Alert> : null}
      <PagedList items={listings} label="vé đang bán">
        {(visible) => (
          <ul aria-label="Vé bạn đang bán" className="m-0 flex list-none flex-col gap-3 p-0">
            {visible.map((listing) => (
              <MyListing
                key={listing.id}
                listing={listing}
                ticket={tickets.find((ticket) => ticket.id === listing.ticket_id)}
                disabled={cancel.isPending}
                onCancel={() => cancel.run(listing.id)}
              />
            ))}
          </ul>
        )}
      </PagedList>
    </section>
  );
}

function MyListing({
  listing,
  ticket,
  disabled,
  onCancel,
}: {
  listing: Listing;
  ticket: Ticket | undefined;
  disabled: boolean;
  onCancel: () => void;
}) {
  const event = useEventDetail(listing.event_id).data;
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 bg-tier-1 px-5 py-4 text-tier-1-foreground">
      <span>
        <b className="text-lg">{event?.title ?? "Vé sự kiện"}</b>
        <br />
        {ticket ? <PlaceLabel ticket={ticket} event={event} /> : null}
        <b>{formatVnd(Number(listing.ask_price_vnd))}</b>
      </span>
      <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={onCancel}>
        Hủy bán
      </Button>
    </li>
  );
}

function PlaceLabel({ ticket, event }: { ticket: Ticket; event: CatalogDetail | undefined }) {
  const { label } = usePlace(ticket, event);
  return label ? `${label} · ` : null;
}
