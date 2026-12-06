// @vitest-environment jsdom
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DEMO_USERS, setRefreshSession } from "@/mocks/db";
import { renderApp, setupAppHarness } from "@/test/app-harness";

setupAppHarness();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-18T05:00:00Z"));
});
afterEach(() => vi.useRealTimers());

it("gõ vào ô tìm kiếm thì gợi ý sự kiện; chọn gợi ý mở trang sự kiện", async () => {
  const { router } = renderApp("/explore");
  const user = userEvent.setup();
  const box = await screen.findByRole("combobox", { name: "Tìm sự kiện" });
  await user.type(box, "kịch");
  const list = await screen.findByRole("listbox", { name: "Gợi ý sự kiện" });
  const option = await within(list).findByRole("option", { name: /Kịch: Chuyến Tàu Đêm/ });
  await user.keyboard("{ArrowDown}");
  expect(option.getAttribute("aria-selected")).toBe("true");
  await user.keyboard("{Enter}");
  await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/events\//));
});

it("ban tổ chức thấy nút Hậu trường; trong hậu trường có nút về trang chủ", async () => {
  setRefreshSession(DEMO_USERS.organizer.id);
  const { router } = renderApp("/explore");
  const user = userEvent.setup();
  const [backstage] = await screen.findAllByRole("link", { name: "Hậu trường" });
  expect(screen.queryByRole("link", { name: "Quản trị" })).toBeNull();
  await user.click(backstage as HTMLElement);
  await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/organizer/));
  await user.click(await screen.findByRole("link", { name: "Về trang chủ" }, { timeout: 4000 }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/"));
});

it("admin thấy nút Quản trị", async () => {
  setRefreshSession(DEMO_USERS.admin.id);
  renderApp("/explore");
  expect((await screen.findAllByRole("link", { name: "Quản trị" }))[0]?.getAttribute("href")).toBe(
    "/admin",
  );
});

it("lọc theo tỉnh/thành: chỉ còn sự kiện ở tỉnh đó, URL giữ bộ lọc", async () => {
  const { router } = renderApp("/explore");
  const user = userEvent.setup();
  await screen.findAllByRole("heading", { level: 3 });
  await user.click(screen.getByRole("button", { name: /Tỉnh\/thành/ }));
  const panel = await screen.findByRole("region", { name: "Ở tỉnh, thành phố nào?" });
  await user.type(within(panel).getByRole("searchbox", { name: "Tìm tỉnh, thành phố" }), "sai gon");
  await user.click(within(panel).getByRole("button", { name: "TP. Hồ Chí Minh" }));
  await waitFor(() => expect(router.state.location.search).toBe("?province=ho-chi-minh"));
  const cards = await screen.findAllByRole("heading", { level: 3 });
  expect(cards.length).toBeGreaterThan(0);
  expect(screen.getByRole("button", { name: /Tỉnh\/thành\s*TP\. Hồ Chí Minh/ })).toBeTruthy();
  expect(screen.queryByText(/Hà Nội$/)).toBeNull();
});
