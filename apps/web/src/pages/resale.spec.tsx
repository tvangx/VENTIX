// @vitest-environment jsdom
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { API_BASE_URL } from "@/lib/http/client";
import { useAuthStore } from "@/lib/http/auth-store";
import { DEMO_USERS, issueAccessToken, seatsOf, state, type MockOrder } from "@/mocks/db";
import { issueTickets } from "@/mocks/handlers/ticket";
import { mockServer } from "@/mocks/node";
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
  await waitFor(() => expect(Number(price.max)).toBe(original * 1.2));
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
