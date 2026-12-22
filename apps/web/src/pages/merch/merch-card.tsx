import { Link } from "react-router-dom";
import { Package } from "lucide-react";
import { Image } from "@/components/ui/image";
import {
  merchProductPath,
  productSummary,
  type MerchEvent,
  type MerchProduct,
} from "@/lib/booking/merch";
import { formatDayMonth, formatVnd } from "@/lib/catalog/format";

/**
 * Thẻ sản phẩm merch: ảnh vuông, tên, sự kiện, giá thấp nhất. Bấm vào mở trang sản phẩm để chọn
 * phân loại và mua. `event` chỉ cần khi muốn hiện dòng ngày · tên sự kiện (cửa hàng, trang chủ).
 */
export function MerchCard({
  product,
  eventId,
  event,
}: {
  product: MerchProduct;
  eventId: string;
  event?: MerchEvent;
}) {
  const { minPrice, available } = productSummary(product);
  const soldOut = available === 0;
  return (
    <Link
      to={merchProductPath(eventId, product.id)}
      className="group flex h-full flex-col rounded-[1.375rem] border border-foreground/10 bg-card p-2.5 pb-4 text-card-foreground no-underline outline-none transition-[transform,box-shadow,border-color] duration-300 hover:-translate-y-1 hover:border-emphasis/50 hover:shadow-[0_24px_50px_-28px_rgb(0_0_0/0.55)] focus-visible:ring-4 focus-visible:ring-ring"
    >
      <span className="relative block aspect-square overflow-hidden rounded-[1.125rem] bg-accent">
        <Image
          src={product.thumbnail_url}
          className="size-full object-cover transition-transform duration-500 group-hover:scale-105"
          fallback={
            <span className="flex size-full items-center justify-center text-accent-foreground">
              <Package aria-hidden="true" className="size-12 opacity-70" />
            </span>
          }
        />
        {soldOut ? (
          <span className="absolute top-3 left-3 rounded-full bg-secondary px-3 py-1 text-[0.8125rem] font-bold text-secondary-foreground">
            Hết hàng
          </span>
        ) : null}
      </span>
      <span className="flex flex-1 flex-col gap-1 px-1 pt-3">
        <b className="text-base leading-tight font-extrabold">{product.name}</b>
        {event ? (
          <span className="line-clamp-1 text-[0.8125rem] text-muted-foreground">
            {formatDayMonth(event.start_at)} · {event.title}
          </span>
        ) : null}
        <span className="mt-auto pt-1 text-[0.9375rem] font-bold">
          {minPrice === null ? "Chưa có giá" : `từ ${formatVnd(minPrice)}`}
        </span>
      </span>
    </Link>
  );
}
