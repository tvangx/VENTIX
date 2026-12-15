import { useMemo } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Check, Clock, ShieldCheck, Ticket } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { toProblem } from "@/lib/api";
import { startResalePayment } from "@/lib/booking/orders";
import { formatClock, formatDateTime, formatVnd } from "@/lib/catalog/format";
import { useEventDetail, useNow } from "@/lib/catalog/queries";
import { apiClient } from "@/lib/http/client";
import { useResaleOrder, type ResaleOrder } from "@/lib/resale";
import { cn } from "@/lib/utils";

// Đơn mua lại vé (S-405): chờ thanh toán → tiền giữ trung gian (escrow) → vé sang tên người mua.
// Trang tự hỏi lại trạng thái khi đơn còn đang chạy; VNPay trả khách về đây qua /payments/return.

const STEPS: { status: ResaleOrder["status"][]; label: string; icon: typeof Clock }[] = [
  { status: ["AWAITING_PAYMENT"], label: "Thanh toán", icon: Clock },
  { status: ["PAID"], label: "Tiền được giữ trung gian", icon: ShieldCheck },
  { status: ["COMPLETED"], label: "Vé đã sang tên bạn", icon: Ticket },
];

const CLOSED: Partial<Record<ResaleOrder["status"], { title: string; message: string }>> = {
  EXPIRED: {
    title: "Đơn đã hết hạn",
    message: "Bạn chưa thanh toán kịp nên vé đã được trả lại sàn. Có thể mua lại nếu vé còn.",
  },
  REFUND_REQUIRED: {
    title: "Đang hoàn tiền",
    message:
      "Thanh toán tới sau khi đơn đã đóng hoặc vé không còn, nên tiền sẽ được hoàn lại cho bạn.",
  },
};

interface GatewayReturn {
  signature_valid: boolean;
  provider_succeeded: boolean;
}

export function ResaleOrderPage() {
  const { orderId = "" } = useParams();
  const { search } = useLocation();
  const order = useResaleOrder(orderId);
  const hasVnpayReturn = useMemo(() => {
    for (const key of new URLSearchParams(search).keys()) {
      if (key.startsWith("vnp_")) return true;
    }
    return false;
  }, [search]);
  // Chỉ báo sớm kết quả cổng và kích hoạt VNPAY_CONFIRM_ON_RETURN ở local/dev;
  // trạng thái đơn vẫn do resale-service cập nhật theo sự kiện từ payment.
  const gateway = useQuery({
    queryKey: ["vnpay-return", search],
    enabled: hasVnpayReturn,
    staleTime: Infinity,
    queryFn: async ({ signal }) =>
      (
        await apiClient.get<GatewayReturn>(`/payment/v1/payments/vnpay/return${search}`, {
          signal,
        })
      ).data,
  });
  return (
    <div className="mx-auto flex max-w-page flex-col gap-6 px-4 py-10 md:px-8 md:py-14 xl:px-16">
      <Link
        to="/resale"
        className="w-fit rounded-full text-[0.9375rem] font-bold text-link no-underline outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/60"
      >
        ← Sàn bán lại
      </Link>
      <h1 className="m-0 text-[2.25rem] leading-[0.9] font-extrabold tracking-[-0.05em] md:text-[4.5rem]">
        Mua lại <span className="font-serif font-medium text-emphasis italic">vé</span>
      </h1>
      {order.isPending ? (
        <p role="status" className="m-0">
          Đang tải đơn…
        </p>
      ) : order.isError && !order.data ? (
        <Alert>
          {toProblem(order.error)?.status === 404
            ? "Không tìm thấy đơn mua lại này."
            : "Lỗi: chưa tải được đơn."}
        </Alert>
      ) : order.data ? (
        <OrderView order={order.data} returned={hasVnpayReturn} gatewayResult={gateway.data} />
      ) : null}
    </div>
  );
}

