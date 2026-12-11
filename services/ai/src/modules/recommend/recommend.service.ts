import { Inject, Injectable } from "@nestjs/common";
import { ProblemException } from "@ticketing/common";
import type { Pool } from "pg";
import { PG_POOL } from "../../app.tokens";
import { FOR_YOU_HISTORY_LIMIT, rankForYou, type ReasonCode, reasonText } from "./for-you";
import { ItemRow, RecommendReader } from "./recommend.repository";
import {
  isRecommendable,
  pickWithFallback,
  Ranked,
  rankMerch,
  RecommendationSource,
  TRENDING_WINDOW_DAYS,
  trendingScores,
} from "./scoring";

export interface RecommendedItem {
  ref_id: string;
  item_type: "EVENT" | "MERCH";
  title: string;
  starts_at: string | null;
  category_slug: string | null;
  score: number;
  source: RecommendationSource;
  /** Chỉ MERCH. */
  event_id?: string | null;
  available?: number;
}

export interface RecommendationReason {
  code: ReasonCode;
  text: string;
  /** Sự kiện trong lịch sử người dùng làm mốc (`SIMILAR_TO`, `ALSO_BOUGHT`). */
  anchor_event_id?: string;
  category_slug?: string;
}

export interface PersonalRecommendedItem extends RecommendedItem {
  reason: RecommendationReason;
}

export interface CategorySummary {
  slug: string;
  name: string;
  event_count: number;
}

