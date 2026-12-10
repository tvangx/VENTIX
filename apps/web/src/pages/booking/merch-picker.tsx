import { Alert } from "@/components/ui/alert";
import { useState } from "react";
import { ShoppingBag, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Image } from "@/components/ui/image";
import {
  hasCombo,
  skuName,
  useMerch,
  variantName,
  type Combo,
  type MerchProduct,
} from "@/lib/booking/merch";
import type { RecommendationItem } from "@/lib/ai/client";
import { useRelatedMerch } from "@/lib/ai/queries";
import { trackInteraction } from "@/lib/ai/track";
import { TONE_CLASS } from "@/lib/booking/ticket-lines";
import { formatVnd } from "@/lib/catalog/format";
import { cn } from "@/lib/utils";
import { Stepper } from "./checkout-layout";

type Quantities = Readonly<Record<string, number>>;
type Change = (id: string, by: number) => void;

const LOW_STOCK = 20;
/** Booking nhận tối đa 1000 món mỗi dòng. */
const MAX_QUANTITY = 1000;
/** Số món còn hàng được gắn nhãn "Gợi ý" theo thứ tự của ai-service. */
const SUGGESTED = 2;
/** ai-service: merch cùng sự kiện có điểm 1 + độ quan tâm; > 1 nghĩa là có lượt xem/click/mua thật. */
const NO_SIGNAL_SCORE = 1;

/**
 * Món của chính sự kiện được quan tâm nhiều nhất theo ai-service (UC-06 merch liên quan): chỉ món
 * còn hàng và có tín hiệu thật (điểm > 1), không gắn nhãn chỉ vì còn hàng. Chỉ gắn nhãn, không xếp
 * lại danh sách: gợi ý về sau (tối đa 1 giây) không làm xô lệch bước giỏ hàng.
 */
function suggestedIds(items: readonly RecommendationItem[] | undefined, eventId: string) {
  const ids = (items ?? [])
    .filter((item) => item.item_type === "MERCH" && item.event_id === eventId)
    .filter((item) => (item.available ?? 0) > 0 && item.score > NO_SIGNAL_SCORE)
    .map((item) => item.ref_id);
  return new Set(ids.slice(0, SUGGESTED));
}

/** Mua thêm merch cùng vé (V-105 `Checkout-D`, "Thêm kỷ niệm"). */
export function MerchPicker({
  eventId,
  combos,
  quantities,
  onChange,
}: {
  eventId: string;
  /** Combo của các hạng vé đang có trong giỏ. */
  combos: readonly Combo[];
  quantities: Quantities;
  onChange: Change;
}) {
  const merch = useMerch(eventId);
  const suggested = suggestedIds(useRelatedMerch(eventId).data, eventId);
  if (merch.isPending || merch.data?.length === 0) return null;
  return (
    <section className="flex w-full flex-col items-start gap-6">
      <h2 className="m-0 text-3xl font-extrabold tracking-[-0.04em] md:text-[2.75rem]">
        Thêm <span className="font-serif font-medium text-emphasis italic">kỷ niệm</span>
      </h2>
      {merch.data
        ? combos.map((combo) => (
            <ComboOffer
              key={combo.id}
              combo={combo}
              products={merch.data}
              quantities={quantities}
              onChange={onChange}
            />
          ))
        : null}
      {merch.data ? (
        <ul className="m-0 grid w-full list-none grid-cols-1 items-start gap-6 p-0 sm:grid-cols-2 xl:grid-cols-3">
          {merch.data.map((product, i) => (
            <ProductCard
              key={product.id}
              product={product}
              suggested={suggested.has(product.id)}
              className={cn(
                TONE_CLASS[((i % 3) + 1) as 1 | 2 | 3],
                i % 2 ? "rotate-1" : "-rotate-1",
              )}
              quantities={quantities}
              onChange={onChange}
            />
          ))}
        </ul>
      ) : (
        <>
          <Alert>Lỗi: chưa tải được merch. Bạn vẫn đặt vé được.</Alert>
          <Button type="button" variant="outline" onClick={() => void merch.refetch()}>
            Thử lại
          </Button>
        </>
      )}
    </section>
  );
}

