import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { bookingApi, toProblem } from "@/lib/api";
import { useAccount } from "@/lib/auth/account";
import { isAdmitted, useAdmission } from "@/lib/booking/admission";
import { comboPrice, useCombos, useMerch } from "@/lib/booking/merch";
import { createOrder, isOpenOrder, lastOrderId, useOrder } from "@/lib/booking/orders";
import { ticketLines } from "@/lib/booking/ticket-lines";
import { formatClock, formatDateTime, formatVnd } from "@/lib/catalog/format";
import { useEventDetail, useNow } from "@/lib/catalog/queries";
import { saleStateOf, type CatalogDetail } from "@/lib/catalog/sale";
import { usePublicSeats } from "@/lib/seatmap/seat-ids";
import { CheckoutLayout, Receipt, Stepper, TicketList } from "./checkout-layout";
import { MerchPicker } from "./merch-picker";

/** Giỏ hàng: ghế đang giữ ở booking và vé đứng. Giá cuối cùng do booking tính khi tạo đơn. */
export function CartPage() {
  const { id = "" } = useParams();
  const detail = useEventDetail(id);
  if (detail.isPending) return <CheckoutLayout step={2} title="Đang tải" emphasis="giỏ hàng…" />;
  if (detail.isError) {
    return (
      <CheckoutLayout step={2} title="Lỗi tải" emphasis="sự kiện này">
        <p role="alert" className="m-0 text-lg font-bold">
          Lỗi: chưa tải được thông tin sự kiện.
        </p>
        <Button type="button" onClick={() => void detail.refetch()}>
          Thử lại
        </Button>
      </CheckoutLayout>
    );
  }
  return <Cart event={detail.data} />;
}

