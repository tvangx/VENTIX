import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, MapPin, ShoppingBag } from "lucide-react";
import { Link, useNavigate } from "react-router-dom";
import { StageBeams } from "@/components/brand/stage-beams";
import { SearchBox } from "@/components/search/search-box";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { CarouselNav, SlideTrack } from "@/components/ui/carousel-nav";
import { Image } from "@/components/ui/image";
import { formatDateTime, formatVnd } from "@/lib/catalog/format";
import { DEFAULT_FILTERS, filtersToSearch } from "@/lib/catalog/filters";
import { useMerchShowcase } from "@/lib/catalog/merch-showcase";
import { provinceOf, type Province } from "@/lib/catalog/provinces";
import { allCatalogPages } from "@/lib/catalog/queries";
import { bannerSrc, cardStatusLabel, type CatalogCard } from "@/lib/catalog/sale";
import { cn } from "@/lib/utils";
import { EventTicketCard } from "./explore/event-card";
import { MerchCard } from "./merch/merch-card";

// Trang chủ: khối mở màn có ô tìm kiếm và các sự kiện nổi bật tự chuyển, lối tắt theo tỉnh/thành
// (34 đơn vị mới), sự kiện sắp diễn ra và merch đang bán. Số liệu lấy từ API thật (catalog của
// event-service, sản phẩm của merch-service).

const UPCOMING = 8;
const SPOTLIGHTS = 5;
const SPOTLIGHT_MS = 6000;
const TOP_PROVINCES = 8;
const MERCH_EVENTS = 12;
const MERCH_PREVIEW = 8;

const exploreLink = (patch: { q?: string; province?: string }) =>
  `/explore?${filtersToSearch({ ...DEFAULT_FILTERS, ...patch }).toString()}`;

/** Mốc "bây giờ" làm tròn tới phút để khóa cache ổn định giữa các lần render. */
function minuteNow(): string {
  const now = new Date();
  now.setSeconds(0, 0);
  return now.toISOString();
}

/** Mọi sự kiện chưa diễn ra (vài chục sự kiện): đủ để đếm theo tỉnh và chọn sự kiện nổi bật. */
function useUpcoming() {
  const [from] = useState(minuteNow);
  return useQuery({
    queryKey: ["home", "upcoming", from],
    staleTime: 60_000,
    queryFn: ({ signal }) => allCatalogPages({ sort: "start_at", start_from: from }, signal),
  });
}

export function HomePage() {
  const upcoming = useUpcoming();
  const events = upcoming.data ?? [];
  const withBanner = events.filter((card) => bannerSrc(card.banner_key, card.banner_url));
  const spotlights = (withBanner.length > 0 ? withBanner : events).slice(0, SPOTLIGHTS);
  return (
    <>
      <Hero spotlights={spotlights} />
      <Provinces events={events} loading={upcoming.isPending} />
      <Upcoming query={upcoming} />
      <Merch events={events} />
    </>
  );
}

function Hero({ spotlights }: { spotlights: CatalogCard[] }) {
  const navigate = useNavigate();
  return (
    <section className="relative overflow-hidden bg-stage text-stage-foreground">
      <StageBeams />
      <div className="relative mx-auto grid max-w-[1312px] gap-10 px-4 pt-10 pb-14 md:px-8 md:pt-16 md:pb-20 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)] lg:items-center xl:px-16">
        <div className="flex flex-col gap-6">
          <h1 className="m-0 text-[64px] leading-[0.86] font-extrabold tracking-[-0.055em] md:text-[clamp(96px,9vw,150px)]">
            Đêm nay
            <br />
            <span className="font-serif font-medium text-stage-emphasis italic">đi đâu?</span>
          </h1>
          <p className="m-0 max-w-[46ch] text-lg leading-normal md:text-xl">
            Vé sự kiện, merchandise và sàn bán lại có kiểm soát giá, trong một tài khoản.
          </p>
          <SearchBox className="max-w-xl" onSearch={(q) => navigate(exploreLink({ q }))} />
          <div className="flex flex-wrap gap-3">
            <Button asChild size="lg">
              <Link to="/explore">Khám phá sự kiện</Link>
            </Button>
            <Button asChild size="lg" variant="outline" className="hover:bg-stage-foreground/15">
              <Link to="/merch">Cửa hàng merch</Link>
            </Button>
            <Button asChild size="lg" variant="outline" className="hover:bg-stage-foreground/15">
              <Link to="/resale">Sàn bán lại</Link>
            </Button>
          </div>
        </div>
        {spotlights.length > 0 ? <SpotlightCarousel cards={spotlights} /> : null}
      </div>
    </section>
  );
}

