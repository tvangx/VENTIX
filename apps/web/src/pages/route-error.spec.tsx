// @vitest-environment jsdom
import { fireEvent, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it, vi } from "vitest";
import { DEMO_USERS, setRefreshSession } from "@/mocks/db";
import { mockServer } from "@/mocks/node";
import { renderApp, setupAppHarness } from "@/test/app-harness";

setupAppHarness();

vi.mock("@/pages/admin/audit-page", () => {
  throw new Error("không tải được mã của trang");
});

describe("Trang lỗi (V-504)", () => {
  it("API trả dữ liệu sai dạng: báo lỗi, menu vẫn dùng được", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    mockServer.use(http.get("*/api/event/v1/events", () => HttpResponse.json({})));
    const { router } = renderApp("/explore");

    expect(await screen.findByRole("heading", { name: /Lỗi hiển thị/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Tải lại trang" })).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "Chính" })).toBeTruthy();

    fireEvent.click(screen.getByRole("link", { name: "Về trang chủ" }));
    expect(await screen.findByRole("heading", { name: /Đêm nay/ })).toBeTruthy();
    expect(router.state.location.pathname).toBe("/");
  });

  it("không tải được mã của trang: báo lỗi trong khung quản trị", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    setRefreshSession(DEMO_USERS.admin.id);
    renderApp("/admin/audit");

    expect(await screen.findByRole("heading", { name: /Lỗi hiển thị/ })).toBeTruthy();
    expect(await screen.findByRole("link", { name: "Duyệt sự kiện" })).toBeTruthy();
  });

  it("ảnh sự kiện tải lỗi: hiện ngày diễn thay cho ảnh vỡ", async () => {
    const { container } = renderApp("/explore");
    await screen.findAllByRole("link", { name: /Đêm|Live|2026|2027/ });
    const image = container.querySelector("main img");
    const card = image?.parentElement;
    expect(image).toBeTruthy();
    fireEvent.error(image as Element);
    expect(card?.querySelector("img")).toBeNull();
    expect(card?.textContent).toMatch(/\d{2}/);
  });
});
