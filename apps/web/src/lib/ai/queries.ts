import { useQuery } from "@tanstack/react-query";
import { AI_WIDGET_TIMEOUT_MS, aiApi } from "./client";

// Hook gợi ý (UC-06). Không retry: AI lỗi hoặc chậm quá AI_WIDGET_TIMEOUT_MS thì widget ẩn luôn,
// không thử lại làm trang chậm thêm (ADR-0026 quyết định 9).
const AI_QUERY = { retry: false, staleTime: 5 * 60_000, refetchOnWindowFocus: false } as const;

const SIMILAR_K = 8;
const TRENDING_K = 8;
const MERCH_K = 20;
/** Trần `k` của GET /v1/categories/{slug}/events. */
export const CATEGORY_EVENTS_K = 50;

export const aiKeys = {
  similar: (eventId: string) => ["ai", "similar", eventId] as const,
  trending: ["ai", "trending"] as const,
  merch: (eventId: string) => ["ai", "merch", eventId] as const,
  categories: ["ai", "categories"] as const,
};

/**
 * Hủy request khi quá AI_WIDGET_TIMEOUT_MS hoặc khi React Query hủy. Dùng AbortSignal thay vì chỉ
 * dựa vào `timeout` của XHR: axios reject ngay khi signal hủy, với mọi adapter.
 */
function withTimeout<T>(
  outer: AbortSignal | undefined,
  run: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  outer?.addEventListener("abort", abort);
  const timer = setTimeout(abort, AI_WIDGET_TIMEOUT_MS);
  return run(controller.signal).finally(() => {
    clearTimeout(timer);
    outer?.removeEventListener("abort", abort);
  });
}

export function useSimilarEvents(eventId: string) {
  return useQuery({
    ...AI_QUERY,
    queryKey: aiKeys.similar(eventId),
    enabled: eventId !== "",
    queryFn: ({ signal: outer }) =>
      withTimeout(outer, async (signal) => {
        const { items } = await aiApi.get("/v1/recommendations/similar", {
          query: { event_id: eventId, k: SIMILAR_K },
          signal,
        });
        return items;
      }),
  });
}

export function useTrendingEvents() {
  return useQuery({
    ...AI_QUERY,
    queryKey: aiKeys.trending,
    queryFn: ({ signal: outer }) =>
      withTimeout(outer, async (signal) => {
        const { items } = await aiApi.get("/v1/recommendations/trending", {
          query: { k: TRENDING_K },
          signal,
        });
        return items;
      }),
  });
}

export function useRelatedMerch(eventId: string) {
  return useQuery({
    ...AI_QUERY,
    queryKey: aiKeys.merch(eventId),
    enabled: eventId !== "",
    queryFn: ({ signal: outer }) =>
      withTimeout(outer, async (signal) => {
        const { items } = await aiApi.get("/v1/recommendations/merch", {
          query: { event_id: eventId, k: MERCH_K },
          signal,
        });
        return items;
      }),
  });
}

export function useCategories() {
  return useQuery({
    ...AI_QUERY,
    queryKey: aiKeys.categories,
    queryFn: ({ signal: outer }) =>
      withTimeout(outer, async (signal) => (await aiApi.get("/v1/categories", { signal })).items),
  });
}

/**
 * Id mọi sự kiện đang hiện của một thể loại, kể cả đã đóng bán/đã diễn ra (`scope=all`), để lọc
 * danh sách catalog ở trình duyệt mà không làm mất sự kiện (review AI-09 C1). `truncated` = chạm
 * trần `k`, có thể còn sự kiện thuộc thể loại mà không có trong tập.
 */
export function categoryEventIds(
  slug: string,
  outer?: AbortSignal,
): Promise<{ ids: Set<string>; truncated: boolean }> {
  return withTimeout(outer, async (signal) => {
    const { items } = await aiApi.get("/v1/categories/{slug}/events", {
      path: { slug },
      query: { k: CATEGORY_EVENTS_K, scope: "all" },
      signal,
    });
    return {
      ids: new Set(items.map((item) => item.ref_id)),
      truncated: items.length >= CATEGORY_EVENTS_K,
    };
  });
}