function OrderView({
  order,
  returned,
  gatewayResult,
}: {
  order: ResaleOrder;
  returned: boolean;
  gatewayResult: GatewayReturn | undefined;
}) {
  const event = useEventDetail(order.event_id).data;
  const now = useNow(1000);
  const left = Date.parse(order.expires_at) - now;
  const payment = useMutation({
    mutationFn: () => startResalePayment(order.id),
    retry: (failures, error) => toProblem(error)?.code === "ORDER_NOT_READY" && failures < 5,
    retryDelay: 1000,
    onSuccess: (url) => {
      if (url) window.location.assign(url);
    },
  });
  const declined = gatewayResult?.provider_succeeded === false;
  const processing = payment.isSuccess || (returned && !declined);
  const closed = CLOSED[order.status];
  const reached = STEPS.findIndex((step) => step.status.includes(order.status));

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
      <Panel
        title={event?.title ?? "Vé sự kiện"}
        description={event ? formatDateTime(event.start_at) : undefined}
      >
        <ol aria-label="Tiến trình đơn" className="m-0 flex list-none flex-col gap-3 p-0">
          {STEPS.map((step, i) => {
            const done = !closed && reached > i;
            const current = !closed && reached === i;
            const Icon = done ? Check : step.icon;
            return (
              <li
                key={step.label}
                aria-current={current ? "step" : undefined}
                className={cn(
                  "flex items-center gap-3 rounded-[0.875rem] px-4 py-3",
                  current ? "bg-accent font-bold" : done ? "" : "opacity-55",
                )}
              >
                <span
                  className={cn(
                    "flex size-8 shrink-0 items-center justify-center rounded-full",
                    done || current ? "bg-primary text-primary-foreground" : "bg-muted",
                  )}
                >
                  <Icon aria-hidden="true" className="size-4" />
                </span>
                {step.label}
                {done ? <span className="sr-only">(xong)</span> : null}
              </li>
            );
          })}
        </ol>

        {closed ? (
          <Alert tone="warning" title={closed.title}>
            {closed.message}
          </Alert>
        ) : order.status === "AWAITING_PAYMENT" ? (
          left > 0 ? (
            <div className="flex flex-col gap-3">
              <p className="m-0">
                Vé được giữ cho bạn thêm{" "}
                <b className="tabular-nums" aria-live="off">
                  {formatClock(left)}
                </b>
                . Hết giờ mà chưa thanh toán thì vé trở lại sàn.
              </p>
              {declined ? (
                <Alert>Chưa thanh toán được. Vé vẫn được giữ, bạn có thể thanh toán lại.</Alert>
              ) : processing ? (
                <p role="status" className="m-0 font-semibold">
                  Đang chờ xác nhận thanh toán… Trang này tự cập nhật khi có kết quả.
                </p>
              ) : null}
              <Button
                type="button"
                size="lg"
                variant={processing ? "outline" : "default"}
                className="self-start"
                disabled={payment.isPending}
                onClick={() => payment.mutate()}
              >
                {payment.isPending
                  ? "Đang mở cổng thanh toán…"
                  : processing || declined
                    ? "Thanh toán lại"
                    : `Thanh toán ${formatVnd(Number(order.amount_vnd))}`}
              </Button>
              {payment.isError ? <Alert>{resalePaymentErrorMessage(payment.error)}</Alert> : null}
            </div>
          ) : (
            <p role="status" className="m-0">
              Hết thời gian giữ vé, đang cập nhật đơn…
            </p>
          )
        ) : order.status === "PAID" ? (
          <p role="status" className="m-0">
            Đã nhận tiền. Tiền được nền tảng giữ trung gian và vé đang được chuyển sang tên bạn…
          </p>
        ) : (
          <div className="flex flex-col items-start gap-3">
            <Alert tone="success" title="Mua lại vé thành công">
              Vé đã nằm trong tài khoản của bạn với mã QR mới; vé cũ của người bán không còn hiệu
              lực.
            </Alert>
            <Button asChild>
              <Link to="/tickets">Xem vé của tôi</Link>
            </Button>
          </div>
        )}
      </Panel>

      <Panel title="Chi tiết đơn">
        <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-[0.9375rem]">
          <dt className="text-muted-foreground">Giá mua</dt>
          <dd className="m-0 text-right font-bold tabular-nums">
            {formatVnd(Number(order.amount_vnd))}
          </dd>
          <dt className="text-muted-foreground">Mã đơn</dt>
          <dd className="m-0 truncate text-right font-mono text-sm">{order.id.slice(0, 8)}</dd>
          <dt className="text-muted-foreground">Giữ vé tới</dt>
          <dd className="m-0 text-right">{formatDateTime(order.expires_at)}</dd>
        </dl>
        <p className="m-0 inline-flex items-start gap-2 text-sm text-muted-foreground">
          <ShieldCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          Tiền của bạn được nền tảng giữ và chỉ chuyển cho người bán theo chính sách giải ngân. Vé
          không sang tên được thì bạn được hoàn tiền.
        </p>
      </Panel>
    </div>
  );
}

function resalePaymentErrorMessage(error: unknown): string {
  switch (toProblem(error)?.code) {
    case "PAYMENT_ALREADY_ACTIVE":
      return "Đơn đang có một lượt thanh toán mở ở nơi khác. Hoàn tất lượt đó hoặc đợi nó hết hạn.";
    case "PAYABLE_EXPIRED":
      return "Đơn đã hết hạn hoặc đã thanh toán.";
    case "PROVIDER_UNAVAILABLE":
      return "Cổng thanh toán đang tạm ngưng. Thử lại sau ít phút.";
    default:
      return "Lỗi: chưa mở được cổng thanh toán. Thử lại nhé.";
  }
}
