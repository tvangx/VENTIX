import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Search, ShoppingBag } from "lucide-react";
import { StageBeams } from "@/components/brand/stage-beams";
import { Alert } from "@/components/ui/alert";
import { EmptyState } from "@/components/ui/panel";
import { useMerchShowcase } from "@/lib/catalog/merch-showcase";
import { normalize } from "@/lib/catalog/provinces";
import { allCatalogPages } from "@/lib/catalog/queries";
import { cn } from "@/lib/utils";
import { MerchCard } from "./merch-card";

// Cửa hàng merch: sản phẩm của các sự kiện sắp diễn ra, lọc theo tên và theo sự kiện.
// Merch đặt cùng vé (giỏ hàng của sự kiện), nên thẻ sản phẩm dẫn về phần merch của sự kiện đó.

const MAX_EVENTS = 30;

function startOfMinute(): string {
  const now = new Date();
  now.setSeconds(0, 0);
  return now.toISOString();
}

export function MerchStorePage() {
  const [from] = useState(startOfMinute);
  const events = useQuery({
    queryKey: ["home", "upcoming", from],
    staleTime: 60_000,
    queryFn: ({ signal }) => allCatalogPages({ sort: "start_at", start_from: from }, signal),
  });
  const showcase = useMerchShowcase(events.data ?? [], MAX_EVENTS);
  const [text, setText] = useState("");
  const [eventId, setEventId] = useState<string | null>(null);

  const withMerch = [
    ...new Map(showcase.items.map((item) => [item.event.id, item.event])).values(),
  ];
  const needle = normalize(text).trim();
  const shown = showcase.items.filter(
    ({ product, event }) =>
      (!eventId || event.id === eventId) &&
      (!needle || normalize(`${product.name} ${event.title}`).includes(needle)),
  );
  const loading = events.isPending || showcase.pending;

  return (
    <>
      <section className="relative overflow-hidden bg-stage text-stage-foreground">
        <StageBeams />
        <div className="relative mx-auto flex max-w-[1312px] flex-col gap-5 px-4 pt-10 pb-12 md:px-8 md:pt-14 md:pb-16 xl:px-16">
          <h1 className="m-0 text-[56px] leading-[0.9] font-extrabold tracking-[-0.05em] md:text-[96px]">
            Cửa hàng{" "}
            <span className="font-serif font-medium text-stage-emphasis italic">merch</span>
          </h1>
          <p className="m-0 max-w-[56ch] text-lg">
            Áo, poster, lightstick của các sự kiện sắp diễn ra. Merch được đặt cùng vé và nhận tại
            quầy ngày diễn.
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
              onChange={(event) => setText(event.target.value)}
              placeholder="Tên sản phẩm hoặc sự kiện"
              className="h-14 w-full rounded-full border-2 border-transparent bg-card pr-5 pl-13 text-base text-card-foreground outline-none transition-colors hover:border-stage-emphasis focus-visible:border-stage-emphasis focus-visible:ring-4 focus-visible:ring-ring/40"
            />
          </label>
        </div>
      </section>

      <div className="mx-auto flex max-w-[1312px] flex-col gap-6 px-4 py-10 md:px-8 md:py-14 xl:px-16">
        {withMerch.length > 1 ? (
          <div role="group" aria-label="Lọc theo sự kiện" className="flex flex-wrap gap-2">
            {[null, ...withMerch].map((event) => {
              const on = (event?.id ?? null) === eventId;
              return (
                <button
                  key={event?.id ?? "all"}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setEventId(event?.id ?? null)}
                  className={cn(
                    "h-10 max-w-[280px] cursor-pointer truncate rounded-full px-4 text-[15px] font-bold outline-none transition-colors focus-visible:ring-4 focus-visible:ring-ring",
                    on
                      ? "bg-primary text-primary-foreground"
                      : "border-2 border-foreground/15 hover:border-emphasis hover:bg-accent",
                  )}
                >
                  {event?.title ?? "Tất cả sự kiện"}
                </button>
              );
            })}
          </div>
        ) : null}

        {loading ? (
          <ul
            aria-hidden="true"
            className="m-0 grid list-none gap-5 p-0 sm:grid-cols-2 lg:grid-cols-4"
          >
            {Array.from({ length: 8 }, (_, i) => (
              <li key={i} className="aspect-[4/5] animate-pulse rounded-[22px] bg-muted/60" />
            ))}
          </ul>
        ) : events.isError || showcase.failed ? (
          <Alert>Lỗi: chưa tải được merch.</Alert>
        ) : shown.length === 0 ? (
          <EmptyState>
            {showcase.items.length === 0
              ? "Chưa có sự kiện sắp diễn ra nào bán merch."
              : "Không có sản phẩm nào khớp."}
          </EmptyState>
        ) : (
          <>
            <p className="m-0 inline-flex items-center gap-2 text-[15px] text-muted-foreground">
              <ShoppingBag aria-hidden="true" className="size-4" />
              {shown.length} sản phẩm
            </p>
            <ul
              aria-label="Sản phẩm merch"
              className="m-0 grid list-none gap-5 p-0 sm:grid-cols-2 lg:grid-cols-4"
            >
              {shown.map(({ product, event }, i) => (
                <li
                  key={product.id}
                  className="animate-[fade-up_400ms_ease-out_both]"
                  style={{ animationDelay: `${Math.min(i, 12) * 40}ms` }}
                >
                  <MerchCard product={product} event={event} />
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </>
  );
}
