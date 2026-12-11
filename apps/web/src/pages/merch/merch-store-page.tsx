import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Search, ShoppingBag } from "lucide-react";
import { StageBeams } from "@/components/brand/stage-beams";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/panel";
import { eventApi } from "@/lib/api";
import { productSummary, useMerch, type MerchEvent, type MerchProduct } from "@/lib/booking/merch";
import { useMerchShowcase } from "@/lib/catalog/merch-showcase";
import { normalize } from "@/lib/catalog/provinces";
import { useEventDetail } from "@/lib/catalog/queries";
import { EventPicker } from "@/components/search/event-picker";
import { MerchCard } from "./merch-card";

// Cửa hàng merch. merch-service chỉ liệt kê sản phẩm theo từng sự kiện (GET /v1/products?event_id=),
// nên khi chưa chọn sự kiện, trang gom merch của các sự kiện sắp diễn ra gần nhất (một trang catalog);
// chọn sự kiện qua ô tìm kiếm (catalog tìm phía server) thì hiện toàn bộ merch của sự kiện đó.
// Bộ lọc nằm trên URL (?event=&q=&sort=&instock=1) để chia sẻ và giữ khi tải lại trang.

// Một trang catalog mặc định (20 sự kiện). OpenAPI của event khai báo `limit` sai kiểu (Object) nên
// client sinh ra không cho truyền `limit`; xem issue merch/catalog.
const MAX_EVENTS = 20;
const PAGE_SIZE = 24;

const SORTS = {
  soon: "Sự kiện gần nhất",
  "price-asc": "Giá thấp đến cao",
  "price-desc": "Giá cao đến thấp",
} as const;
type Sort = keyof typeof SORTS;

function isSort(value: string | null): value is Sort {
  return value !== null && value in SORTS;
}

function startOfMinute(): string {
  const now = new Date();
  now.setSeconds(0, 0);
  return now.toISOString();
}

function minPriceOf(item: { product: MerchProduct }): number {
  return productSummary(item.product).minPrice ?? Number.POSITIVE_INFINITY;
}

/** Merch của các sự kiện sắp diễn ra gần nhất (khi chưa chọn sự kiện). */
function useUpcomingMerch(enabled: boolean) {
  const [from] = useState(startOfMinute);
  const events = useQuery({
    queryKey: ["merch-store", "upcoming", from],
    enabled,
    staleTime: 60_000,
    queryFn: ({ signal }) =>
      eventApi.get("/v1/events", {
        query: { sort: "start_at", start_from: from },
        signal,
      }),
  });
  const showcase = useMerchShowcase(events.data?.items ?? [], MAX_EVENTS);
  return {
    items: showcase.items,
    loading: enabled && (events.isPending || showcase.pending),
    failed: events.isError || showcase.failed,
    /** Còn sự kiện sắp diễn ra ngoài nhóm đang gom. */
    partial: Boolean(events.data?.next_cursor),
  };
}

/** Toàn bộ merch của một sự kiện. */
function useEventMerch(eventId: string | null, picked: MerchEvent | null) {
  const detail = useEventDetail(eventId ?? "");
  const merch = useMerch(eventId ?? "", eventId !== null);
  const event: MerchEvent | null = detail.data
    ? { id: detail.data.id, title: detail.data.title, start_at: detail.data.start_at }
    : picked?.id === eventId
      ? picked
      : null;
  return {
    event,
    items: event ? (merch.data ?? []).map((product) => ({ product, event })) : [],
    loading: eventId !== null && (merch.isPending || event === null),
    failed: merch.isError || (detail.isError && event === null),
  };
}

