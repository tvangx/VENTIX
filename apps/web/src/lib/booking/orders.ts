import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { bookingApi, paymentApi, toProblem, type BookingSchemas } from "@/lib/api";
import { useAccount } from "@/lib/auth/account";
import { admissionHeaders } from "./admission";

type Checkout = Pick<
  BookingSchemas["schemas"]["CheckoutDto"],
  "event_id" | "seat_ids" | "ga_items" | "merch_items"
>;

// OpenAPI của booking chỉ khai báo `items` là object[].
const ItemsSchema = z.array(
  z.object({
    item_type: z.string(),
    ref_id: z.string(),
    quantity: z.number(),
    unit_price_vnd: z.number(),
  }),
);
export type OrderItem = z.infer<typeof ItemsSchema>[number];

const LAST_ORDER_KEY = "ventix:last-order";

/** Đơn còn chờ thanh toán; trạng thái khác (ADR-0009) không đổi theo thao tác của khách nữa. */
export function isOpenOrder(status: string): boolean {
  return status === "PENDING" || status === "AWAITING_PAYMENT";
}

/** Đơn tạo gần nhất trong tab này: VNPay chỉ trả về mã thanh toán, không trả mã đơn. */
export function lastOrderId(): string | null {
  return sessionStorage.getItem(LAST_ORDER_KEY);
}

export function useOrder(id: string | null) {
  const account = useAccount();
  return useQuery({
    queryKey: ["order", account, id],
    enabled: id !== null,
    queryFn: async ({ signal }) => {
      const order = await bookingApi.get("/v1/orders/{orderId}", {
        path: { orderId: id ?? "" },
        signal,
      });
      return { ...order, items: ItemsSchema.parse(order.items) };
    },
    staleTime: 0,
    refetchInterval: ({ state }) => (state.data && isOpenOrder(state.data.status) ? 2000 : false),
  });
}

/** Khóa idempotency giữ nguyên tới khi có kết quả, để bấm lại sau lỗi mạng không tạo đơn trùng. */
function stableKey(scope: string): string {
  const key = sessionStorage.getItem(scope) ?? crypto.randomUUID();
  sessionStorage.setItem(scope, key);
  return key;
}

export async function createOrder(
  account: string,
  cart: Checkout,
  admissionToken: string | undefined,
): Promise<string> {
  const body = { ...cart, seat_ids: [...cart.seat_ids].sort() };
  const scope = `ventix:checkout:${account}:${JSON.stringify(body)}`;
  const order = await bookingApi.post("/v1/checkout", {
    body,
    headers: { ...admissionHeaders(admissionToken), "Idempotency-Key": stableKey(scope) },
  });
  sessionStorage.removeItem(scope);
  sessionStorage.setItem(LAST_ORDER_KEY, order.order_id);
  return order.order_id;
}

/** Dev dùng MockAdapter của payment-service vì VNPay cần cấu hình sandbox. */
export function paymentProvider(): "VNPAY" | "MOCK" {
  return import.meta.env.VITE_PAYMENT_PROVIDER ?? (import.meta.env.DEV ? "MOCK" : "VNPAY");
}

const LAST_PAYMENT_KIND_KEY = "ventix:last-payment-kind";
const LAST_RESALE_ORDER_KEY = "ventix:last-resale-order";

/** Loại đơn vừa mở cổng thanh toán: VNPay trả về chung một trang nên cần biết đưa khách về đâu. */
export function lastPaymentKind(): "order" | "resale" {
  return sessionStorage.getItem(LAST_PAYMENT_KIND_KEY) === "resale" ? "resale" : "order";
}

/** Đơn mua lại vé vừa thanh toán trong tab này. */
export function lastResaleOrderId(): string | null {
  return sessionStorage.getItem(LAST_RESALE_ORDER_KEY);
}

type PaymentTarget = { order_id: string } | { resale_order_id: string };

/**
 * Mở cổng thanh toán, trả về địa chỉ cần chuyển tới (null với MockAdapter cũ: kết quả tự về sau vài giây;
 * với cổng giả tương tác của ADR-0035 là trang thanh toán giả để người trình bày chọn kết quả).
 * Lượt trước còn dang dở thì mở lại đúng lượt đó; lượt trước thất bại thì tạo lượt mới.
 */
async function openPayment(target: PaymentTarget, id: string): Promise<string | null> {
  const provider = paymentProvider();
  const scope = `ventix:payment:${provider}:${id}`;
  const openedScope = `${scope}:opened`;
  const post = async (key: string) =>
    (
      await paymentApi.post("/v1/payments", {
        body: { ...target, provider },
        headers: { "Idempotency-Key": key },
      })
    ).redirect_url;
  const key = stableKey(scope);
  let url: string;
  try {
    url = await post(key);
    sessionStorage.setItem(openedScope, key);
    sessionStorage.removeItem(scope);
  } catch (error) {
    const opened = sessionStorage.getItem(openedScope);
    if (toProblem(error)?.code !== "PAYMENT_ALREADY_ACTIVE" || !opened) throw error;
    url = await post(opened);
  }
  return provider === "MOCK" ? mockGatewayUrl(url) : gatewayUrl(url);
}

/** Thanh toán đơn mua vé/merch. */
export function startPayment(orderId: string): Promise<string | null> {
  sessionStorage.setItem(LAST_PAYMENT_KIND_KEY, "order");
  return openPayment({ order_id: orderId }, orderId);
}

/** Thanh toán đơn mua lại vé trên sàn (tiền giữ trung gian tới khi vé sang tên). */
export function startResalePayment(resaleOrderId: string): Promise<string | null> {
  sessionStorage.setItem(LAST_PAYMENT_KIND_KEY, "resale");
  sessionStorage.setItem(LAST_RESALE_ORDER_KEY, resaleOrderId);
  return openPayment({ resale_order_id: resaleOrderId }, resaleOrderId);
}

const MOCK_GATEWAY_PATH = "/v1/mock-gateway/paymentv2/vpcpay.html";

/** Trang thanh toán của cổng giả (ADR-0035); địa chỉ khác (MockAdapter cũ dùng mock.invalid) thì không chuyển trang. */
export function mockGatewayUrl(value: string): string | null {
  const url = new URL(value);
  const ok =
    (url.protocol === "http:" || url.protocol === "https:") &&
    url.pathname.endsWith(MOCK_GATEWAY_PATH) &&
    !url.username &&
    !url.password;
  return ok ? url.href : null;
}

const GATEWAYS = ["https://sandbox.vnpaytest.vn", "https://sandbox.vnpayment.vn"];

/** Chỉ chuyển tới cổng VNPay sandbox. */
function gatewayUrl(value: string): string {
  const url = new URL(value);
  if (
    !GATEWAYS.includes(url.origin) ||
    url.pathname !== "/paymentv2/vpcpay.html" ||
    url.username ||
    url.password
  ) {
    throw new Error("Unexpected payment gateway");
  }
  return url.href;
}
