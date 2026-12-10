import { useEffect, useState } from "react";
import { keepPreviousData, queryOptions, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { categoryEventIds } from "@/lib/ai/queries";
import { eventApi } from "@/lib/api";
import { toCatalogQuery, type CatalogQuery, type ExploreFilters } from "./filters";
import { provinceOf } from "./provinces";

type CatalogPage = Awaited<ReturnType<typeof fetchCatalogPage>>;

function fetchCatalogPage(query: CatalogQuery, signal?: AbortSignal) {
  return eventApi.get("/v1/events", { query, signal });
}

/** Tất cả các trang của một truy vấn danh sách (dùng khi phải lọc ở trình duyệt). */
export async function allCatalogPages(
  query: CatalogQuery,
  signal?: AbortSignal,
): Promise<CatalogPage["items"]> {
  const items: CatalogPage["items"] = [];
  let cursor: string | undefined;
  do {
    const page: CatalogPage = await fetchCatalogPage(cursor ? { ...query, cursor } : query, signal);
    items.push(...page.items);
    cursor = page.next_cursor ?? undefined;
  } while (cursor);
  return items;
}

/** Giá thấp nhất giảm dần; sự kiện chưa có giá xuống cuối; cùng giá thì diễn ra trước đứng trước. */
export function byPriceDesc<T extends { min_ticket_price_vnd: number | null; start_at: string }>(
  items: readonly T[],
): T[] {
  return [...items].sort((a, b) => {
    const pa = a.min_ticket_price_vnd;
    const pb = b.min_ticket_price_vnd;
    if (pa !== pb) return pb === null ? -1 : pa === null ? 1 : pb - pa;
    return a.start_at.localeCompare(b.start_at);
  });
}

export const catalogKeys = {
  list: (filters: ExploreFilters) => ["catalog", "list", filters] as const,
  detail: (id: string) => ["catalog", "detail", id] as const,
};

/**
 * Danh sách theo cursor của GET /v1/events. Mốc "hôm nay/cuối tuần/tháng này" tính một lần khi
 * bộ lọc đổi để các trang sau dùng cùng khoảng thời gian với trang đầu.
 */
export function useCatalogList(filters: ExploreFilters) {
  return useInfiniteQuery({
    queryKey: catalogKeys.list(filters),
    queryFn: async ({ pageParam, signal }) => {
      // Trang đầu chốt mốc thời gian; trang sau dùng lại mốc này.
      const now = pageParam?.now ?? Date.now();
      const query = toCatalogQuery(filters, now);
      if (filters.province || filters.category || filters.sort === "price_desc") {
        // Event-service chưa lọc theo tỉnh/thể loại và chưa sắp giá giảm dần: lấy hết kết quả của các
        // bộ lọc khác rồi lọc, sắp tại chỗ. Thể loại do ai-service suy ra; AI lỗi hoặc chậm thì bỏ
        // qua bộ lọc này (báo cho người dùng) thay vì làm hỏng trang Khám phá.
        const [all, category] = await Promise.all([
          allCatalogPages(query, signal),
          filters.category
            ? categoryEventIds(filters.category, signal).catch(() => null)
            : Promise.resolve(undefined),
        ]);
        let items = all;
        if (filters.province) {
          items = items.filter((card) => provinceOf(card)?.slug === filters.province);
        }
        if (category) items = items.filter((card) => category.ids.has(card.id));
        if (filters.sort === "price_desc") items = byPriceDesc(items);
        return {
          items,
          next_cursor: null,
          now,
          categoryUnavailable: category === null,
          categoryTruncated: category?.truncated ?? false,
        };
      }
      const page = await eventApi.get("/v1/events", {
        query: pageParam ? { ...query, cursor: pageParam.cursor } : query,
        signal,
      });
      return { ...page, now, categoryUnavailable: false, categoryTruncated: false };
    },
    initialPageParam: null as { cursor: string; now: number } | null,
    getNextPageParam: (lastPage) =>
      lastPage.next_cursor ? { cursor: lastPage.next_cursor, now: lastPage.now } : undefined,
    // Đổi bộ lọc vẫn giữ kết quả cũ trên màn hình tới khi có kết quả mới, tránh nháy trang trống.
    placeholderData: keepPreviousData,
  });
}

export function eventDetailOptions(id: string) {
  return queryOptions({
    queryKey: catalogKeys.detail(id),
    enabled: id !== "",
    queryFn: ({ signal }) => eventApi.get("/v1/events/{id}", { path: { id }, signal }),
  });
}

export function useEventDetail(id: string) {
  return useQuery(eventDetailOptions(id));
}

/** Thời điểm hiện tại, cập nhật theo chu kỳ (đếm ngược, tình trạng mở bán). */
export function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);
  return now;
}
