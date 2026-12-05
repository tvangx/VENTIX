import { Link } from "react-router-dom";
import { Package } from "lucide-react";
import { Image } from "@/components/ui/image";
import { productSummary, type MerchProduct } from "@/lib/booking/merch";
import { formatDayMonth, formatVnd } from "@/lib/catalog/format";
import type { CatalogCard } from "@/lib/catalog/sale";

/** Thẻ sản phẩm merch: ảnh vuông, tên, sự kiện, giá thấp nhất. Bấm vào mở phần merch của sự kiện. */
export function MerchCard({ product, event }: { product: MerchProduct; event?: CatalogCard }) {
  const { minPrice, available } = productSummary(product);
  const soldOut = available === 0;
  const body = (
    <>
      <span className="relative block aspect-square overflow-hidden rounded-[18px] bg-accent">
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
          <span className="absolute top-3 left-3 rounded-full bg-secondary px-3 py-1 text-[13px] font-bold text-secondary-foreground">
            Hết hàng
          </span>
        ) : null}
      </span>
      <span className="flex flex-1 flex-col gap-1 px-1 pt-3">
        <b className="text-lg leading-tight font-extrabold">{product.name}</b>
        {event ? (
          <span className="line-clamp-1 text-sm text-muted-foreground">
            {formatDayMonth(event.start_at)} · {event.title}
          </span>
        ) : null}
        <span className="mt-auto pt-1 text-[17px] font-bold">
          {minPrice === null ? "Chưa có giá" : `từ ${formatVnd(minPrice)}`}
        </span>
      </span>
    </>
  );
  const className =
    "group flex h-full flex-col rounded-[22px] border border-foreground/10 bg-card p-2.5 pb-4 text-card-foreground no-underline outline-none transition-[transform,box-shadow,border-color] duration-300 hover:-translate-y-1 hover:border-emphasis/50 hover:shadow-[0_24px_50px_-28px_rgb(0_0_0/0.55)] focus-visible:ring-4 focus-visible:ring-ring";
  return event ? (
    <Link to={`/events/${event.id}#merch`} className={className}>
      {body}
    </Link>
  ) : (
    <div className={className}>{body}</div>
  );
}
