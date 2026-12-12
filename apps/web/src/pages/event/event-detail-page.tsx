import { Alert } from "@/components/ui/alert";
import { SimilarEvents } from "@/components/ai/recommendation-strip";
import { useEffect, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { useMerch } from "@/lib/booking/merch";
import { MerchCard } from "@/pages/merch/merch-card";
import { ArrowLeft, Share2 } from "lucide-react";
import { StageBeams } from "@/components/brand/stage-beams";
import { Button } from "@/components/ui/button";
import { Image } from "@/components/ui/image";
import { toProblem } from "@/lib/api";
import { trackInteraction } from "@/lib/ai/track";
import { cn } from "@/lib/utils";
import {
  countdownTo,
  formatDateTime,
  formatShortDateTime,
  formatTime,
  formatVnd,
  mapsUrl,
  vnParts,
  formatDate,
} from "@/lib/catalog/format";
import { useEventDetail, useNow } from "@/lib/catalog/queries";
import {
  bannerSrc,
  primaryAction,
  saleStateOf,
  sortPhases,
  tierTones,
  type CatalogDetail,
  type SaleState,
  type TierTone,
} from "@/lib/catalog/sale";
import { TearLine } from "@/pages/explore/event-card";

const TONE_CLASS: Record<TierTone, string> = {
  1: "bg-tier-1 text-tier-1-foreground",
  2: "bg-tier-2 text-tier-2-foreground",
  3: "bg-tier-3 text-tier-3-foreground",
  4: "bg-tier-4 text-tier-4-foreground",
};
const TILTS = ["-rotate-2", "rotate-[1.5deg]", "rotate-1", "-rotate-[1.5deg]"] as const;
const NUMBER_WORDS = ["Không", "Một", "Hai", "Ba", "Bốn", "Năm", "Sáu", "Bảy", "Tám", "Chín"];

/** Tên sự kiện dài thì chữ nhỏ lại (tối đa 3 dòng, phần dư thành "…", tên đủ hiện khi rê chuột). */
function titleSize(title: string): string {
  if (title.length <= 24) return "text-[2.5rem] md:text-[4rem]";
  if (title.length <= 48) return "text-[2rem] md:text-[3.25rem]";
  if (title.length <= 80) return "text-[1.75rem] md:text-[2.5rem]";
  return "text-[1.5rem] md:text-[2rem]";
}

function countWord(count: number): string {
  return NUMBER_WORDS[count] ?? String(count);
}

/** Trang chi tiết sự kiện (V-105 `Event-D`/`Event-M`), dữ liệu từ GET /v1/events/{id}. */
export function EventDetailPage() {
  const { id = "" } = useParams();
  const detail = useEventDetail(id);

  if (detail.isPending) {
    return (
      <p role="status" className="mx-auto max-w-page px-4 py-16 text-lg md:px-8 xl:px-16">
        Đang tải sự kiện…
      </p>
    );
  }
  if (detail.isError) {
    const problem = toProblem(detail.error);
    const missing = problem?.status === 404 || problem?.status === 400;
    return (
      <section className="mx-auto flex max-w-page flex-col items-start gap-5 px-4 py-16 md:px-8 md:py-24 xl:px-16">
        <h1 className="m-0 text-4xl leading-[0.9] font-extrabold tracking-[-0.04em] md:text-5xl">
          {missing ? "Không tìm thấy" : "Lỗi tải"}
          <br />
          <span className="font-serif font-medium text-emphasis italic">sự kiện này</span>
        </h1>
        <Alert className="max-w-[50ch]">
          {missing
            ? "Lỗi: sự kiện không tồn tại hoặc chưa được công khai."
            : "Lỗi: chưa tải được thông tin sự kiện. Thử lại sau ít phút."}
        </Alert>
        <div className="flex flex-wrap gap-3">
          {missing ? null : (
            <Button type="button" onClick={() => void detail.refetch()}>
              Thử lại
            </Button>
          )}
          <Button asChild variant="secondary">
            <Link to="/explore">Xem sự kiện khác</Link>
          </Button>
        </div>
      </section>
    );
  }
  return <EventDetailView event={detail.data} />;
}

function EventDetailView({ event }: { event: CatalogDetail }) {
  const now = useNow(1000);
  const sale = saleStateOf(event.sale_phases, now);
  const action = primaryAction(event, sale, now);
  const prices = event.ticket_classes.map((tc) => tc.price_vnd);
  const minPrice = prices.length ? Math.min(...prices) : null;
  // Tín hiệu "thịnh hành" cho ai-service; bắn rồi quên, lỗi không ảnh hưởng trang. Đợt bán có hàng
  // chờ đang mở (flash sale) thì không gửi: không thêm request qua Kong đúng lúc tải cao nhất.
  const queueOpen = sale.status === "ON_SALE" && Boolean(sale.phase?.queue_enabled);
  useEffect(() => {
    if (!queueOpen) trackInteraction({ item_type: "EVENT", ref_id: event.id, kind: "VIEW" });
  }, [event.id, queueOpen]);

  return (
    <article className="pb-6">
      <section className="relative overflow-hidden bg-stage text-stage-foreground">
        <StageBeams />
        <div className="relative mx-auto grid max-w-page gap-8 px-4 pt-4 pb-8 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] md:gap-10 md:px-8 md:pt-6 md:pb-12 xl:px-16">
          <div className="flex items-center justify-between md:col-span-2">
            <Link
              to="/explore"
              className="inline-flex h-11 items-center gap-2 rounded-full border-2 border-stage-foreground px-4 font-bold no-underline outline-none focus-visible:ring-4 focus-visible:ring-stage-emphasis/70"
            >
              <ArrowLeft aria-hidden="true" className="size-5" />
              Khám phá
            </Link>
            <ShareButton title={event.title} />
          </div>

          <div className="flex flex-col gap-6 md:order-2">
            <h1
              title={event.title}
              className={cn(
                "m-0 line-clamp-3 leading-[0.95] font-extrabold tracking-[-0.045em] break-words",
                titleSize(event.title),
              )}
            >
              {event.title}
            </h1>
            <dl className="m-0 grid grid-cols-2 gap-4">
              <div>
                <dt className="text-[0.8125rem] font-semibold">Khi nào</dt>
                <dd className="m-0 mt-0.5 text-lg font-extrabold md:text-xl">
                  {vnParts(event.start_at).weekday} {formatDate(event.start_at)}
                  <br />
                  <span className="font-serif font-medium italic">
                    {formatTime(event.start_at)} – {formatTime(event.end_at)}
                  </span>
                </dd>
              </div>
              <div>
                <dt className="text-[0.8125rem] font-semibold">Ở đâu</dt>
                <dd className="m-0 mt-0.5 text-lg font-extrabold md:text-xl">
                  {event.venue.name}
                  <br />
                  <span className="font-serif font-medium italic">{event.venue.address}</span>
                </dd>
              </div>
            </dl>
            <SaleCountdown sale={sale} now={now} />
          </div>

          <CoverTicket event={event} sale={sale} />
        </div>
      </section>

      <section className="mx-auto grid max-w-page gap-6 px-4 py-8 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] md:px-8 md:py-12 xl:px-16">
        <div className="flex flex-col gap-4">
          <h2 className="m-0 text-[2rem] leading-[0.95] font-extrabold tracking-[-0.04em] md:text-[2.75rem]">
            Về <span className="font-serif font-medium text-emphasis italic">đêm diễn</span>
          </h2>
          <p className="m-0 max-w-[65ch] text-[1.0625rem] leading-relaxed whitespace-pre-line [overflow-wrap:anywhere]">
            {event.description}
          </p>
        </div>
        <div className="flex flex-col items-start gap-2 self-start bg-card p-5 text-card-foreground md:rotate-[1.2deg]">
          <b className="text-xl">{event.venue.name}</b>
          <span className="text-[0.9375rem]">{event.venue.address}</span>
          <a
            href={mapsUrl(event.venue)}
            target="_blank"
            rel="noreferrer"
            className="mt-2 inline-flex h-11 items-center rounded-full bg-secondary px-5 font-bold text-secondary-foreground no-underline outline-none focus-visible:ring-4 focus-visible:ring-ring"
          >
            Chỉ đường
          </a>
        </div>
      </section>

      <TicketClassesSection event={event} />
      <SalePhasesSection event={event} sale={sale} now={now} />
      <MerchSection eventId={event.id} />
      <SimilarEvents eventId={event.id} />

      <div
        data-bottom-bar
        className="sticky bottom-4 z-30 mx-3 flex max-w-[45rem] md:mx-auto items-center gap-3 rounded-full bg-secondary py-2 pr-2 pl-6 text-secondary-foreground shadow-lg"
      >
        <span className="flex-1 text-[0.8125rem] leading-tight">
          {minPrice === null ? (
            "Chưa có giá vé"
          ) : (
            <>
              Từ <b className="text-[1.0625rem]">{formatVnd(minPrice)}</b>
            </>
          )}
          <br />
          {event.title}
        </span>
        {action.enabled ? (
          <Button asChild size="lg">
            <Link to={`/events/${event.id}/${action.to ?? "buy"}`}>{action.label}</Link>
          </Button>
        ) : (
          <Button type="button" size="lg" disabled>
            {action.label}
          </Button>
        )}
      </div>
    </article>
  );
}

function CoverTicket({ event, sale }: { event: CatalogDetail; sale: SaleState }) {
  const src = bannerSrc(event.banner_key, event.banner_url);
  const limit = sale.phase?.per_user_limit;
  return (
    <div className="relative md:order-1">
      <div className="mx-auto w-full max-w-[32.5rem] -rotate-3 bg-card text-card-foreground">
        <Image
          src={src}
          className="block aspect-[16/10] w-full object-cover"
          fallback={
            <div
              aria-hidden="true"
              className="relative aspect-[16/10] overflow-hidden bg-tier-2 text-tier-2-foreground"
            >
              <span className="absolute -top-10 -right-10 size-48 rounded-full bg-current opacity-20" />
              <span className="absolute bottom-2 left-5 text-[7.5rem] leading-[0.8] font-extrabold tracking-[-0.06em]">
                {String(vnParts(event.start_at).day).padStart(2, "0")}
              </span>
            </div>
          }
        />
        <TearLine />
        <div className="px-5 pt-4 pb-5 text-sm font-semibold">
          {formatDateTime(event.start_at)} · {event.venue.name}
        </div>
      </div>
      {limit ? (
        <div
          aria-hidden="true"
          className="absolute -top-5 -right-1 size-[6rem] rotate-12 md:top-auto md:right-4 md:-bottom-6 md:size-[8.125rem]"
        >
          <svg viewBox="0 0 100 100" className="absolute inset-0 size-full">
            <polygon
              className="fill-tier-1"
              points="50,0 59,21 80,8 75,32 99,33 81,49 99,66 75,67 80,92 59,79 50,100 41,79 20,92 25,67 1,66 19,49 1,33 25,32 20,8 41,21"
            />
          </svg>
          <span className="absolute inset-0 flex items-center justify-center text-center text-sm leading-[1.05] font-extrabold text-tier-1-foreground">
            Tối đa
            <br />
            {limit} vé
          </span>
        </div>
      ) : null}
    </div>
  );
}

function SaleCountdown({ sale, now }: { sale: SaleState; now: number }) {
  if (!sale.phase || sale.status === "CLOSED") return null;
  const target = sale.status === "UPCOMING" ? sale.phase.starts_at : sale.phase.ends_at;
  const left = countdownTo(target, now);
  if (!left) return null;
  const caption = sale.status === "UPCOMING" ? "Mở bán sau" : "Đợt bán đóng sau";
  const parts = [
    { value: left.days, unit: "ngày" },
    { value: left.hours, unit: "giờ" },
    { value: left.minutes, unit: "phút" },
    { value: left.seconds, unit: "giây" },
  ];
  return (
    <div className="flex flex-col gap-2">
      <span className="text-[0.9375rem] font-semibold">{caption}</span>
      {/* Nhãn đọc theo phút để trình đọc màn hình không đọc lại mỗi giây. */}
      <div
        role="timer"
        aria-label={`${caption} ${left.days} ngày ${left.hours} giờ ${left.minutes} phút`}
        className="flex max-w-[27.5rem] gap-2"
      >
        {parts.map((part, i) => (
          <div
            key={part.unit}
            aria-hidden="true"
            className={cn(
              "flex-1 p-2.5 text-center",
              i === parts.length - 1
                ? "bg-primary text-primary-foreground"
                : "bg-card text-card-foreground",
              TILTS[i],
            )}
          >
            <b className="block text-4xl leading-[0.9] font-extrabold">
              {String(part.value).padStart(2, "0")}
            </b>
            <span className="text-xs font-semibold">{part.unit}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function TicketClassesSection({ event }: { event: CatalogDetail }) {
  if (event.ticket_classes.length === 0) return null;
  const tones = tierTones(event.ticket_classes);
  const classes = [...event.ticket_classes].sort(
    (a, b) => b.price_vnd - a.price_vnd || a.id.localeCompare(b.id),
  );
  const seated = classes.some((tc) => tc.kind === "SEATED") && event.seat_map !== null;
  return (
    <section className="bg-card text-card-foreground">
      <div className="mx-auto flex max-w-page flex-col gap-8 px-4 py-8 md:px-8 md:py-12 xl:px-16">
        <h2 className="m-0 text-[2rem] leading-[0.95] font-extrabold tracking-[-0.04em] md:text-[2.75rem]">
          {countWord(classes.length)} hạng vé
          {seated ? (
            <>
              <br />
              <span className="font-serif font-medium text-emphasis italic">một sơ đồ</span>
            </>
          ) : null}
        </h2>
        <ul className="m-0 grid list-none grid-cols-2 gap-4 p-0 md:grid-cols-4 md:gap-6">
          {classes.map((tc, i) => (
            <li
              key={tc.id}
              className={cn(
                "p-4 md:p-6",
                TONE_CLASS[tones.get(tc.id) ?? 4],
                TILTS[i % TILTS.length],
              )}
            >
              <b className="block text-[1.625rem] leading-tight font-extrabold md:text-[2rem]">
                {tc.name}
              </b>
              <span className="block text-lg font-extrabold">{formatVnd(tc.price_vnd)}</span>
              <span className="font-serif text-sm italic">
                {tc.capacity.toLocaleString("vi-VN")} {tc.kind === "SEATED" ? "ghế" : "vé đứng"}
              </span>
            </li>
          ))}
        </ul>
        {event.seat_map ? (
          <Link
            to={`/events/${event.id}/seats`}
            className="self-start rounded-full border-2 border-current px-5 py-2.5 font-bold no-underline outline-none focus-visible:ring-4 focus-visible:ring-ring"
          >
            Xem sơ đồ ghế
          </Link>
        ) : null}
      </div>
    </section>
  );
}

function SalePhasesSection({
  event,
  sale,
  now,
}: {
  event: CatalogDetail;
  sale: SaleState;
  now: number;
}) {
  const phases = sortPhases(event.sale_phases);
  if (phases.length === 0) return null;
  return (
    <section className="mx-auto flex max-w-page flex-col gap-8 px-4 py-8 md:px-8 md:py-12 xl:px-16">
      <h2 className="m-0 text-[2rem] leading-[0.95] font-extrabold tracking-[-0.04em] md:text-[2.75rem]">
        {countWord(phases.length)} đợt{" "}
        <span className="font-serif font-medium text-emphasis italic">mở bán</span>
      </h2>
      <ol className="m-0 grid list-none gap-5 p-0 md:grid-cols-2">
        {phases.map((phase, i) => {
          const current = sale.phase?.id === phase.id && sale.status === "ON_SALE";
          const ended = Date.parse(phase.ends_at) <= now;
          const rules = [
            phase.queue_enabled ? "Phòng chờ" : "Không cần xếp hàng",
            `tối đa ${phase.per_user_limit} vé`,
            ...(phase.require_kyc ? ["cần xác minh CCCD"] : []),
          ];
          return (
            <li
              key={phase.id}
              className={cn(
                "flex flex-col gap-1.5 p-5",
                current ? "bg-primary text-primary-foreground" : "bg-card text-card-foreground",
                ended && "opacity-70",
                i % 2 === 0 ? "-rotate-1" : "rotate-1",
              )}
            >
              <span className="text-sm font-semibold">
                Đợt {i + 1}
                {current ? " · Đang mở" : ended ? " · Đã kết thúc" : ""}
              </span>
              <b className="text-2xl leading-none font-extrabold md:text-[1.75rem]">
                {formatShortDateTime(phase.starts_at)} → {formatShortDateTime(phase.ends_at)}
              </b>
              <span className="text-[0.9375rem]">{rules.join(" · ")}</span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** Merch đang bán của sự kiện; mua riêng ở trang sản phẩm hoặc kèm vé ở giỏ hàng. Neo `#merch`. */
function MerchSection({ eventId }: { eventId: string }) {
  const merch = useMerch(eventId);
  const { hash } = useLocation();
  const items = merch.data ?? [];
  useEffect(() => {
    if (hash === "#merch" && items.length > 0) {
      document.getElementById("merch")?.scrollIntoView?.({ block: "start" });
    }
  }, [hash, items.length]);
  if (items.length === 0) return null;
  return (
    <section
      id="merch"
      aria-label="Merch của sự kiện"
      className="scroll-mt-24 bg-stage text-stage-foreground"
    >
      <div className="mx-auto flex max-w-page flex-col gap-8 px-4 py-8 md:px-8 md:py-12 xl:px-16">
        <div className="flex flex-col gap-3">
          <h2 className="m-0 text-[2rem] leading-[0.95] font-extrabold tracking-[-0.04em] md:text-[2.75rem]">
            Merch <span className="font-serif font-medium text-stage-emphasis italic">đi kèm</span>
          </h2>
          <p className="m-0 max-w-[60ch] text-lg opacity-85">
            Mua riêng hoặc chọn kèm vé ở bước giỏ hàng; nhận tại quầy merch ngày diễn.
          </p>
        </div>
        <ul className="m-0 grid list-none gap-5 p-0 sm:grid-cols-2 lg:grid-cols-4">
          {items.map((product) => (
            <li key={product.id}>
              <MerchCard product={product} eventId={eventId} />
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function ShareButton({ title }: { title: string }) {
  const [copied, setCopied] = useState(false);
  const share = async () => {
    const url = window.location.href;
    try {
      if (typeof navigator.share === "function") {
        await navigator.share({ title, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Người dùng hủy chia sẻ hoặc trình duyệt chặn clipboard: không cần báo lỗi.
    }
  };
  return (
    <button
      type="button"
      onClick={() => void share()}
      className="inline-flex h-11 cursor-pointer items-center gap-2 rounded-full border-2 border-stage-foreground px-4 font-bold outline-none focus-visible:ring-4 focus-visible:ring-stage-emphasis/70"
    >
      <Share2 aria-hidden="true" className="size-5" />
      <span aria-live="polite">{copied ? "Đã chép link" : "Chia sẻ"}</span>
    </button>
  );
}
