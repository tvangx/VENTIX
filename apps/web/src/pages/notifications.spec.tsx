// @vitest-environment jsdom
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { expect, it } from "vitest";
import { useAuthStore } from "@/lib/http/auth-store";
import { DEMO_USERS, issueAccessToken, state, type MockOrder } from "@/mocks/db";
import { mockServer } from "@/mocks/node";
import { renderApp, setupAppHarness } from "@/test/app-harness";

setupAppHarness();

it("chuông báo số chưa đọc, trang thông báo đánh dấu đã đọc", async () => {
  useAuthStore.getState().setAccessToken(issueAccessToken(DEMO_USERS.user.id));
  const order: MockOrder = {
    id: "40000000-0000-4000-8000-000000000001",
    user_id: DEMO_USERS.user.id,
    event_id: "30000000-0000-4000-8000-000000000002",
    seat_ids: [],
    ga_items: [],
    merch_items: [],
    status: "CONFIRMED",
    ticket_amount_vnd: 0,
    merch_amount_vnd: 0,
    total_amount_vnd: 0,
    expires_at: "2026-11-18T05:00:00Z",
  };
  state.orders.set(order.id, order);

  const user = userEvent.setup();
  renderApp("/explore");
  // Header có chuông ở cả bản desktop và mobile; dùng chuông đầu tiên.
  const [bell] = await screen.findAllByRole("button", { name: "Thông báo, 1 chưa đọc" });
  await user.click(bell as HTMLElement);
  expect(bell?.getAttribute("aria-expanded")).toBe("true");

  // Danh sách thả xuống ngay tại chỗ, không đổi trang.
  const [panel] = screen.getAllByRole("region", { name: "Danh sách thông báo" });
  const item = await within(panel as HTMLElement).findByRole("link", {
    name: /Thanh toán thành công/,
  });
  expect(item.getAttribute("href")).toBe(`/orders/${order.id}`);

  mockServer.use(
    http.post("*/api/notification/v1/notifications/read", () => HttpResponse.error(), {
      once: true,
    }),
  );
  await user.click(within(panel as HTMLElement).getByRole("button", { name: "Đánh dấu đã đọc" }));
  expect((await screen.findByRole("alert")).textContent).toContain("Chưa đánh dấu được");
  await user.click(within(panel as HTMLElement).getByRole("button", { name: "Đánh dấu đã đọc" }));
  expect(await screen.findAllByRole("button", { name: "Thông báo" })).not.toHaveLength(0);

  // Bấm vào thông báo thì tới trang liên quan và danh sách đóng lại.
  await user.click(
    within(panel as HTMLElement).getByRole("link", { name: /Thanh toán thành công/ }),
  );
  expect(await screen.findByRole("heading", { level: 1 })).toBeTruthy();
  expect(bell?.getAttribute("aria-expanded")).toBe("false");
});

it("bấm vào một thông báo thì chỉ thông báo đó chuyển sang đã đọc", async () => {
  useAuthStore.getState().setAccessToken(issueAccessToken(DEMO_USERS.user.id));
  const base: MockOrder = {
    id: "40000000-0000-4000-8000-000000000011",
    user_id: DEMO_USERS.user.id,
    event_id: "30000000-0000-4000-8000-000000000002",
    seat_ids: [],
    ga_items: [],
    merch_items: [],
    status: "CONFIRMED",
    ticket_amount_vnd: 0,
    merch_amount_vnd: 0,
    total_amount_vnd: 0,
    expires_at: "2026-11-18T05:00:00Z",
  };
  const other = { ...base, id: "40000000-0000-4000-8000-000000000012" };
  state.orders.set(base.id, base);
  state.orders.set(other.id, other);

  const user = userEvent.setup();
  renderApp("/explore");
  const [bell] = await screen.findAllByRole("button", { name: "Thông báo, 2 chưa đọc" });
  await user.click(bell as HTMLElement);
  const [panel] = screen.getAllByRole("region", { name: "Danh sách thông báo" });
  const links = await within(panel as HTMLElement).findAllByRole("link", { name: /chưa đọc/ });
  await user.click(links[0] as HTMLElement);

  expect(await screen.findAllByRole("button", { name: "Thông báo, 1 chưa đọc" })).not.toHaveLength(
    0,
  );
  expect(state.readNotifications.size).toBe(1);
});
