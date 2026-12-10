import type { UseQueryResult } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
import { Link } from "react-router-dom";
import type { RecommendationItem } from "@/lib/ai/client";
import { useSimilarEvents, useTrendingEvents } from "@/lib/ai/queries";
import { trackInteraction } from "@/lib/ai/track";
import { formatDateTime } from "@/lib/catalog/format";
import { cn } from "@/lib/utils";
import { AiBoundary } from "./ai-boundary";

const TILTS = ["-rotate-1", "rotate-[0.8deg]", "-rotate-[0.6deg]", "rotate-[1.2deg]"] as const;

/**
 * Dải sự kiện gợi ý (UC-06). Đang tải, lỗi, quá thời gian chờ hoặc rỗng thì không hiện gì:
 * trang vẫn đầy đủ khi AI tắt. Bấm một gợi ý thì gửi lượt CLICK.
 */
function RecommendationStrip({
  query,
  title,
  emphasis,
  listLabel,
}: {
  query: UseQueryResult<RecommendationItem[]>;
  title: string;
  emphasis: string;
  listLabel: string;
}) {
  const items = (query.data ?? []).filter((item) => item.item_type === "EVENT");
  if (!query.isSuccess || items.length === 0) return null;
  return (
    <section>
      <div className="mx-auto flex max-w-[82rem] flex-col gap-6 px-4 py-12 md:px-8 md:py-16 xl:px-16">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="m-0 text-[2.25rem] leading-[0.95] font-extrabold tracking-[-0.05em] md:text-[3.5rem]">
            {title} <span className="font-serif font-medium text-emphasis italic">{emphasis}</span>
          </h2>
          <span className="inline-flex items-center gap-1.5 text-sm opacity-80">
            <Sparkles aria-hidden="true" className="size-4" />
            Gợi ý tự động, có thể chưa sát ý bạn
          </span>
        </div>
        <ul
          aria-label={listLabel}
          className="m-0 grid list-none gap-5 p-0 sm:grid-cols-2 lg:grid-cols-4"
        >
          {items.map((item, i) => (
            <li key={item.ref_id}>
              <Link
                to={`/events/${item.ref_id}`}
                onClick={() =>
                  trackInteraction({ item_type: "EVENT", ref_id: item.ref_id, kind: "CLICK" })
                }
                className={cn(
                  "flex h-full flex-col gap-2 bg-card p-5 text-card-foreground no-underline outline-none transition-transform duration-300 hover:-translate-y-1 hover:rotate-0 focus-visible:rotate-0 focus-visible:ring-4 focus-visible:ring-ring motion-reduce:transition-none",
                  TILTS[i % TILTS.length],
                )}
              >
                {item.starts_at ? (
                  <span className="text-sm font-semibold">{formatDateTime(item.starts_at)}</span>
                ) : null}
                <b className="text-xl leading-tight font-extrabold tracking-[-0.02em]">
                  {item.title}
                </b>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function SimilarEventsInner({ eventId }: { eventId: string }) {
  return (
    <RecommendationStrip
      query={useSimilarEvents(eventId)}
      title="Có thể bạn"
      emphasis="cũng thích"
      listLabel="Sự kiện tương tự"
    />
  );
}

function TrendingEventsInner() {
  return (
    <RecommendationStrip
      query={useTrendingEvents()}
      title="Đang"
      emphasis="thịnh hành"
      listLabel="Sự kiện thịnh hành"
    />
  );
}

/** Sự kiện tương tự ở trang chi tiết sự kiện. */
export function SimilarEvents({ eventId }: { eventId: string }) {
  return (
    <AiBoundary>
      <SimilarEventsInner eventId={eventId} />
    </AiBoundary>
  );
}

/** Sự kiện thịnh hành ở trang chủ. */
export function TrendingEvents() {
  return (
    <AiBoundary>
      <TrendingEventsInner />
    </AiBoundary>
  );
}