const reducedMotion = () =>
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Vài sự kiện gần nhất có ảnh, tự chuyển sau mỗi 6 giây; dừng khi rê chuột, focus vào hoặc đang vuốt,
 * và không tự chuyển nếu người dùng bật giảm chuyển động. Chuyển tay bằng nút trước/sau, chấm chọn,
 * hoặc vuốt trên màn cảm ứng. Hiện cả trên mobile (dưới khối chữ).
 */
function SpotlightCarousel({ cards }: { cards: CatalogCard[] }) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [dragging, setDragging] = useState(false);
  const count = cards.length;
  const current = index % count;
  // Đếm lại từ đầu sau mỗi lần chuyển (kể cả người dùng tự chuyển), nên không nhảy ngay sau khi vuốt.
  useEffect(() => {
    if (paused || dragging || count < 2 || reducedMotion()) return;
    const timer = window.setTimeout(() => setIndex((current + 1) % count), SPOTLIGHT_MS);
    return () => window.clearTimeout(timer);
  }, [paused, dragging, count, current]);
  if (count === 0) return null;
  return (
    <div
      role="region"
      aria-roledescription="carousel"
      aria-label="Sự kiện nổi bật"
      className="relative flex flex-col gap-5"
      onPointerEnter={(e) => e.pointerType === "mouse" && setPaused(true)}
      onPointerLeave={(e) => e.pointerType === "mouse" && setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <SlideTrack
        current={current}
        onChange={setIndex}
        onDragging={setDragging}
        viewportClassName="-m-6"
      >
        {cards.map((item, i) => (
          <div
            key={item.id}
            role="group"
            aria-roledescription="slide"
            aria-label={`${i + 1} / ${count}`}
            className="p-6"
          >
            <Spotlight card={item} />
          </div>
        ))}
      </SlideTrack>
      {count > 1 ? (
        <CarouselNav
          count={count}
          current={current}
          onChange={setIndex}
          prevLabel="Sự kiện trước"
          nextLabel="Sự kiện sau"
          dotLabel={(i) => `Xem ${cards[i]?.title ?? `sự kiện ${i + 1}`}`}
          loop
        />
      ) : null}
    </div>
  );
}

/** Tấm vé lớn, nghiêng nhẹ, thẳng lại khi rê chuột. */
function Spotlight({ card }: { card: CatalogCard }) {
  const src = bannerSrc(card.banner_key, card.banner_url);
  return (
    <Link
      to={`/events/${card.id}`}
      aria-label={`Nổi bật: ${card.title}`}
      className="group relative block rotate-[1.5deg] no-underline outline-none transition-transform duration-500 hover:rotate-0 focus-visible:ring-4 focus-visible:ring-ring"
    >
      <span
        aria-hidden="true"
        className="absolute inset-0 translate-x-3 translate-y-3 -rotate-2 bg-tier-1"
      />
      <span className="relative flex flex-col overflow-hidden bg-card text-card-foreground shadow-[0_30px_60px_-30px_rgb(0_0_0/0.6)]">
        <span className="relative block aspect-[16/10] overflow-hidden bg-tier-2">
          <Image
            src={src}
            className="size-full object-cover transition-transform duration-700 group-hover:scale-105"
            fallback={<span className="block size-full bg-tier-2" />}
          />
          <span className="absolute top-4 left-4 rounded-full bg-primary px-3 py-1 text-[13px] font-bold text-primary-foreground">
            Sắp diễn ra
          </span>
        </span>
        <span className="flex flex-col gap-1.5 px-6 pt-5 pb-6">
          <span className="text-sm font-semibold">{formatDateTime(card.start_at)}</span>
          <b className="text-[28px] leading-[1.05] font-extrabold tracking-[-0.03em]">
            {card.title}
          </b>
          <span className="flex items-center justify-between gap-3 text-[15px]">
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <MapPin aria-hidden="true" className="size-4 shrink-0" />
              <span className="truncate">{card.venue_name}</span>
            </span>
            <b className="shrink-0">
              {card.min_ticket_price_vnd === null
                ? cardStatusLabel(card)
                : `từ ${formatVnd(card.min_ticket_price_vnd)}`}
            </b>
          </span>
        </span>
      </span>
    </Link>
  );
}

