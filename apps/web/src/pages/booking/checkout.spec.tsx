// @vitest-environment jsdom
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startPayment } from "@/lib/booking/orders";
import { API_BASE_URL } from "@/lib/http/client";
import { useAuthStore } from "@/lib/http/auth-store";
import {
  activeHolds,
  DEMO_USERS,
  issueAccessToken,
  seatsOf,
  state,
  type MockOrder,
} from "@/mocks/db";
import { openPickup } from "@/mocks/handlers/merch";
import { problem } from "@/mocks/handlers/typed";
import { mockServer } from "@/mocks/node";
import { seedMerch } from "@/mocks/seed";
import { renderApp, setupAppHarness } from "@/test/app-harness";

setupAppHarness();

const NOW = new Date("2026-11-18T05:00:00Z");
const GIO_MUA = "30000000-0000-4000-8000-000000000002"; // vé đứng
const KICH = "30000000-0000-4000-8000-000000000004"; // ghế ngồi, không hàng chờ
const PAYMENTS_URL = `${API_BASE_URL}/payment/v1/payments`;
const GATEWAY = "https://sandbox.vnpayment.vn/paymentv2/vpcpay.html?x=1";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  useAuthStore.getState().setAccessToken(issueAccessToken(DEMO_USERS.user.id));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const heading = (name: RegExp) => screen.findByRole("heading", { level: 1, name });
const button = (name: string | RegExp) => screen.findByRole("button", { name });

function receiptTotal(): number {
  const receipt = screen.getByRole("region", { name: "Hóa đơn" });
  return Number((receipt.querySelector("b")?.textContent ?? "").replace(/\D/g, ""));
}

function holdSeats(count: number): string[] {
  const ids = seatsOf(KICH)
    .slice(0, count)
    .map((seat) => seat.id);
  for (const id of ids) {
    activeHolds(KICH).set(id, {
      userId: DEMO_USERS.user.id,
      expiresAt: NOW.getTime() + 600_000,
    });
  }
  return ids;
}

/** Tạo đơn từ ghế đang giữ, dừng ở trang đơn hàng. */
async function placeOrder() {
  const seats = holdSeats(2);
  const view = renderApp(`/events/${KICH}/buy`);
  const submit = await button("Đặt vé");
  await waitFor(() => expect((submit as HTMLButtonElement).disabled).toBe(false));
  await userEvent.setup().click(submit);
  await heading(/Chỉ còn thanh toán/);
  return { ...view, seats };
}

