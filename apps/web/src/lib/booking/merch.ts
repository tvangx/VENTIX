import { useQuery } from "@tanstack/react-query";
import { merchApi, type MerchSchemas } from "@/lib/api";
import type { EventRef } from "@/lib/catalog/sale";

export type MerchProduct = MerchSchemas["schemas"]["PublicProduct"];
export type MerchSku = MerchSchemas["schemas"]["PublicSku"];
export type Combo = MerchSchemas["schemas"]["ComboResponse"];
type Quantities = Readonly<Record<string, number>>;
/** Thông tin sự kiện đi kèm sản phẩm merch (thẻ, bộ lọc cửa hàng). */
export type MerchEvent = EventRef;

/** Đường dẫn trang sản phẩm merch (merch-service chỉ tra sản phẩm theo sự kiện). */
export function merchProductPath(eventId: string, productId: string): string {
  return `/merch/${eventId}/${productId}`;
}

/** Tất cả sản phẩm đang bán của một sự kiện (mọi trang). */
export async function fetchMerch(eventId: string, signal?: AbortSignal): Promise<MerchProduct[]> {
  const all: MerchProduct[] = [];
  let cursor: string | undefined;
  do {
    const page: MerchSchemas["schemas"]["PublicProductPage"] = await merchApi.get("/v1/products", {
      query: { event_id: eventId, cursor },
      signal,
    });
    all.push(...page.items);
    cursor = page.next_cursor ?? undefined;
  } while (cursor);
  return all;
}

export const merchKey = (eventId: string) => ["merch", eventId] as const;

/** Merch đang bán của sự kiện. */
export function useMerch(eventId: string, enabled = true, refetchInterval?: number) {
  return useQuery({
    queryKey: merchKey(eventId),
    enabled,
    refetchInterval,
    queryFn: ({ signal }) => fetchMerch(eventId, signal),
  });
}

/** Giá thấp nhất và số còn bán của một sản phẩm. */
export function productSummary(product: MerchProduct): {
  minPrice: number | null;
  available: number;
} {
  const prices = product.skus.map((sku) => sku.price_vnd);
  return {
    minPrice: prices.length > 0 ? Math.min(...prices) : null,
    available: product.skus.reduce((sum, sku) => sum + sku.available, 0),
  };
}

export function useCombos(eventId: string) {
  return useQuery({
    queryKey: ["combos", eventId],
    queryFn: async ({ signal }) =>
      (await merchApi.get("/v1/combos", { query: { event_id: eventId }, signal })).items,
  });
}

export function hasCombo(combo: Combo, quantities: Quantities): boolean {
  return combo.items.every((item) => (quantities[item.sku_id] ?? 0) >= item.quantity);
}

/**
 * Giá tạm của SKU sau giảm giá combo, cùng quy tắc với merch-service (combo-price.ts).
 * Giá cuối cùng do server tính khi tạo đơn.
 */
export function comboPrice(
  sku: Pick<MerchSku, "id" | "price_vnd">,
  combos: readonly Combo[],
  quantities: Quantities,
): number {
  const discounts = combos
    .filter((combo) => combo.items.some((item) => item.sku_id === sku.id))
    .filter((combo) => hasCombo(combo, quantities))
    .map((combo) => combo.discount_pct);
  return Math.floor((sku.price_vnd * (100 - Math.max(0, ...discounts))) / 100);
}

/** Tên phân loại của SKU, ví dụ "M · Đen". */
export function variantName(sku: Pick<MerchSku, "attributes">): string {
  return Object.values(sku.attributes).join(" · ");
}

export function skuName(
  product: Pick<MerchProduct, "name">,
  sku: Pick<MerchSku, "attributes">,
): string {
  return [product.name, variantName(sku)].filter(Boolean).join(" · ");
}