function SectionHeading({
  title,
  emphasis,
  more,
  onStage = false,
}: {
  title: string;
  emphasis: string;
  more?: { to: string; label: string };
  onStage?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <h2 className="m-0 text-[36px] leading-[0.95] font-extrabold tracking-[-0.05em] md:text-[56px]">
        {title}{" "}
        <span
          className={cn(
            "font-serif font-medium italic",
            onStage ? "text-stage-emphasis" : "text-emphasis",
          )}
        >
          {emphasis}
        </span>
      </h2>
      {more ? (
        <Link
          to={more.to}
          className={cn(
            "group inline-flex items-center gap-1.5 rounded-full font-bold no-underline outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/60",
            onStage ? "text-stage-emphasis" : "text-link",
          )}
        >
          {more.label}
          <ArrowRight
            aria-hidden="true"
            className="size-4 transition-transform group-hover:translate-x-1"
          />
        </Link>
      ) : null}
    </div>
  );
}

/** Lối tắt theo tỉnh/thành có nhiều sự kiện nhất (34 đơn vị mới), kèm số sự kiện. */
function Provinces({ events, loading }: { events: CatalogCard[]; loading: boolean }) {
  const counts = new Map<string, { province: Province; count: number }>();
  for (const event of events) {
    const province = provinceOf(event);
    if (!province) continue;
    const entry = counts.get(province.slug) ?? { province, count: 0 };
    entry.count += 1;
    counts.set(province.slug, entry);
  }
  const top = [...counts.values()].sort((a, b) => b.count - a.count).slice(0, TOP_PROVINCES);
  if (!loading && top.length === 0) return null;
  return (
    <section
      aria-label="Theo tỉnh, thành phố"
      className="mx-auto flex max-w-[1312px] flex-col gap-4 px-4 pt-10 md:px-8 md:pt-14 xl:px-16"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 className="m-0 text-sm font-bold tracking-[0.08em] text-muted-foreground uppercase">
          Theo tỉnh, thành phố
        </h2>
        <Link
          to="/explore"
          className="rounded-full px-2 text-sm font-bold text-link no-underline outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/60"
        >
          Cả 34 tỉnh, thành →
        </Link>
      </div>
      <ul className="m-0 flex list-none flex-wrap gap-2.5 p-0">
        {loading
          ? Array.from({ length: 6 }, (_, i) => (
              <li
                key={i}
                aria-hidden="true"
                className="h-12 w-36 animate-pulse rounded-full bg-muted/60"
              />
            ))
          : top.map(({ province, count }) => (
              <li key={province.slug}>
                <Link
                  to={exploreLink({ province: province.slug })}
                  className="group inline-flex h-12 items-center gap-2 rounded-full border-2 border-foreground/12 bg-card px-5 font-bold text-card-foreground no-underline outline-none transition-all duration-200 hover:-translate-y-0.5 hover:border-primary hover:bg-primary hover:text-primary-foreground focus-visible:ring-[3px] focus-visible:ring-ring/60"
                >
                  <MapPin aria-hidden="true" className="size-4" />
                  {province.name}
                  <span className="rounded-full bg-accent px-2 text-sm text-accent-foreground transition-colors group-hover:bg-primary-foreground/15 group-hover:text-primary-foreground">
                    {count}
                  </span>
                </Link>
              </li>
            ))}
      </ul>
    </section>
  );
}