export function MerchStorePage() {
  const [params, setParams] = useSearchParams();
  const eventId = params.get("event");
  const text = params.get("q") ?? "";
  const sortParam = params.get("sort");
  const sort: Sort = isSort(sortParam) ? sortParam : "soon";
  const inStock = params.get("instock") === "1";
  const [picked, setPicked] = useState<MerchEvent | null>(null);
  const [limit, setLimit] = useState(PAGE_SIZE);

  const update = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    setParams(next, { replace: true });
    setLimit(PAGE_SIZE);
  };

  const upcoming = useUpcomingMerch(eventId === null);
  const single = useEventMerch(eventId, picked);
  const source = eventId === null ? upcoming : single;

  const needle = normalize(text).trim();
  const filtered = source.items.filter(
    ({ product, event }) =>
      (!needle || normalize(`${product.name} ${event.title}`).includes(needle)) &&
      (!inStock || productSummary(product).available > 0),
  );
  const sorted =
    sort === "soon"
      ? filtered
      : [...filtered].sort((a, b) =>
          sort === "price-asc" ? minPriceOf(a) - minPriceOf(b) : minPriceOf(b) - minPriceOf(a),
        );
  const shown = sorted.slice(0, limit);

  return (
    <>
      <section className="relative overflow-hidden bg-stage text-stage-foreground">
        <StageBeams />
        <div className="relative mx-auto flex max-w-[82rem] flex-col gap-5 px-4 pt-10 pb-12 md:px-8 md:pt-14 md:pb-16 xl:px-16">
          <h1 className="m-0 text-[2.5rem] leading-[0.9] font-extrabold tracking-[-0.05em] md:text-[3.75rem]">
            Cửa hàng{" "}
            <span className="font-serif font-medium text-stage-emphasis italic">merch</span>
          </h1>
          <p className="m-0 max-w-[56ch] text-lg">
            Áo, poster, lightstick của các sự kiện. Mua riêng hoặc kèm vé, nhận tại quầy merch ngày
            diễn.
          </p>
          <label className="relative w-full max-w-xl">
            <span className="sr-only">Tìm sản phẩm</span>
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-5 size-5 -translate-y-1/2 text-muted-foreground"
            />
            <input
              type="search"
              value={text}
              onChange={(event) => update({ q: event.target.value })}
              placeholder="Tên sản phẩm hoặc sự kiện"
              className="h-14 w-full rounded-full border-2 border-transparent bg-card pr-5 pl-13 text-base text-card-foreground outline-none transition-colors hover:border-stage-emphasis focus-visible:border-stage-emphasis focus-visible:ring-4 focus-visible:ring-ring/40"
            />
          </label>
        </div>
      </section>

      <div className="mx-auto flex max-w-[82rem] flex-col gap-6 px-4 py-10 md:px-8 md:py-14 xl:px-16">
        <div
          role="group"
          aria-label="Bộ lọc merch"
          className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between"
        >
          <EventPicker
            selected={single.event ?? (eventId ? picked : null)}
            onChange={(event) => {
              setPicked(event);
              update({ event: event?.id ?? null });
            }}
          />
          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex cursor-pointer items-center gap-2 text-[0.9375rem] font-semibold">
              <input
                type="checkbox"
                checked={inStock}
                onChange={(event) => update({ instock: event.target.checked ? "1" : null })}
                className="size-5 accent-primary"
              />
              Chỉ hiện còn hàng
            </label>
            <label className="inline-flex items-center gap-2 text-[0.9375rem] font-semibold">
              Sắp xếp
              <select
                value={sort}
                onChange={(event) =>
                  update({ sort: event.target.value === "soon" ? null : event.target.value })
                }
                className="h-11 cursor-pointer rounded-full border-2 border-foreground/15 bg-field px-4 text-base outline-none hover:border-emphasis focus-visible:border-emphasis focus-visible:ring-4 focus-visible:ring-ring/40"
              >
                {Object.entries(SORTS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {source.loading ? (
          <ul
            aria-hidden="true"
            className="m-0 grid list-none gap-5 p-0 sm:grid-cols-2 lg:grid-cols-4"
          >
            {Array.from({ length: 8 }, (_, i) => (
              <li key={i} className="aspect-[4/5] animate-pulse rounded-[1.375rem] bg-muted/60" />
            ))}
          </ul>
        ) : source.failed ? (
          <Alert>Lỗi: chưa tải được merch.</Alert>
        ) : sorted.length === 0 ? (
          <EmptyState>
            {source.items.length === 0
              ? eventId
                ? "Sự kiện này chưa bán merch."
                : "Chưa có sự kiện sắp diễn ra nào bán merch."
              : "Không có sản phẩm nào khớp bộ lọc."}
          </EmptyState>
        ) : (
          <>
            <p className="m-0 inline-flex flex-wrap items-center gap-2 text-[0.9375rem] text-muted-foreground">
              <ShoppingBag aria-hidden="true" className="size-4" />
              {sorted.length} sản phẩm
              {eventId === null && upcoming.partial
                ? ` của ${MAX_EVENTS} sự kiện sắp diễn ra gần nhất — chọn sự kiện để xem merch của sự kiện khác.`
                : null}
            </p>
            <ul
              aria-label="Sản phẩm merch"
              className="m-0 grid list-none gap-5 p-0 sm:grid-cols-2 lg:grid-cols-4"
            >
              {shown.map(({ product, event }, i) => (
                <li
                  key={product.id}
                  className="animate-[fade-up_400ms_ease-out_both]"
                  style={{ animationDelay: `${Math.min(i % PAGE_SIZE, 12) * 40}ms` }}
                >
                  <MerchCard product={product} eventId={event.id} event={event} />
                </li>
              ))}
            </ul>
            {sorted.length > shown.length ? (
              <Button
                type="button"
                variant="outline"
                className="self-center"
                onClick={() => setLimit((n) => n + PAGE_SIZE)}
              >
                Xem thêm ({sorted.length - shown.length} sản phẩm)
              </Button>
            ) : null}
          </>
        )}
      </div>
    </>
  );
}
