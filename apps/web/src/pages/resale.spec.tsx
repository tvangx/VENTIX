// @vitest-environment jsdom
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { API_BASE_URL } from "@/lib/http/client";
import { useAuthStore } from "@/lib/http/auth-store";
import { DEMO_USERS, issueAccessToken, seatsOf, state, type MockOrder } from "@/mocks/db";
import { issueTickets } from "@/mocks/handlers/ticket";
import { mockServer } from "@/mocks/node";
import { seedEvents } from "@/mocks/seed";
import { renderApp, setupAppHarness } from "@/test/app-harness";

setupAppHarness();

const KICH = "30000000-0000-4000-8000-000000000004";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-18T05:00:00Z"));
  const seat_ids = [seatsOf(KICH)[0]?.id ?? ""];
  const order = { event_id: KICH, user_id: DEMO_USERS.user.id, seat_ids, ga_items: [] };
  issueTickets(order as unknown as MockOrder);
});
afterEach(() => vi.useRealTimers());

const signIn = (userId: string) => useAuthStore.getState().setAccessToken(issueAccessToken(userId));

it("đăng bán trong giá trần, người khác thấy trên sàn, hủy thì vé dùng lại được", async () => {
  const user = userEvent.setup();
  signIn(DEMO_USERS.user.id);
  const seller = renderApp(`/resale?ticket=${state.tickets[0]?.id}`);
  const price = (await screen.findByLabelText("Giá bán (đồng)")) as HTMLInputElement;
  const original = Number(state.tickets[0]?.unit_price_vnd);
  await screen.findByText(/bán tối đa/);

  // Để trống hoặc vượt giá trần: chữ đỏ dưới ô, không gửi.
  await user.click(screen.getByRole("button", { name: "Đăng bán" }));
  expect(screen.getByText("Nhập giá bán, chỉ gồm chữ số")).toBeTruthy();
  await user.type(price, String(original * 2));
  expect(price.value).toBe((original * 2).toLocaleString("vi-VN"));
  await user.click(screen.getByRole("button", { name: "Đăng bán" }));
  expect(screen.getByText(/^Giá bán tối đa/)).toBeTruthy();
  expect(state.listings).toHaveLength(0);

  await user.clear(price);
  await user.type(price, String(original));
  await user.click(screen.getByRole("button", { name: "Đăng bán" }));
  const mine = await screen.findByRole("list", { name: "Vé bạn đang bán" });
  expect(state.tickets[0]?.status).toBe("FROZEN");
  expect(screen.queryByRole("list", { name: "Vé đang bán" })).toBeNull();
  await screen.findByText("Bạn không có vé nào bán được.");
  seller.unmount();

  signIn(DEMO_USERS.staff.id);
  const buyer = renderApp("/resale");
  const market = await screen.findByRole("list", { name: "Vé đang bán" });
  expect(within(market).getAllByRole("listitem")).toHaveLength(1);
  expect(screen.queryByRole("button", { name: "Hủy bán" })).toBeNull();
  buyer.unmount();
  expect(mine.isConnected).toBe(false);

  signIn(DEMO_USERS.user.id);
  renderApp("/resale");
  await user.click(await screen.findByRole("button", { name: "Hủy bán" }));
  await screen.findByLabelText("Giá bán (đồng)");
  expect(state.tickets[0]?.status).toBe("ACTIVE");
}, 15_000);

it("chọn vé muốn bán: tên sự kiện cắt được, vị trí giữ nguyên để phân biệt vé", async () => {
  const seat_ids = [seatsOf(KICH)[1]?.id ?? ""];
  const order = { event_id: KICH, user_id: DEMO_USERS.user.id, seat_ids, ga_items: [] };
  issueTickets(order as unknown as MockOrder);
  const user = userEvent.setup();
  signIn(DEMO_USERS.user.id);
  renderApp("/resale");
  const picker = await screen.findByRole("combobox", { name: "Vé muốn bán" });
  await waitFor(() => expect(picker.textContent).toMatch(/ · .+ · /));
  const before = picker.textContent;
  await user.click(picker);
  const options = screen.getAllByRole("option");
  expect(options).toHaveLength(2);
  expect(options[0]?.textContent).not.toBe(options[1]?.textContent);
  await user.click(options[1] as HTMLElement);
  expect(picker.textContent).toBe(options[1]?.textContent);
  expect(picker.textContent).not.toBe(before);
  const title = seedEvents.find((e) => e.id === KICH)?.title ?? "";
  expect(within(picker).getByTitle(title).className).toContain("truncate");
});