/** Danh sách dự phòng theo thịnh hành (điểm > 0) rồi sắp diễn ra sớm nhất. */
export function trendingLists(
  events: ItemRow[],
  scores: Map<string, number>,
  category?: string | null,
): { trending: Ranked[]; upcoming: Ranked[] } {
  const scoped = category ? events.filter((e) => e.category_slug === category) : events;
  const trending = scoped
    .map((e) => ({ id: e.id, score: scores.get(e.id) ?? 0, source: "trending" as const }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  const upcoming = [...scoped]
    .sort(
      (a, b) =>
        (a.starts_at?.getTime() ?? Infinity) - (b.starts_at?.getTime() ?? Infinity) ||
        a.id.localeCompare(b.id),
    )
    .map((e) => ({ id: e.id, score: 0, source: "upcoming" as const }));
  return { trending, upcoming };
}

/**
 * API gợi ý đọc từ bảng tính sẵn (`item_neighbors`, `items.category_slug`) và tính thịnh hành
 * lúc gọi. Mọi danh sách sự kiện đi qua `isRecommendable`: không trả sự kiện đã hủy/đã đóng bán.
 */
@Injectable()
export class RecommendService {
  private readonly reader: RecommendReader;

  constructor(@Inject(PG_POOL) pool: Pool) {
    this.reader = new RecommendReader(pool);
  }

  private async eligibleEvents(now: Date): Promise<Map<string, ItemRow>> {
    const events = await this.reader.visibleItems("EVENT");
    return new Map(
      events
        .filter((e) =>
          isRecommendable(
            {
              status: "ACTIVE",
              cancelled: false,
              startsAt: e.starts_at,
              saleEndsAt: e.sale_ends_at,
            },
            now,
          ),
        )
        .map((e) => [e.id, e]),
    );
  }

  private async trendingMap(now: Date): Promise<Map<string, number>> {
    const since = new Date(now.getTime() - TRENDING_WINDOW_DAYS * 86_400_000);
    return trendingScores(await this.reader.interactionsSince(since), now);
  }

  private toItems(ranked: Ranked[], byId: Map<string, ItemRow>): RecommendedItem[] {
    return ranked.flatMap((r) => {
      const item = byId.get(r.id);
      return item ? [toRecommended(item, r.score, r.source)] : [];
    });
  }

  async similar(eventId: string, k: number, now = new Date()): Promise<RecommendedItem[]> {
    const events = await this.eligibleEvents(now);
    const source = await this.reader.eventByRef(eventId);
    const neighbors: Ranked[] = source
      ? (await this.reader.neighborsOf(source.id))
          .filter((n) => events.has(n.neighbor_id))
          .map((n) => ({ id: n.neighbor_id, score: n.score, source: "neighbors" }))
      : [];
    const scores = await this.trendingMap(now);
    const all = [...events.values()];
    const sameCategory = source?.category_slug
      ? trendingLists(all, scores, source.category_slug).trending
      : [];
    const global = trendingLists(all, scores);
    const exclude = new Set(source ? [source.id] : []);
    const picked = pickWithFallback(
      [neighbors, sameCategory, global.trending, global.upcoming],
      k,
      exclude,
    );
    return this.toItems(picked, events);
  }

  async trending(k: number, category?: string, now = new Date()): Promise<RecommendedItem[]> {
    const events = await this.eligibleEvents(now);
    const lists = trendingLists([...events.values()], await this.trendingMap(now), category);
    return this.toItems(pickWithFallback([lists.trending, lists.upcoming], k), events);
  }

  /**
   * "Dành cho bạn" (AI-10, UC-06 A2): chỉ dữ liệu của chính `userId` (lấy từ JWT ở controller).
   * Người dùng chưa có lịch sử vẫn nhận danh sách thịnh hành/sắp diễn ra kèm lý do chung.
   */
  async forUser(userId: string, k: number, now = new Date()): Promise<PersonalRecommendedItem[]> {
    const events = await this.eligibleEvents(now);
    const history = await this.reader.userEventHistory(userId);
    const seeds = history.slice(0, FOR_YOU_HISTORY_LIMIT).map((h) => h.id);
    const candidates = (await this.reader.neighborsOfMany(seeds)).filter((edge) =>
      events.has(edge.neighborId),
    );
    // Chỉ cặp có đồng mua mới có thể thành lý do ALSO_BOUGHT: đếm người mua chung cho ngưỡng.
    const coBuyers = await this.reader.coBuyerCounts(
      candidates
        .filter((edge) => edge.cooccurScore > 0)
        .map((edge): [string, string] => [edge.itemId, edge.neighborId]),
    );
    const neighbors = candidates.map((edge) => ({
      ...edge,
      coBuyers: coBuyers.get(`${edge.itemId}:${edge.neighborId}`) ?? 0,
    }));
    const lists = trendingLists([...events.values()], await this.trendingMap(now));
    const ranked = rankForYou(
      {
        history: history.map((h) => ({
          id: h.id,
          categorySlug: h.category_slug,
          purchased: h.purchased,
        })),
        neighbors,
        trending: lists.trending,
        upcoming: lists.upcoming,
        categoryOf: (id) => events.get(id)?.category_slug ?? null,
      },
      k,
    );
    const historyById = new Map(history.map((h) => [h.id, h]));
    const categoryNames = new Map((await this.reader.categories()).map((c) => [c.slug, c.name]));
    return ranked.flatMap((r) => {
      const item = events.get(r.id);
      if (!item) return [];
      const anchor = r.reason.anchorId ? historyById.get(r.reason.anchorId) : undefined;
      const slug = r.reason.categorySlug;
      const reason: RecommendationReason = {
        code: r.reason.code,
        text: reasonText(r.reason, anchor, slug ? categoryNames.get(slug) : undefined),
      };
      if (anchor) reason.anchor_event_id = anchor.ref_id;
      if (slug) reason.category_slug = slug;
      return [{ ...toRecommended(item, r.score, r.source), reason }];
    });
  }

  async merch(eventId: string, k: number, now = new Date()): Promise<RecommendedItem[]> {
    const events = await this.eligibleEvents(now);
    const source = await this.reader.eventByRef(eventId);
    const neighborScore = new Map<string, number>();
    if (source) {
      for (const n of await this.reader.neighborsOf(source.id)) {
        const ref = events.get(n.neighbor_id)?.ref_id;
        if (ref) neighborScore.set(ref, n.score);
      }
    }
    // Merch cùng sự kiện: 1 + độ quan tâm chuẩn hóa (xem/click/mua, cùng công thức thịnh hành) để
    // món được quan tâm nhiều lên trước; > 1 nghĩa là có tín hiệu thật (FE gắn nhãn "Gợi ý", AI-09).
    const popularity = await this.trendingMap(now);
    const allMerch = await this.reader.visibleItems("MERCH");
    const ownMerch = allMerch.filter((m) => m.event_ref_id === eventId);
    const maxOwn = Math.max(0, ...ownMerch.map((m) => popularity.get(m.id) ?? 0));
    const candidates = allMerch.flatMap((m) => {
      if (m.event_ref_id === eventId) {
        const share = maxOwn > 0 ? (popularity.get(m.id) ?? 0) / maxOwn : 0;
        return [{ ...m, score: 1 + share, source: "neighbors" as const }];
      }
      const score = m.event_ref_id ? neighborScore.get(m.event_ref_id) : undefined;
      return score === undefined ? [] : [{ ...m, score, source: "neighbors" as const }];
    });
    return rankMerch(candidates)
      .slice(0, k)
      .map((m) => toRecommended(m, m.score, m.source));
  }

  async categories(now = new Date()): Promise<CategorySummary[]> {
    const events = [...(await this.eligibleEvents(now)).values()];
    return (await this.reader.categories()).map((c) => ({
      slug: c.slug,
      name: c.name,
      event_count: events.filter((e) => e.category_slug === c.slug).length,
    }));
  }

  /**
   * `scope=recommendable` (mặc định): chỉ sự kiện còn gợi ý được. `scope=all`: mọi sự kiện đang hiện
   * (chưa hủy/ẩn) của thể loại, kể cả đã đóng bán/đã diễn ra, để FE lọc danh sách catalog đúng (AI-09).
   */
  async categoryEvents(
    slug: string,
    k: number,
    scope: "recommendable" | "all" = "recommendable",
    now = new Date(),
  ): Promise<RecommendedItem[]> {
    const categories = await this.reader.categories();
    if (!categories.some((c) => c.slug === slug)) {
      throw new ProblemException("CATEGORY_NOT_FOUND", 404, "Unknown category");
    }
    const events =
      scope === "all"
        ? new Map((await this.reader.visibleItems("EVENT")).map((e) => [e.id, e]))
        : await this.eligibleEvents(now);
    const lists = trendingLists([...events.values()], await this.trendingMap(now), slug);
    return this.toItems(pickWithFallback([lists.trending, lists.upcoming], k), events);
  }
}

function toRecommended(
  item: ItemRow,
  score: number,
  source: RecommendationSource,
): RecommendedItem {
  const out: RecommendedItem = {
    ref_id: item.ref_id,
    item_type: item.item_type,
    title: item.title,
    starts_at: item.starts_at ? item.starts_at.toISOString() : null,
    category_slug: item.category_slug,
    score: Math.round(score * 10_000) / 10_000,
    source,
  };
  if (item.item_type === "MERCH") {
    out.event_id = item.event_ref_id;
    out.available = item.available;
  }
  return out;
}
