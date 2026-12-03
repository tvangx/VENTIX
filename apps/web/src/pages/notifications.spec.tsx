// @vitest-environment jsdom
import { screen } from "@testing-library/react";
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
  const [bell] = await screen.findAllByRole("link", { name: "Thông báo, 1 chưa đọc" });
  await user.click(bell as HTMLElement);

  const item = await screen.findByRole("link", { name: /Thanh toán thành công/ });
  expect(item.getAttribute("href")).toBe(`/orders/${order.id}`);
  mockServer.use(
    http.post("*/api/notification/v1/notifications/read", () => HttpResponse.error(), {
      once: true,
    }),
  );
  await user.click(screen.getByRole("button", { name: "Đánh dấu đã đọc" }));
  expect((await screen.findByRole("alert")).textContent).toContain("chưa đánh dấu được");
  await user.click(screen.getByRole("button", { name: "Đánh dấu đã đọc" }));
  expect(await screen.findAllByRole("link", { name: "Thông báo" })).not.toHaveLength(0);
  expect(screen.queryByRole("button", { name: "Đánh dấu đã đọc" })).toBeNull();
});