function Upcoming({ query }: { query: ReturnType<typeof useUpcoming> }) {
  const items = (query.data ?? []).slice(0, UPCOMING);
  return (
    <section className="mx-auto flex max-w-[1312px] flex-col gap-8 px-4 py-12 md:px-8 md:py-16 xl:px-16">
      <SectionHeading
        title="Sắp"
        emphasis="diễn ra"
        more={{ to: "/explore", label: "Xem tất cả sự kiện" }}
      />
      {query.isPending ? (
        <ul
          aria-hidden="true"
          className="m-0 grid list-none gap-6 p-0 sm:grid-cols-2 lg:grid-cols-4"
        >
          {Array.from({ length: 4 }, (_, i) => (
            <li key={i} className="h-[300px] animate-pulse rounded-[4px] bg-muted/60" />
          ))}
        </ul>
      ) : query.isError && items.length === 0 ? (
        <div className="flex flex-wrap items-center gap-3">
          <Alert
            action={
              <Button type="button" variant="paper" size="sm" onClick={() => void query.refetch()}>
                Thử lại
              </Button>
            }
          >
            Lỗi: chưa tải được sự kiện.
          </Alert>
        </div>
      ) : items.length === 0 ? (
        <p className="m-0 text-lg">Chưa có sự kiện nào sắp diễn ra.</p>
      ) : (
        <ul
          aria-label="Sự kiện sắp diễn ra"
          className="m-0 grid list-none gap-6 p-0 sm:grid-cols-2 md:gap-7 lg:grid-cols-4"
        >
          {items.map((card, i) => (
            <li
              key={card.id}
              className="animate-[fade-up_400ms_ease-out_both]"
              style={{ animationDelay: `${i * 50}ms` }}
            >
              <EventTicketCard card={card} index={i} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Merch đang bán của các sự kiện sắp diễn ra; bấm sản phẩm mở phần merch của sự kiện. */
function Merch({ events }: { events: CatalogCard[] }) {
  const showcase = useMerchShowcase(events, MERCH_EVENTS);
  const items = showcase.items.slice(0, MERCH_PREVIEW);
  if (!showcase.pending && items.length === 0 && !showcase.failed) return null;
  return (
    <section aria-label="Merch đang bán" className="bg-stage text-stage-foreground">
      <div className="mx-auto flex max-w-[1312px] flex-col gap-8 px-4 py-12 md:px-8 md:py-16 xl:px-16">
        <SectionHeading
          title="Merch"
          emphasis="đang bán"
          more={{ to: "/merch", label: "Vào cửa hàng merch" }}
          onStage
        />
        {showcase.pending ? (
          <ul
            aria-hidden="true"
            className="m-0 grid list-none gap-5 p-0 sm:grid-cols-2 lg:grid-cols-4"
          >
            {Array.from({ length: 4 }, (_, i) => (
              <li
                key={i}
                className="aspect-[4/5] animate-pulse rounded-[22px] bg-stage-foreground/10"
              />
            ))}
          </ul>
        ) : showcase.failed ? (
          <Alert>Lỗi: chưa tải được merch.</Alert>
        ) : (
          <ul
            aria-label="Sản phẩm merch"
            className="m-0 grid list-none gap-5 p-0 sm:grid-cols-2 lg:grid-cols-4"
          >
            {items.map(({ product, event }, i) => (
              <li
                key={product.id}
                className="animate-[fade-up_400ms_ease-out_both]"
                style={{ animationDelay: `${i * 50}ms` }}
              >
                <MerchCard product={product} event={event} />
              </li>
            ))}
          </ul>
        )}
        <p className="m-0 inline-flex items-center gap-2 text-[15px] opacity-80">
          <ShoppingBag aria-hidden="true" className="size-4" />
          Merch được đặt cùng vé của sự kiện và nhận tại quầy ngày diễn.
        </p>
      </div>
    </section>
  );
}
