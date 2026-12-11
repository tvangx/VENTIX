import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { useMutation } from "@tanstack/react-query";
import { CalendarDays, ChevronLeft, MapPin, Package, Store } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Image } from "@/components/ui/image";
import { EmptyState } from "@/components/ui/panel";
import { trackInteraction } from "@/lib/ai/track";
import { bookingApi, toProblem } from "@/lib/api";
import { useAccount } from "@/lib/auth/account";
import { loginPathFor } from "@/lib/auth/redirect";
import { productSummary, useMerch, variantName, type MerchSku } from "@/lib/booking/merch";
import { createOrder } from "@/lib/booking/orders";
import { formatDateTime, formatVnd } from "@/lib/catalog/format";
import { useEventDetail } from "@/lib/catalog/queries";
import type { CatalogDetail } from "@/lib/catalog/sale";
import { useAuthStore } from "@/lib/http/auth-store";
import { cn } from "@/lib/utils";
import { Stepper } from "@/pages/booking/checkout-layout";
import { MerchCard } from "./merch-card";

// Trang sản phẩm merch: chọn phân loại (SKU), số lượng rồi mua riêng (đơn chỉ có merch). Booking
// tạo đơn như đơn vé (cần lượt mua của sự kiện), sau đó trang đơn hàng lo thanh toán.
// merch-service chưa có API lấy một sản phẩm theo id nên trang tải danh sách merch của sự kiện
// (cache chung với trang sự kiện và cửa hàng) rồi tìm sản phẩm.

/** Booking nhận tối đa 1000 món mỗi dòng. */
const MAX_QUANTITY = 1000;
const LOW_STOCK = 20;

class QueueWaitingError extends Error {}

