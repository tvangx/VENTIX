import { useQueries } from "@tanstack/react-query";
import { fetchMerch, merchKey, type MerchProduct } from "@/lib/booking/merch";
import type { CatalogCard } from "./sale";

// Merch-service chỉ liệt kê sản phẩm theo từng sự kiện (GET /v1/products?event_id=), nên "cửa hàng"
// gom sản phẩm của các sự kiện sắp diễn ra, mỗi sự kiện một lần gọi (cache chung với trang sự kiện).

export interface ShowcaseItem {
  product: MerchProduct;
  event: CatalogCard;
}

export function useMerchShowcase(events: readonly CatalogCard[], maxEvents: number) {
  const picked = events.slice(0, maxEvents);
  return useQueries({
    queries: picked.map((event) => ({
      queryKey: merchKey(event.id),
      staleTime: 60_000,
      queryFn: ({ signal }: { signal: AbortSignal }) => fetchMerch(event.id, signal),
    })),
    combine: (results) => ({
      pending: picked.length > 0 && results.some((r) => r.isPending),
      failed: results.length > 0 && results.every((r) => r.isError),
      items: results.flatMap((result, i): ShowcaseItem[] => {
        const event = picked[i];
        return event ? (result.data ?? []).map((product) => ({ product, event })) : [];
      }),
    }),
  });
}