it("server đang xử lý thì gửi lại đúng khóa cũ", async () => {
  const keys: (string | null)[] = [];
  mockServer.use(
    http.post(`*${API_BASE_URL}/resale/v1/listings`, ({ request }) => {
      keys.push(request.headers.get("Idempotency-Key"));
      if (keys.length > 1) return undefined;
      return HttpResponse.json(
        { type: "about:blank", title: "", status: 503, code: "LISTING_OPERATION_PENDING" },
        { status: 503 },
      );
    }),
  );
  const user = userEvent.setup();
  signIn(DEMO_USERS.user.id);
  renderApp("/resale");
  await user.type(await screen.findByLabelText("Giá bán (đồng)"), "1000");
  await user.click(screen.getByRole("button", { name: "Đăng bán" }));
  await screen.findByRole("list", { name: "Vé bạn đang bán" }, { timeout: 4000 });
  expect(keys).toEqual([keys[0], keys[0]]);
});

it("khách chưa đăng nhập được mời đăng nhập", async () => {
  renderApp("/resale");
  const link = await screen.findByRole("link", { name: "Đăng nhập để xem vé bán lại" });
  expect(link.getAttribute("href")).toContain("/login");
});

/** Người bán (user demo) đăng bán vé đầu tiên trên sàn với giá gốc. */
async function listFirstTicket(user: ReturnType<typeof userEvent.setup>) {
  signIn(DEMO_USERS.user.id);
  const seller = renderApp(`/resale?ticket=${state.tickets[0]?.id}`);
  await user.type(
    await screen.findByLabelText("Giá bán (đồng)"),
    String(state.tickets[0]?.unit_price_vnd),
  );
  await user.click(screen.getByRole("button", { name: "Đăng bán" }));
  await screen.findByRole("list", { name: "Vé bạn đang bán" });
  seller.unmount();
}

it("mua lại vé: giữ vé, thanh toán, tiền giữ trung gian rồi vé sang tên người mua", async () => {
  const user = userEvent.setup();
  await listFirstTicket(user);
  const ticketId = state.tickets[0]?.id;

  signIn(DEMO_USERS.staff.id);
  const { router } = renderApp("/resale");
  const market = await screen.findByRole("list", { name: "Vé đang bán" });
  // Tin bán hiện hạng vé và số ghế của vé.
  const classNames =
    seedEvents.find((e) => e.id === KICH)?.ticket_classes.map((tc) => tc.name) ?? [];
  await waitFor(() =>
    expect(classNames.some((name) => within(market).queryByText(new RegExp(`^${name} · `)))).toBe(
      true,
    ),
  );
  await user.click(within(market).getByRole("button", { name: /^Mua vé/ }));
  await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/resale\/orders\//));
  expect(state.listings[0]?.status).toBe("ACTIVE");

  const steps = await screen.findByRole("list", { name: "Tiến trình đơn" });
  expect(within(steps).getByText("Thanh toán").closest("li")?.getAttribute("aria-current")).toBe(
    "step",
  );
  await user.click(screen.getByRole("button", { name: /^Thanh toán/ }));
  await screen.findByText("Mua lại vé thành công", {}, { timeout: 8000 });
  const ticket = state.tickets.find((item) => item.id === ticketId);
  expect(ticket?.user_id).toBe(DEMO_USERS.staff.id);
  expect(state.listings[0]?.status).toBe("SOLD");
  expect(screen.getByRole("link", { name: "Xem vé của tôi" }).getAttribute("href")).toBe(
    "/tickets",
  );
}, 20_000);