export function MerchProductPage() {
  const { eventId = "", productId = "" } = useParams();
  const detail = useEventDetail(eventId);
  const merch = useMerch(eventId);
  const product = merch.data?.find((item) => item.id === productId);
  const productFound = product !== undefined;
  // Lượt xem merch cho ai-service (độ quan tâm khi gợi ý merch); bắn rồi quên.
  useEffect(() => {
    if (productFound) trackInteraction({ item_type: "MERCH", ref_id: productId, kind: "VIEW" });
  }, [productFound, productId]);

  if (detail.isPending || merch.isPending) {
    return (
      <div role="status" className="mx-auto max-w-[82rem] px-4 py-16 md:px-8 xl:px-16">
        Đang tải sản phẩm…
      </div>
    );
  }
  if (detail.isError || merch.isError) {
    return (
      <div className="mx-auto flex max-w-[82rem] flex-col items-start gap-4 px-4 py-16 md:px-8 xl:px-16">
        <Alert>Lỗi: chưa tải được sản phẩm.</Alert>
        <Button type="button" onClick={() => void Promise.all([detail.refetch(), merch.refetch()])}>
          Thử lại
        </Button>
      </div>
    );
  }
  if (!product) {
    return (
      <div className="mx-auto max-w-[82rem] px-4 py-16 md:px-8 xl:px-16">
        <EmptyState
          action={
            <Button asChild variant="secondary">
              <Link to="/merch">Về cửa hàng merch</Link>
            </Button>
          }
        >
          Sản phẩm này không còn được bán.
        </EmptyState>
      </div>
    );
  }

  const others = (merch.data ?? []).filter((item) => item.id !== product.id);
  return (
    <div className="mx-auto flex max-w-[82rem] flex-col gap-14 px-4 py-8 md:px-8 md:py-12 xl:px-16">
      <Link
        to={`/merch?event=${detail.data.id}`}
        className="inline-flex w-fit items-center gap-1 rounded-full text-[0.9375rem] font-bold text-link no-underline outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/60"
      >
        <ChevronLeft aria-hidden="true" className="size-4" />
        Merch của sự kiện
      </Link>
      <ProductView key={product.id} event={detail.data} product={product} skus={product.skus} />
      {others.length > 0 ? (
        <section aria-labelledby="others-title" className="flex flex-col gap-6">
          <h2
            id="others-title"
            className="m-0 text-3xl font-extrabold tracking-[-0.04em] md:text-[2.75rem]"
          >
            Merch khác của{" "}
            <span className="font-serif font-medium text-emphasis italic">sự kiện</span>
          </h2>
          <ul
            aria-label="Merch khác"
            className="m-0 grid list-none gap-5 p-0 sm:grid-cols-2 lg:grid-cols-4"
          >
            {others.slice(0, 8).map((item) => (
              <li key={item.id}>
                <MerchCard product={item} eventId={detail.data.id} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function ProductView({
  event,
  product,
  skus,
}: {
  event: CatalogDetail;
  product: { id: string; name: string; description: string; thumbnail_url: string | null };
  skus: MerchSku[];
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const account = useAccount();
  const status = useAuthStore((state) => state.status);
  const firstAvailable = skus.find((sku) => sku.available > 0) ?? skus[0];
  const [skuId, setSkuId] = useState(firstAvailable?.id ?? "");
  const [quantity, setQuantity] = useState(1);
  const sku = skus.find((item) => item.id === skuId);
  const max = Math.min(sku?.available ?? 0, MAX_QUANTITY);
  const { available } = productSummary({ ...product, skus });

  const buy = useMutation({
    mutationFn: async () => {
      if (!sku) throw new Error("Chưa chọn phân loại");
      // Đơn merch đi qua booking như đơn vé nên cũng cần lượt mua của sự kiện.
      const queue = (await bookingApi.post("/v1/queue/join", {
        body: { event_id: event.id },
      })) as { status: string; admission_token?: string };
      if (queue.status !== "admitted" && queue.status !== "disabled") throw new QueueWaitingError();
      return createOrder(
        account,
        {
          event_id: event.id,
          seat_ids: [],
          ga_items: [],
          merch_items: [{ sku_id: sku.id, quantity }],
        },
        queue.admission_token,
      );
    },
    onSuccess: (orderId) => navigate(`/orders/${orderId}`),
  });

  const onBuy = () => {
    if (status !== "authenticated") {
      navigate(loginPathFor(`${location.pathname}${location.search}`));
      return;
    }
    buy.mutate();
  };

  const total = sku ? sku.price_vnd * quantity : 0;
  return (
    <article className="grid gap-8 lg:grid-cols-2 lg:gap-14">
      <div className="relative aspect-square overflow-hidden rounded-[1.75rem] bg-accent">
        <Image
          src={product.thumbnail_url}
          alt={product.name}
          className="size-full object-cover"
          fallback={
            <span className="flex size-full items-center justify-center text-accent-foreground">
              <Package aria-hidden="true" className="size-24 opacity-60" />
            </span>
          }
        />
      </div>

      <div className="flex flex-col gap-6">
        <div className="flex flex-col gap-3">
          <h1 className="m-0 text-[2.5rem] leading-[0.95] font-extrabold tracking-[-0.04em] md:text-[2.5rem]">
            {product.name}
          </h1>
          <Link
            to={`/events/${event.id}`}
            className="flex w-fit flex-col gap-1 rounded-[0.875rem] text-[0.9375rem] text-muted-foreground no-underline outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/60"
          >
            <b className="text-lg text-foreground">{event.title}</b>
            <span className="inline-flex items-center gap-1.5">
              <CalendarDays aria-hidden="true" className="size-4" />
              {formatDateTime(event.start_at)}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <MapPin aria-hidden="true" className="size-4" />
              {event.venue.name}
            </span>
          </Link>
        </div>

        {product.description ? (
          <p className="m-0 max-w-[60ch] text-[1.0625rem] leading-relaxed">{product.description}</p>
        ) : null}

        {skus.length > 0 ? (
          <fieldset className="m-0 flex flex-col gap-3 border-0 p-0">
            <legend className="mb-3 text-sm font-bold tracking-[0.08em] text-muted-foreground uppercase">
              Phân loại
            </legend>
            <div className="flex flex-wrap gap-2.5">
              {skus.map((item) => {
                const on = item.id === skuId;
                const out = item.available === 0;
                return (
                  <label
                    key={item.id}
                    className={cn(
                      "flex cursor-pointer flex-col rounded-[1rem] border-2 px-4 py-2.5 transition-colors has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-ring",
                      on
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-foreground/15 hover:border-emphasis",
                      out && "cursor-not-allowed opacity-50",
                    )}
                  >
                    <input
                      type="radio"
                      name="sku"
                      value={item.id}
                      checked={on}
                      disabled={out}
                      onChange={() => {
                        setSkuId(item.id);
                        setQuantity(1);
                      }}
                      className="sr-only"
                    />
                    <b className="text-[0.9375rem]">{variantName(item) || item.sku_code}</b>
                    <span className="text-sm">
                      {formatVnd(item.price_vnd)}
                      {out ? " · Hết hàng" : ""}
                    </span>
                  </label>
                );
              })}
            </div>
            {sku && sku.available > 0 && sku.available <= LOW_STOCK ? (
              <p className="m-0 text-sm font-bold text-emphasis">
                Chỉ còn {sku.available} sản phẩm
              </p>
            ) : null}
          </fieldset>
        ) : null}

        {available === 0 ? (
          <Alert>Sản phẩm đã hết hàng.</Alert>
        ) : (
          <div className="flex flex-col gap-5 rounded-[1.375rem] border border-foreground/10 bg-card p-5 text-card-foreground">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <span className="flex flex-col gap-1">
                <span className="text-sm text-muted-foreground">Số lượng</span>
                <Stepper
                  label={product.name}
                  quantity={quantity}
                  max={max}
                  onChange={(by) => setQuantity((n) => Math.min(Math.max(n + by, 1), max))}
                />
              </span>
              <span className="flex flex-col items-end gap-1">
                <span className="text-sm text-muted-foreground">Tạm tính</span>
                <output aria-label="Tạm tính" className="text-2xl font-extrabold tabular-nums">
                  {formatVnd(total)}
                </output>
              </span>
            </div>
            <Button
              type="button"
              size="lg"
              disabled={!sku || sku.available === 0 || buy.isPending}
              onClick={onBuy}
            >
              {buy.isPending
                ? "Đang tạo đơn…"
                : status === "authenticated"
                  ? "Mua ngay"
                  : "Đăng nhập để mua"}
            </Button>
            {buy.isError ? <Alert>{buyErrorMessage(buy.error)}</Alert> : null}
            <p className="m-0 inline-flex items-start gap-2 text-sm text-muted-foreground">
              <Store aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              Nhận tại quầy merch của sự kiện vào ngày diễn. Giá cuối cùng tính khi tạo đơn; muốn
              mua kèm vé, hãy chọn merch ở bước giỏ hàng của sự kiện.
            </p>
          </div>
        )}
      </div>
    </article>
  );
}

function buyErrorMessage(error: unknown): string {
  if (error instanceof QueueWaitingError) {
    return "Sự kiện đang mở bán vé và có hàng chờ. Vui lòng thử lại sau ít phút.";
  }
  switch (toProblem(error)?.code) {
    case "MERCH_UNAVAILABLE":
      return "Phân loại này không còn đủ hàng. Hãy giảm số lượng hoặc chọn phân loại khác.";
    case "EVENT_NOT_ON_SALE":
      return "Sự kiện đã đóng bán nên chưa mua được merch.";
    case "ADMISSION_REQUIRED":
      return "Chưa lấy được lượt mua cho sự kiện này. Thử lại nhé.";
    default:
      return "Lỗi: chưa tạo được đơn. Thử lại nhé.";
  }
}
