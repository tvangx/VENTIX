import { Alert } from "@/components/ui/alert";
import { useMemo } from "react";
import { Link, Navigate, useLocation, useParams } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { PickupPass } from "@/components/merch/pickup-pass";
import { Button } from "@/components/ui/button";
import { toProblem } from "@/lib/api";
import { useMerch } from "@/lib/booking/merch";
import {
  isOpenOrder,
  lastOrderId,
  lastPaymentKind,
  lastResaleOrderId,
  startPayment,
  useOrder,
} from "@/lib/booking/orders";
import { ticketLines } from "@/lib/booking/ticket-lines";
import { formatClock, formatDateTime } from "@/lib/catalog/format";
import { useEventDetail, useNow } from "@/lib/catalog/queries";
import { apiClient } from "@/lib/http/client";
import { useOrderPickup } from "@/lib/merch/pickups";
import { usePublicSeats } from "@/lib/seatmap/seat-ids";
import { CheckoutLayout, Receipt, TicketList } from "./checkout-layout";

type Heading = [title: string, emphasis: string, message: string];

const CLOSED: Record<string, Heading> = {
  CONFIRMED: ["Mua vé", "thành công!", "Vé của bạn đã sẵn sàng hoặc đang được phát hành."],
  EXPIRED: ["Đơn đã", "hết hạn", "Ghế đã được nhả. Bạn có thể chọn vé và đặt lại."],
  CANCELLED: ["Đơn đã", "bị hủy", "Nếu đã thanh toán, bạn sẽ được hoàn tiền."],
  FAILED: ["Đơn", "không thành công", "Bạn có thể chọn vé và đặt lại."],
  REFUND_REQUIRED: ["Đang", "hoàn tiền", "Thanh toán tới khi đơn đã đóng nên sẽ được hoàn lại."],
  REFUNDED: ["Đã", "hoàn tiền", "Tiền đã được hoàn cho đơn này."],
};

/**
 * Đơn hàng: thanh toán và theo dõi kết quả. Cũng là trang VNPay trả khách về; nếu lượt thanh toán
 * vừa rồi là đơn mua lại vé thì chuyển sang trang đơn mua lại.
 */
export function OrderPage() {
  const params = useParams();
  const { search } = useLocation();
  const resaleId =
    params.orderId === undefined && lastPaymentKind() === "resale" ? lastResaleOrderId() : null;
  if (resaleId) return <Navigate to={`/resale/orders/${resaleId}${search}`} replace />;
  return <BookingOrder />;
}