it("mua lại vé: vẫn chuyển sang trang đơn khi tin đã biến mất khỏi sàn trước lúc các lượt tải lại xong", async () => {
  const user = userEvent.setup();
  await listFirstTicket(user);

  // Server thật trả danh sách sàn nhanh hơn "tin của tôi": thẻ vé bị gỡ khi lượt tải lại còn chạy dở.
  mockServer.use(
    http.get(`*${API_BASE_URL}/resale/v1/listings/me`, async () => {
      await delay(600);
      return HttpResponse.json({ items: [], next_cursor: null });
    }),
  );

  signIn(DEMO_USERS.staff.id);
  const { router } = renderApp("/resale");
  const market = await screen.findByRole("list", { name: "Vé đang bán" });
  await user.click(within(market).getByRole("button", { name: /^Mua vé/ }));
  await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/resale\/orders\//), {
    timeout: 4000,
  });
  expect(state.resaleOrders.size).toBe(1);
  await screen.findByRole("button", { name: /^Thanh toán/ });
});

it("vé đang có người giữ thanh toán thì ẩn khỏi sàn; không mua được vé của chính mình", async () => {
  const user = userEvent.setup();
  await listFirstTicket(user);

  signIn(DEMO_USERS.staff.id);
  const first = renderApp("/resale");
  const market = await screen.findByRole("list", { name: "Vé đang bán" });
  await user.click(within(market).getByRole("button", { name: /^Mua vé/ }));
  await screen.findByRole("list", { name: "Tiến trình đơn" });
  first.unmount();

  signIn(DEMO_USERS.admin.id);
  renderApp("/resale");
  await screen.findByText("Chưa có ai bán lại vé.");

  const own = await fetch(
    `http://localhost${API_BASE_URL}/resale/v1/listings/${state.listings[0]?.id}/purchase`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${issueAccessToken(DEMO_USERS.user.id)}`,
        "Idempotency-Key": crypto.randomUUID(),
      },
    },
  );
  expect(((await own.json()) as { code: string }).code).toBe("CANNOT_BUY_OWN_LISTING");
});

it("VNPay trả về từ /payments/return: gọi vnpay/return cho đơn mua lại, báo chờ xác nhận hoặc cho thanh toán lại khi thất bại", async () => {
  const user = userEvent.setup();
  await listFirstTicket(user);

  signIn(DEMO_USERS.staff.id);
  const { router } = renderApp("/resale");
  const market = await screen.findByRole("list", { name: "Vé đang bán" });
  await user.click(within(market).getByRole("button", { name: /^Mua vé/ }));
  await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/resale\/orders\//));
  const resaleOrderId = router.state.location.pathname.split("/").pop() ?? "";

  const returnCalls: string[] = [];
  mockServer.use(
    http.get(`*${API_BASE_URL}/payment/v1/payments/vnpay/return`, ({ request }) => {
      const url = new URL(request.url);
      returnCalls.push(url.search);
      const ok =
        url.searchParams.get("vnp_ResponseCode") === "00" &&
        url.searchParams.get("vnp_TransactionStatus") === "00";
      return HttpResponse.json({ signature_valid: true, provider_succeeded: ok });
    }),
  );

  // Mở thẳng trang đơn (không có tham số vnp_*): không gọi vnpay/return.
  await screen.findByRole("button", { name: /^Thanh toán/ });
  expect(returnCalls).toHaveLength(0);

  // Giả lập quay về từ VNPay cho đơn mua lại vừa mở.
  sessionStorage.setItem("ventix:last-payment-kind", "resale");
  sessionStorage.setItem("ventix:last-resale-order", resaleOrderId);

  const okQuery = "?vnp_ResponseCode=00&vnp_TransactionStatus=00&vnp_TxnRef=abc";
  await router.navigate(`/payments/return${okQuery}`);
  await waitFor(() => {
    expect(router.state.location.pathname).toBe(`/resale/orders/${resaleOrderId}`);
    expect(returnCalls).toContain(okQuery);
  });
  await screen.findByText(/Đang chờ xác nhận thanh toán/);
  expect(screen.queryByText("Mua lại vé thành công")).toBeNull();

  // VNPay báo hủy/thất bại: hiện cảnh báo và cho bấm Thanh toán lại.
  const failQuery = "?vnp_ResponseCode=24&vnp_TransactionStatus=02&vnp_TxnRef=def";
  await router.navigate(`/payments/return${failQuery}`);
  await waitFor(() => expect(returnCalls).toContain(failQuery));
  await screen.findByText(/Chưa thanh toán được/);
  await user.click(screen.getByRole("button", { name: "Thanh toán lại" }));
  await screen.findByText("Mua lại vé thành công", {}, { timeout: 8000 });
}, 20_000);
