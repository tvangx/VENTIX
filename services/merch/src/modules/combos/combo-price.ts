interface Combo {
  discountPct: number;
  items: { skuId: string; quantity: number }[];
}

/**
 * Phần trăm giảm của từng SKU. Combo có hiệu lực khi đơn có đủ mọi món của nó; SKU nằm trong nhiều
 * combo thì lấy mức giảm cao nhất. Web tính giá tạm theo cùng quy tắc (apps/web/src/lib/booking/merch.ts).
 */
export function comboDiscounts(
  combos: readonly Combo[],
  quantities: ReadonlyMap<string, number>,
): Map<string, number> {
  const discounts = new Map<string, number>();
  for (const { items, discountPct } of combos) {
    if (!items.every((item) => (quantities.get(item.skuId) ?? 0) >= item.quantity)) continue;
    for (const { skuId } of items) {
      discounts.set(skuId, Math.max(discounts.get(skuId) ?? 0, discountPct));
    }
  }
  return discounts;
}

/** Giá sau giảm, làm tròn xuống tới đồng. */
export function discountedPrice(priceVnd: bigint, discountPct = 0): number {
  return Number((priceVnd * BigInt(100 - discountPct)) / 100n);
}
