// @vitest-environment jsdom
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderApp, setupAppHarness } from "@/test/app-harness";

setupAppHarness();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-18T05:00:00Z"));
});
afterEach(() => vi.useRealTimers());

it("trang chủ có sự kiện sắp diễn ra, lối tắt tỉnh/thành, merch và ô tìm kiếm", async () => {
  const { router } = renderApp("/");
  const list = await screen.findByRole("list", { name: "Sự kiện sắp diễn ra" });
  const titles = within(list)
    .getAllByRole("heading", { level: 3 })
    .map((heading) => heading.textContent);
  expect(titles.length).toBeGreaterThan(0);
  expect(titles.length).toBeLessThanOrEqual(8);

  const provinces = screen.getByRole("region", { name: "Theo tỉnh, thành phố" });
  const first = within(provinces).getAllByRole("link")[1] as HTMLElement;
  expect(first.getAttribute("href")).toMatch(/^\/explore\?province=[a-z-]+$/);

  // Merch của các sự kiện sắp diễn ra thay cho sàn bán lại; bấm vào mở phần merch của sự kiện.
  const merch = await screen.findByRole("list", { name: "Sản phẩm merch" });
  const product = within(merch).getAllByRole("link")[0] as HTMLElement;
  expect(product.getAttribute("href")).toMatch(/^\/events\/[^/]+#merch$/);
  expect(screen.queryByRole("link", { name: "Vào sàn bán lại" })).toBeNull();

  const user = userEvent.setup();
  await user.type(screen.getByRole("combobox", { name: "Tìm sự kiện" }), "Kịch");
  await user.click(screen.getByRole("button", { name: "Tìm" }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/explore"));
  expect(router.state.location.search).toBe("?q=K%E1%BB%8Bch");
});

it("khối nổi bật chuyển sự kiện bằng nút sau và chấm chọn", async () => {
  renderApp("/");
  const carousel = await screen.findByRole("region", { name: "Sự kiện nổi bật" });
  const title = () => within(carousel).getAllByRole("link")[0]?.getAttribute("aria-label");
  const before = title();
  const dots = within(carousel).getAllByRole("button", { name: /^Xem / });
  if (dots.length < 2) return; // seed chỉ có một sự kiện có ảnh thì không có nút chuyển
  await userEvent.click(within(carousel).getByRole("button", { name: "Sự kiện sau" }));
  expect(title()).not.toBe(before);
  await userEvent.click(dots[0] as HTMLElement);
  expect(title()).toBe(before);
});