function BookingOrder() {
  const params = useParams();
  const { search } = useLocation();
  const returned = params.orderId === undefined;
  const id = params.orderId ?? lastOrderId();
  const order = useOrder(id);
  const now = useNow(1000);
  const event = useEventDetail(order.data?.event_id ?? "");
  const hasSeats = order.data?.items.some((item) => item.item_type === "TICKET_SEAT") ?? false;
  const hasMerch = order.data?.items.some((item) => item.item_type === "MERCH") ?? false;
  const products = useMerch(order.data?.event_id ?? "", hasMerch).data;
  const pickup = useOrderPickup(id ?? "", hasMerch && order.data?.status === "CONFIRMED");
  const publicSeats = usePublicSeats(
    order.data?.event_id ?? "",
    event.data?.seat_map?.version,
    hasSeats,
  );
  const seats = useMemo(
    () => new Map((publicSeats.data ?? []).map((seat) => [seat.seat_id, seat])),
    [publicSeats.data],
  );

  // Chỉ để báo khách biết sớm; đơn chỉ thành công khi booking nhận xác nhận từ VNPay.
  const gateway = useQuery({
    queryKey: ["vnpay-return", search],
    enabled: returned && search !== "",
    staleTime: Infinity,
    queryFn: async ({ signal }) =>
      (
        await apiClient.get<{ signature_valid: boolean; provider_succeeded: boolean }>(
          `/payment/v1/payments/vnpay/return${search}`,
          { signal },
        )
      ).data,
  });
  const payment = useMutation({
    mutationFn: (orderId: string) => startPayment(orderId),
    // Đơn vừa tạo cần một lúc mới tới payment-service.
    retry: (failures, error) => toProblem(error)?.code === "ORDER_NOT_READY" && failures < 5,
    retryDelay: 1000,
    onSuccess: (url) => {
      if (url) window.location.assign(url);
    },
  });

  if (!id || (order.isError && !order.data)) {
    const missing = !id || toProblem(order.error)?.status === 404;
    return (
      <CheckoutLayout step={3} title={missing ? "Không tìm thấy" : "Lỗi tải"} emphasis="đơn hàng">
        <Alert>
          {missing
            ? "Không tìm thấy đơn trong trình duyệt này. Nếu đã thanh toán, vé sẽ nằm trong “Vé của tôi”."
            : "Lỗi: chưa tải được đơn hàng."}
        </Alert>
        {missing ? (
          <Button asChild>
            <Link to="/tickets">Vé của tôi</Link>
          </Button>
        ) : (
          <Button type="button" onClick={() => void order.refetch()}>
            Thử lại
          </Button>
        )}
      </CheckoutLayout>
    );
  }
  if (!order.data) return <CheckoutLayout step={3} title="Đang tải" emphasis="đơn hàng…" />;

  const { status, expires_at, items, event_id, total_amount_vnd } = order.data;
  const declined = gateway.data?.provider_succeeded === false;
  const processing = payment.isSuccess || (returned && !declined);
  const payable = status === "AWAITING_PAYMENT";

  let heading: Heading = CLOSED[status] ?? ["Đơn hàng", "của bạn", ""];
  if (status === "PENDING") {
    heading = ["Đang giữ", "merch", "Bạn thanh toán được sau vài giây."];
  } else if (status === "CANCELLED" && hasMerch) {
    heading = [
      "Đơn đã",
      "bị hủy",
      "Merch có thể đã hết hàng. Nếu đã thanh toán, bạn sẽ được hoàn tiền.",
    ];
  } else if (isOpenOrder(status)) {
    if (processing)
      heading = ["Đang chờ", "xác nhận", "Trang này tự cập nhật khi có kết quả thanh toán."];
    else if (declined)
      heading = ["Chưa", "thanh toán được", "Đơn vẫn được giữ, bạn có thể thanh toán lại."];
    else heading = ["Chỉ còn", "thanh toán", "Thanh toán trước khi đơn hết hạn để giữ vé."];
  }
  const [title, emphasis, message] = heading;

  return (
    <CheckoutLayout
      step={3}
      title={title}
      emphasis={emphasis}
      aside={
        <>
          <Receipt total={total_amount_vnd}>
            {payable ? (
              <p role="timer" className="m-0 text-lg font-bold tabular-nums">
                Giữ đơn trong {formatClock(Date.parse(expires_at) - now)}
              </p>
            ) : null}
          </Receipt>
          {payable ? (
            <Button
              type="button"
              size="lg"
              variant={processing ? "outline" : "default"}
              className="h-16 text-[1.1875rem]"
              disabled={payment.isPending}
              onClick={() => payment.mutate(id)}
            >
              {payment.isPending
                ? "Đang mở cổng thanh toán…"
                : processing || declined
                  ? "Thanh toán lại"
                  : "Thanh toán"}
            </Button>
          ) : null}
          {payment.isError ? <Alert>{paymentErrorMessage(payment.error)}</Alert> : null}
          {status === "CONFIRMED" ? (
            <Button asChild size="lg" className="h-16 text-[1.1875rem]">
              <Link to="/tickets">Xem vé của tôi</Link>
            </Button>
          ) : null}
          {!payable && status !== "CONFIRMED" ? (
            <Button asChild size="lg" variant="secondary">
              <Link to={`/events/${event_id}`}>Về trang sự kiện</Link>
            </Button>
          ) : null}
        </>
      }
    >
      <p role="status" className="m-0 text-lg md:text-xl">
        {message}
      </p>
      {event.data ? (
        <p className="m-0 text-[1.0625rem] font-semibold">
          {event.data.title} · {formatDateTime(event.data.start_at)}
        </p>
      ) : null}
      <TicketList
        label="Các món trong đơn"
        lines={ticketLines(items, event.data, seats, products)}
      />
      {hasMerch && status === "CONFIRMED" ? (
        pickup.data ? (
          <PickupPass pickup={pickup.data} eventTitle={event.data?.title} />
        ) : (
          <p role="status" className="m-0 font-semibold">
            Đang tạo mã nhận merch… Mã cũng có trong “Vé của tôi”.
          </p>
        )
      ) : null}
      <p className="m-0 text-sm">Mã đơn: {id}</p>
    </CheckoutLayout>
  );
}

function paymentErrorMessage(error: unknown): string {
  switch (toProblem(error)?.code) {
    case "PAYMENT_ALREADY_ACTIVE":
      return "Đơn đang có một lượt thanh toán mở ở nơi khác. Hoàn tất lượt đó hoặc đợi nó hết hạn.";
    case "PAYABLE_EXPIRED":
      return "Đơn đã hết hạn thanh toán.";
    case "PROVIDER_UNAVAILABLE":
      return "Cổng thanh toán đang tạm ngưng. Thử lại sau ít phút.";
    default:
      return "Lỗi: chưa mở được cổng thanh toán. Thử lại nhé.";
  }
}