describe("giỏ hàng và thanh toán", () => {
  it("mua ghế đang giữ qua MockAdapter tới khi thành công", async () => {
    const { seats } = await placeOrder();
    const order = [...state.orders.values()][0];
    expect([...(order?.seat_ids ?? [])].sort()).toEqual([...seats].sort());
    const lines = within(screen.getByRole("list", { name: "Các món trong đơn" }));
    expect(lines.getAllByRole("listitem")).toHaveLength(1);

    await userEvent.setup().click(await button("Thanh toán"));
    await waitFor(() => heading(/Mua vé thành công/), { timeout: 4000 });
    expect(screen.getByRole("link", { name: "Xem vé của tôi" })).toBeTruthy();
  });

  it("quay lại giỏ hàng: ghế đã nằm trong đơn không được đặt lần nữa", async () => {
    const { router } = await placeOrder();
    await router.navigate(`/events/${KICH}/buy`);
    expect(await screen.findByText("Giỏ hàng đang trống.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Xem đơn" })).toBeTruthy();
    expect(((await button("Đặt vé")) as HTMLButtonElement).disabled).toBe(true);
  });

  it("vé đứng: chọn số lượng rồi đặt, không vượt giới hạn mỗi người", async () => {
    const user = userEvent.setup();
    renderApp(`/events/${GIO_MUA}/buy`);
    const [add] = await screen.findAllByRole("button", { name: /^Thêm vé/ });
    await waitFor(() => expect((add as HTMLButtonElement).disabled).toBe(false));
    let picked = 0;
    while (!(add as HTMLButtonElement).disabled && picked < 20) {
      await user.click(add as HTMLElement);
      picked += 1;
    }
    expect(screen.getByText(new RegExp(`^${picked} / ${picked} vé`))).toBeTruthy();
    const submit = await button("Đặt vé");
    await waitFor(() => expect((submit as HTMLButtonElement).disabled).toBe(false));
    await user.click(submit);
    await heading(/Chỉ còn thanh toán/);
    expect([...state.orders.values()][0]?.ga_items[0]?.quantity).toBe(picked);
  });

  it("mua thêm merch cùng vé", async () => {
    const user = userEvent.setup();
    renderApp(`/events/${GIO_MUA}/buy`);
    const [ticket] = await screen.findAllByRole("button", { name: /^Thêm vé/ });
    await waitFor(() => expect((ticket as HTMLButtonElement).disabled).toBe(false));
    expect(screen.queryByRole("heading", { name: "Thêm kỷ niệm" })).toBeNull();
    await user.click(ticket as HTMLElement);

    await user.click(await button("Đen"));
    await user.click(await button("Thêm Mũ bucket Gió Mùa · Đen"));
    await user.click(await button("Thêm Mũ bucket Gió Mùa · Đen"));
    await user.click(await button("Đặt vé"));
    await heading(/Chỉ còn thanh toán/);
    const order = [...state.orders.values()][0];
    expect(order?.merch_items).toEqual([{ sku_id: expect.any(String), quantity: 2 }]);
    expect(await screen.findByText(/Mũ bucket Gió Mùa · Đen/)).toBeTruthy();

    // Trả tiền xong thì trang đơn hàng có mã để nhận đúng các món đó ở quầy.
    expect(state.pickups).toHaveLength(0);
    openPickup({ ...(order as MockOrder) });
    Object.assign(order as MockOrder, { status: "CONFIRMED" });
    const pass = await screen.findByRole("article", { name: /^Merch/ }, { timeout: 8000 });
    expect(within(pass).getByRole("img", { name: "Mã QR nhận merch" })).toBeTruthy();
    expect(within(pass).getByText("2×")).toBeTruthy();
  });

  it("combo chỉ hiện với đúng hạng vé, giảm giá merch chứ không giảm vé", async () => {
    const user = userEvent.setup();
    renderApp(`/events/${GIO_MUA}/buy`);
    const tickets = await screen.findAllByRole("button", { name: /^Thêm vé/ });
    const vip = await button("Thêm vé Vé 2 ngày VIP");
    await waitFor(() => expect((vip as HTMLButtonElement).disabled).toBe(false));
    await user.click(tickets.find((ticket) => ticket !== vip) as HTMLElement);
    await button("Thêm Túi tote Gió Mùa");
    expect(screen.queryByRole("button", { name: "Thêm combo" })).toBeNull();

    await user.click(vip);
    const before = receiptTotal();
    await user.click(await button("Thêm combo"));
    expect(await screen.findByText("Đã giảm giá ✓")).toBeTruthy();
    const total = receiptTotal();
    const tote = seedMerch.skus.find((sku) => sku.id === seedMerch.combos[1]?.items[0]?.sku_id);
    expect(total - before).toBe(((tote?.price_vnd ?? 0) * 85) / 100);

    await user.click(await button("Đặt vé"));
    await heading(/Chỉ còn thanh toán/);
    expect([...state.orders.values()][0]?.total_amount_vnd).toBe(total);
  });

  it("merch lỗi không chặn việc đặt vé", async () => {
    mockServer.use(
      http.get(`${API_BASE_URL}/merch/v1/products`, () => problem(503, "UNAVAILABLE", "Lỗi")),
    );
    holdSeats(1);
    renderApp(`/events/${KICH}/buy`);
    expect(await screen.findByText(/chưa tải được merch/, {}, { timeout: 8000 })).toBeTruthy();
    const submit = await button("Đặt vé");
    await waitFor(() => expect((submit as HTMLButtonElement).disabled).toBe(false));
  }, 10_000);

  it("ghế vừa hết hạn giữ → báo chọn lại", async () => {
    mockServer.use(
      http.post(`${API_BASE_URL}/booking/v1/checkout`, () =>
        problem(409, "HOLD_NOT_FOUND", "Hết hạn"),
      ),
    );
    holdSeats(1);
    renderApp(`/events/${KICH}/buy`);
    const submit = await button("Đặt vé");
    await waitFor(() => expect((submit as HTMLButtonElement).disabled).toBe(false));
    await userEvent.setup().click(submit);
    expect(await screen.findByText(/Ghế không còn được giữ cho bạn/)).toBeTruthy();
  });

  it("VNPay báo thành công trên URL vẫn phải đợi booking xác nhận", async () => {
    const { router } = await placeOrder();
    mockServer.use(
      http.get(`${PAYMENTS_URL}/vnpay/return`, () =>
        HttpResponse.json({ signature_valid: true, provider_succeeded: true }),
      ),
    );
    await router.navigate("/payments/return?vnp_ResponseCode=00&vnp_TransactionStatus=00");
    await heading(/Đang chờ xác nhận/);
    expect(screen.queryByRole("link", { name: "Xem vé của tôi" })).toBeNull();
  });

  it("VNPay báo thất bại → thanh toán lại được", async () => {
    const { router } = await placeOrder();
    await router.navigate("/payments/return?vnp_ResponseCode=24&vnp_TransactionStatus=02");
    await heading(/Chưa thanh toán được/);
    await userEvent.setup().click(await button("Thanh toán lại"));
    await waitFor(() => heading(/Mua vé thành công/), { timeout: 4000 });
  });
});

describe("mở cổng VNPay", () => {
  const keys: string[] = [];
  /** Trả lần lượt từng phản hồi, ghi lại Idempotency-Key của mỗi lần gọi. */
  const reply = (...responses: (() => Response)[]) =>
    mockServer.use(
      http.post(PAYMENTS_URL, ({ request }) => {
        keys.push(request.headers.get("Idempotency-Key") ?? "");
        return responses.shift()?.() ?? HttpResponse.error();
      }),
    );
  const link = () => HttpResponse.json({ redirect_url: GATEWAY }, { status: 201 });

  beforeEach(() => {
    keys.length = 0;
    vi.stubEnv("VITE_PAYMENT_PROVIDER", "VNPAY");
  });

  it("lỗi máy chủ rồi thử lại → dùng lại khóa cũ; lượt sau thất bại → khóa mới", async () => {
    reply(() => problem(503, "PROVIDER_UNAVAILABLE", "Lỗi"), link, link);
    await expect(startPayment("order-1")).rejects.toThrow();
    expect(await startPayment("order-1")).toBe(GATEWAY);
    await startPayment("order-1");
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[1]);
  });

  it("lượt trước còn dang dở → mở lại đúng lượt đó", async () => {
    reply(link, () => problem(409, "PAYMENT_ALREADY_ACTIVE", "Đang mở"), link);
    await startPayment("order-1");
    expect(await startPayment("order-1")).toBe(GATEWAY);
    expect(keys[2]).toBe(keys[0]);
  });

  it("không chuyển khách tới địa chỉ lạ", async () => {
    reply(() => HttpResponse.json({ redirect_url: "https://evil.test/pay" }, { status: 201 }));
    await expect(startPayment("order-1")).rejects.toThrow("Unexpected payment gateway");
  });
});
