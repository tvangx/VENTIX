import { ShoppingBag } from "lucide-react";
import { Image } from "@/components/ui/image";
import { skuName } from "@/lib/booking/merch";
import type { DeskPickup } from "@/lib/merch/pickups";

/** Các món của một đơn merch: ảnh, số lượng, tên kèm phân loại. */
export function PickupItems({ items }: Pick<DeskPickup, "items">) {
  return (
    <ul aria-label="Các món merch" className="m-0 flex list-none flex-col gap-3 p-0">
      {items.map((item) => (
        <li key={item.sku_id} className="flex items-center gap-3">
          <Image
            src={item.thumbnail_url}
            className="size-14 shrink-0 rounded-[0.75rem] object-cover"
            fallback={
              <span className="flex size-14 shrink-0 items-center justify-center rounded-[0.75rem] border-2 border-current/25">
                <ShoppingBag aria-hidden="true" className="size-7" strokeWidth={1.6} />
              </span>
            }
          />
          <b className="text-2xl font-extrabold tabular-nums">{item.quantity}×</b>
          <span className="min-w-0 text-lg leading-tight font-semibold break-words">
            {skuName({ name: item.product_name }, item)}
          </span>
        </li>
      ))}
    </ul>
  );
}