function ComboOffer({
  combo,
  products,
  quantities,
  onChange,
}: {
  combo: Combo;
  products: readonly MerchProduct[];
  quantities: Quantities;
  onChange: Change;
}) {
  const items = combo.items.map((item) => {
    const product = products.find(({ skus }) => skus.some(({ id }) => id === item.sku_id));
    const sku = product?.skus.find(({ id }) => id === item.sku_id);
    return {
      ...item,
      name: product && sku ? skuName(product, sku) : "Merch",
      available: sku?.available ?? 0,
    };
  });
  const soldOut = items.some((item) => item.available < item.quantity);
  const added = hasCombo(combo, quantities);
  const add = () => {
    for (const { sku_id, quantity } of items) {
      const missing = quantity - (quantities[sku_id] ?? 0);
      if (missing > 0) onChange(sku_id, missing);
    }
  };
  return (
    <div className="flex w-full flex-wrap items-center justify-between gap-4 border-2 border-dashed border-current px-5 py-4">
      <span>
        <b className="text-xl">{combo.name}</b>
        <br />
        {items.map((item) => `${item.quantity} × ${item.name}`).join(", ")} · giảm{" "}
        {combo.discount_pct}% merch
      </span>
      {added ? (
        <b role="status">Đã giảm giá ✓</b>
      ) : (
        <Button type="button" disabled={soldOut} onClick={add}>
          {soldOut ? "Hết hàng" : "Thêm combo"}
        </Button>
      )}
    </div>
  );
}

function ProductCard({
  product,
  suggested,
  className,
  quantities,
  onChange,
}: {
  product: MerchProduct;
  suggested: boolean;
  className: string;
  quantities: Quantities;
  onChange: Change;
}) {
  const [selected, setSelected] = useState<string>();
  const sku =
    product.skus.find(({ id }) => id === selected) ??
    product.skus.find(({ available }) => available > 0) ??
    product.skus[0];
  if (!sku) return null;
  return (
    <li className={cn("flex flex-col", className)}>
      <Image
        src={product.thumbnail_url}
        className="h-40 w-full object-cover"
        fallback={
          <span className="flex h-40 items-center justify-center">
            <ShoppingBag aria-hidden="true" className="size-20" strokeWidth={1.4} />
          </span>
        }
      />
      <div className="flex flex-col gap-3 px-5 pb-5">
        {suggested ? (
          <span className="inline-flex items-center gap-1 self-start rounded-full bg-background px-2.5 py-0.5 text-xs font-bold text-foreground">
            <Sparkles aria-hidden="true" className="size-3.5" />
            Gợi ý
          </span>
        ) : null}
        <b className="text-[1.1875rem]">{product.name}</b>
        {product.skus.length > 1 ? (
          <div role="group" aria-label={`Loại ${product.name}`} className="flex flex-wrap gap-2">
            {product.skus.map((option) => (
              <button
                key={option.id}
                type="button"
                aria-pressed={option.id === sku.id}
                onClick={() => setSelected(option.id)}
                className={cn(
                  "min-h-11 min-w-11 cursor-pointer rounded-full border-2 border-current px-3 text-sm font-bold",
                  option.id === sku.id && "bg-background text-foreground",
                )}
              >
                {variantName(option) || option.sku_code}
              </button>
            ))}
          </div>
        ) : null}
        <span>
          {formatVnd(sku.price_vnd)}
          {sku.available === 0 ? " · hết hàng" : null}
          {sku.available > 0 && sku.available <= LOW_STOCK ? ` · còn ${sku.available}` : null}
        </span>
        <Stepper
          label={skuName(product, sku)}
          quantity={quantities[sku.id] ?? 0}
          max={Math.min(sku.available, MAX_QUANTITY)}
          onChange={(by) => {
            // Thêm món đang được gợi ý: tín hiệu CLICK cho ai-service (bắn rồi quên).
            if (suggested && by > 0 && (quantities[sku.id] ?? 0) === 0) {
              trackInteraction({ item_type: "MERCH", ref_id: product.id, kind: "CLICK" });
            }
            onChange(sku.id, by);
          }}
        />
      </div>
    </li>
  );
}
