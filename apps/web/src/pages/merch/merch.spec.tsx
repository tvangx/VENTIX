// @vitest-environment jsdom
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DEMO_USERS, setRefreshSession } from "@/mocks/db";
import { renderApp, setupAppHarness } from "@/test/app-harness";

setupAppHarness();

// Seed V-104: "Lễ hội Âm nhạc Gió Mùa 2027" đang mở bán, không có hàng chờ; mũ bucket có 2 màu.
const GIO_MUA = "30000000-0000-4000-8000-000000000002";
const BUCKET = "41000000-0000-4000-8000-000000000004";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-18T05:00:00Z"));
});
afterEach(() => vi.useRealTimers());

it("lọc merch theo sự kiện bằng ô tìm kiếm thay cho dãy nút; bỏ lọc thì về tất cả", async () => {
  const { router } = renderApp("/merch");
  const user = userEvent.setup();
  const products = await screen.findByRole("list", { name: "Sản phẩm merch" });
  await within(products).findByText("Áo thun Sóng Âm 2026");
  expect(screen.queryByRole("button", { name: "Tất cả sự kiện" })).toBeNull();

  await user.type(screen.getByRole("combobox", { name: "Lọc theo sự kiện" }), "Gió Mùa");
  const options = await screen.findByRole("listbox", { name: "Sự kiện khớp" });
  await user.click(await within(options).findByRole("option", { name: /Gió Mùa 2027/ }));

  await waitFor(() => expect(router.state.location.search).toBe(`?event=${GIO_MUA}`));
  const filtered = await screen.findByRole("list", { name: "Sản phẩm merch" });
  await within(filtered).findByText("Mũ bucket Gió Mùa");
  expect(within(filtered).queryByText("Áo thun Sóng Âm 2026")).toBeNull();
  expect(within(filtered).getAllByRole("link")[0]?.getAttribute("href")).toMatch(
    new RegExp(`^/merch/${GIO_MUA}/`),
  );

  await user.click(screen.getByRole("button", { name: "Bỏ chọn sự kiện" }));
  await waitFor(() => expect(router.state.location.search).toBe(""));
});

it("lọc còn hàng và sắp xếp theo giá giữ trên URL", async () => {
  const { router } = renderApp("/merch");
  const user = userEvent.setup();
  await screen.findByRole("list", { name: "Sản phẩm merch" });
  await user.selectOptions(screen.getByRole("combobox", { name: "Sắp xếp" }), "price-asc");
  await user.click(screen.getByRole("checkbox", { name: "Chỉ hiện còn hàng" }));
  await waitFor(() => {
    const params = new URLSearchParams(router.state.location.search);
    expect(params.get("sort")).toBe("price-asc");
    expect(params.get("instock")).toBe("1");
  });
});

it("chưa đăng nhập: nút mua dẫn tới đăng nhập rồi quay lại trang sản phẩm", async () => {
  const { router } = renderApp(`/merch/${GIO_MUA}/${BUCKET}`);
  const user = userEvent.setup();
  await screen.findByRole("heading", { level: 1, name: "Mũ bucket Gió Mùa" });
  await user.click(screen.getByRole("button", { name: "Đăng nhập để mua" }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
  expect(new URLSearchParams(router.state.location.search).get("next")).toBe(
    `/merch/${GIO_MUA}/${BUCKET}`,
  );
});

it("mua riêng merch: chọn phân loại và số lượng, tạo đơn chỉ có merch rồi sang trang đơn", async () => {
  setRefreshSession(DEMO_USERS.user.id);
  const { router } = renderApp(`/merch/${GIO_MUA}/${BUCKET}`);
  const user = userEvent.setup();
  await screen.findByRole("heading", { level: 1, name: "Mũ bucket Gió Mùa" });
  await user.click(screen.getByRole("radio", { name: /Đen/ }));
  await user.click(screen.getByRole("button", { name: "Thêm Mũ bucket Gió Mùa" }));
  expect(screen.getByRole("status", { name: "Tạm tính" }).textContent).toMatch(/440\.000/);

  await user.click(await screen.findByRole("button", { name: "Mua ngay" }));
  await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/orders\//));
});

it("sản phẩm không còn bán thì báo và dẫn về cửa hàng", async () => {
  renderApp(`/merch/${GIO_MUA}/41000000-0000-4000-8000-0000000000ff`);
  await screen.findByText("Sản phẩm này không còn được bán.");
  expect(screen.getByRole("link", { name: "Về cửa hàng merch" }).getAttribute("href")).toBe(
    "/merch",
  );
});
