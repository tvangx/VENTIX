import { useQuery } from "@tanstack/react-query";
import { merchApi, type MerchSchemas } from "@/lib/api";

export type MerchProduct = MerchSchemas["schemas"]["PublicProduct"];
export type MerchSku = MerchSchemas["schemas"]["PublicSku"];

/** Merch đang bán của sự kiện. */
export function useMerch(eventId: string, enabled = true) {
  return useQuery({
    queryKey: ["merch", eventId],
    enabled,
    queryFn: async ({ signal }) => {
      const all: MerchProduct[] = [];
      let cursor: string | undefined;
      do {
        const page: MerchSchemas["schemas"]["PublicProductPage"] = await merchApi.get(
          "/v1/products",
          { query: { event_id: eventId, cursor }, signal },
        );
        all.push(...page.items);
        cursor = page.next_cursor ?? undefined;
      } while (cursor);
      return all;
    },
  });
}

/** Tên phân loại của SKU, ví dụ "M · Đen". */
export function variantName(sku: MerchSku): string {
  return Object.values(sku.attributes).join(" · ");
}

export function skuName(product: MerchProduct, sku: MerchSku): string {
  return [product.name, variantName(sku)].filter(Boolean).join(" · ");
}