function Cart({ event }: { event: CatalogDetail }) {
  const account = useAccount();
  const navigate = useNavigate();
  const now = useNow(1000);
  const admission = useAdmission(event.id);
  const holds = useQuery({
    queryKey: ["cart-holds", account, event.id],
    staleTime: 0,
    queryFn: ({ signal }) => bookingApi.get("/v1/holds", { query: { event_id: event.id }, signal }),
    // Hỏi lại ngay sau khi ghế hết hạn sớm nhất.
    refetchInterval: ({ state }) =>
      state.data?.expires_at
        ? Math.max(Date.parse(state.data.expires_at) - Date.now(), 0) + 1500
        : false,
  });

  // Booking vẫn trả ghế đã nằm trong đơn chờ thanh toán: loại ra để không đặt trùng.
  const lastOrder = useOrder(lastOrderId());
  const openOrder =
    lastOrder.data?.event_id === event.id && isOpenOrder(lastOrder.data.status)
      ? lastOrder.data
      : null;
  const ordered = new Set(openOrder?.items.map((item) => item.ref_id));
  const expiresAt = holds.data?.expires_at ? Date.parse(holds.data.expires_at) : null;
  const seatIds = (holds.data?.seat_ids ?? []).filter((id) => !ordered.has(id));

  const publicSeats = usePublicSeats(event.id, event.seat_map?.version, seatIds.length > 0);
  const seats = useMemo(
    () => new Map((publicSeats.data ?? []).map((seat) => [seat.seat_id, seat])),
    [publicSeats.data],
  );
  const prices = new Map(event.ticket_classes.map((tc) => [tc.id, tc.price_vnd]));
  const standing = event.ticket_classes.filter((tc) => tc.kind === "GA");
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const change = (id: string, by: number) =>
    setQuantities((current) => ({ ...current, [id]: (current[id] ?? 0) + by }));
  const gaItems = standing
    .map((tc) => ({ ticket_class_id: tc.id, quantity: quantities[tc.id] ?? 0 }))
    .filter((item) => item.quantity > 0);

  const sale = saleStateOf(event.sale_phases, now);
  const limit = sale.status === "ON_SALE" ? (sale.phase?.per_user_limit ?? 0) : 0;
  const count = seatIds.length + gaItems.reduce((sum, item) => sum + item.quantity, 0);

  // Merch chỉ bán kèm vé: hết vé trong giỏ thì merch cũng ra khỏi đơn.
  const products = useMerch(event.id).data ?? [];
  const skus = count > 0 ? products.flatMap((product) => product.skus) : [];
  const merchItems = skus
    .map((sku) => ({ sku_id: sku.id, quantity: quantities[sku.id] ?? 0 }))
    .filter((item) => item.quantity > 0);
  const classIds = new Set([
    ...seatIds.map((id) => seats.get(id)?.ticket_class_id),
    ...gaItems.map((item) => item.ticket_class_id),
  ]);
  const allCombos = useCombos(event.id).data ?? [];
  const combos = allCombos.filter((combo) => classIds.has(combo.ticket_class_id));

  const items = [
    ...seatIds.map((id) => ({
      item_type: "TICKET_SEAT",
      ref_id: id,
      quantity: 1,
      unit_price_vnd: prices.get(seats.get(id)?.ticket_class_id ?? "") ?? 0,
    })),
    ...gaItems.map((item) => ({
      item_type: "TICKET_GA",
      ref_id: item.ticket_class_id,
      quantity: item.quantity,
      unit_price_vnd: prices.get(item.ticket_class_id) ?? 0,
    })),
    ...skus
      .filter((sku) => (quantities[sku.id] ?? 0) > 0)
      .map((sku) => ({
        item_type: "MERCH",
        ref_id: sku.id,
        quantity: quantities[sku.id] ?? 0,
        unit_price_vnd: comboPrice(sku, combos, quantities),
      })),
  ];
  const lines = ticketLines(items, event, seats, products);

  const order = useMutation({
    mutationFn: () =>
      createOrder(
        account,
        { event_id: event.id, seat_ids: seatIds, ga_items: gaItems, merch_items: merchItems },
        admission.data?.admission_token,
      ),
    onSuccess: (orderId) => navigate(`/orders/${orderId}`),
    onError: (error) => {
      void holds.refetch();
      if (toProblem(error)?.code === "ADMISSION_REQUIRED") void admission.refetch();
    },
  });

  const admitted = isAdmitted(admission.data);
  const loading =
    holds.isPending || lastOrder.isLoading || (seatIds.length > 0 && publicSeats.isPending);
  const failed = [holds, publicSeats].filter((query) => query.isError);

  return (
    <CheckoutLayout
      step={2}
      title="Gần xong"
      emphasis="rồi đó"
      aside={
        <>
          <Receipt total={lines.reduce((sum, line) => sum + line.price, 0)}>
            <p className="m-0 text-[17px]">
              {count} / {limit} vé · giới hạn của đợt mở bán
            </p>
            {seatIds.length > 0 && expiresAt !== null ? (
              <p role="timer" className="m-0 text-lg font-bold tabular-nums">
                Giữ ghế trong {formatClock(expiresAt - now)}
              </p>
            ) : null}
          </Receipt>
          {order.isError ? (
            <p role="alert" className="m-0 font-bold">
              {orderErrorMessage(order.error)}
            </p>
          ) : null}
          {admission.data?.status === "waiting" ? (
            <Button asChild size="lg" className="h-16 text-[19px]">
              <Link to={`/events/${event.id}/queue`}>Chưa tới lượt · Mở phòng chờ</Link>
            </Button>
          ) : (
            <Button
              type="button"
              size="lg"
              className="h-16 text-[19px]"
              disabled={!admitted || loading || failed.length > 0 || count === 0 || order.isPending}
              onClick={() => order.mutate()}
            >
              {order.isPending ? "Đang tạo đơn…" : "Đặt vé"}
            </Button>
          )}
          {admission.isError && !admitted ? (
            <p role="alert" className="m-0 font-bold">
              {toProblem(admission.error)?.code === "EVENT_NOT_ON_SALE"
                ? "Sự kiện hiện không có đợt bán nào đang mở."
                : "Lỗi: chưa kiểm tra được lượt mua vé. Tải lại trang để thử lại."}
            </p>
          ) : null}
        </>
      }
    >
      {openOrder ? (
        <p role="status" className="m-0 flex flex-wrap items-center gap-4 text-lg font-bold">
          Bạn có một đơn đang chờ thanh toán.
          <Button asChild size="sm" variant="secondary">
            <Link to={`/orders/${openOrder.order_id}`}>Xem đơn</Link>
          </Button>
        </p>
      ) : null}

      <section className="flex w-full flex-col items-start gap-4">
        <h2 className="m-0 text-3xl font-extrabold tracking-[-0.04em] md:text-[44px]">Trong giỏ</h2>
        <p className="m-0 text-[17px]">
          {event.title} · {formatDateTime(event.start_at)}
        </p>
        {failed.length > 0 ? (
          <>
            <p role="alert" className="m-0 font-bold">
              Lỗi: chưa tải được ghế bạn đang giữ.
            </p>
            <Button type="button" onClick={() => failed.forEach((query) => void query.refetch())}>
              Thử lại
            </Button>
          </>
        ) : loading ? (
          <p role="status" className="m-0">
            Đang tải giỏ hàng…
          </p>
        ) : count === 0 ? (
          <p className="m-0 text-lg">Giỏ hàng đang trống.</p>
        ) : (
          <TicketList label="Các món trong giỏ" lines={lines} />
        )}
        {event.seat_map ? (
          <Button asChild variant="outline">
            <Link to={`/events/${event.id}/seats`}>
              {seatIds.length > 0 ? "Đổi ghế" : "Chọn ghế"}
            </Link>
          </Button>
        ) : null}
      </section>

      {standing.length > 0 ? (
        <section className="flex w-full flex-col gap-4">
          <h2 className="m-0 text-3xl font-extrabold tracking-[-0.04em] md:text-[44px]">
            Vé <span className="font-serif font-medium text-emphasis italic">đứng</span>
          </h2>
          <ul className="m-0 flex list-none flex-col gap-3 p-0">
            {standing.map((tc) => {
              const quantity = quantities[tc.id] ?? 0;
              return (
                <li
                  key={tc.id}
                  className="flex flex-wrap items-center justify-between gap-3 bg-card px-5 py-4 text-card-foreground"
                >
                  <span>
                    <b className="text-xl">{tc.name}</b>
                    <br />
                    {formatVnd(tc.price_vnd)}
                  </span>
                  <Stepper
                    label={`vé ${tc.name}`}
                    quantity={quantity}
                    max={quantity + Math.max(limit - count, 0)}
                    onChange={(by) => change(tc.id, by)}
                  />
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {count > 0 ? (
        <MerchPicker eventId={event.id} combos={combos} quantities={quantities} onChange={change} />
      ) : null}
    </CheckoutLayout>
  );
}

function orderErrorMessage(error: unknown): string {
  switch (toProblem(error)?.code) {
    case "HOLD_NOT_FOUND":
    case "SEAT_UNAVAILABLE":
      return "Ghế không còn được giữ cho bạn. Hãy chọn lại ghế.";
    case "TICKET_UNAVAILABLE":
      return "Không còn đủ vé đứng. Hãy giảm số vé hoặc chọn hạng khác.";
    case "MERCH_UNAVAILABLE":
      return "Merch đang tạm ngưng bán. Bỏ merch khỏi giỏ để đặt vé trước.";
    case "EVENT_NOT_ON_SALE":
      return "Đợt bán vé đã đóng.";
    case "ADMISSION_REQUIRED":
      return "Lượt mua vé của bạn đã hết, đang xin lượt mới.";
    default:
      return "Lỗi: chưa tạo được đơn. Thử lại nhé.";
  }
}
