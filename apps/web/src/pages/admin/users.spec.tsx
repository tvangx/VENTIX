// @vitest-environment jsdom
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeAll, expect, it } from "vitest";
import { DEMO_PASSWORD, DEMO_USERS, setRefreshSession, state } from "@/mocks/db";
import { mockServer } from "@/mocks/node";
import { renderApp, setupAppHarness } from "@/test/app-harness";

setupAppHarness();

// Route admin tải lười: nạp trước để test không phụ thuộc thời gian tải module.
beforeAll(async () => {
  await Promise.all([
    import("@/pages/admin/admin-layout"),
    import("@/pages/admin/users-page"),
    import("@/pages/admin/user-detail-page"),
  ]);
});

function openAsAdmin(path: string) {
  setRefreshSession(DEMO_USERS.admin.id);
  return renderApp(path);
}

const list = () => screen.findByRole("list", { name: "Người dùng" }, { timeout: 4000 });

it("tìm theo email, lọc theo vai trò và trạng thái; bộ lọc giữ trên URL", async () => {
  const { router } = openAsAdmin("/admin/users");
  const user = userEvent.setup();
  // Sắp theo email; 35 người dùng, mỗi trang 20: trang đầu có admin, người mua demo ở trang sau.
  expect(within(await list()).getByText(DEMO_USERS.admin.email)).toBeTruthy();
  expect(within(await list()).queryByText(DEMO_USERS.user.email)).toBeNull();
  await user.click(screen.getByRole("button", { name: "Xem thêm" }));
  await waitFor(async () =>
    expect(within(await list()).getAllByRole("link").length).toBe(state.users.size),
  );
  expect(within(await list()).getByText(DEMO_USERS.user.email)).toBeTruthy();

  await user.type(screen.getByRole("searchbox", { name: "Tìm theo email" }), "lan.");
  await waitFor(() =>
    expect(new URLSearchParams(router.state.location.search).get("q")).toBe("lan."),
  );
  await waitFor(async () => {
    const emails = within(await list())
      .getAllByRole("link")
      .map((link) => link.textContent ?? "");
    expect(emails.length).toBeGreaterThan(0);
    expect(emails.every((text) => text.includes("lan."))).toBe(true);
  });

  await user.clear(screen.getByRole("searchbox", { name: "Tìm theo email" }));
  await user.selectOptions(screen.getByRole("combobox", { name: "Vai trò" }), "ADMIN");
  await waitFor(async () => {
    const links = within(await list()).getAllByRole("link");
    expect(links).toHaveLength(1);
    expect(links[0]?.textContent).toContain(DEMO_USERS.admin.email);
  });

  await user.selectOptions(screen.getByRole("combobox", { name: "Vai trò" }), "");
  await user.selectOptions(screen.getByRole("combobox", { name: "Trạng thái" }), "LOCKED");
  await waitFor(async () => {
    const links = within(await list()).getAllByRole("link");
    expect(links.length).toBeGreaterThan(0);
    expect(links.every((link) => link.textContent?.includes("Đã khóa"))).toBe(true);
  });
  expect(new URLSearchParams(router.state.location.search).get("status")).toBe("LOCKED");
});

it("khóa tài khoản phải có lý do; khóa xong người đó không đăng nhập được, mở khóa thì được lại", async () => {
  openAsAdmin(`/admin/users/${DEMO_USERS.user.id}`);
  const user = userEvent.setup();
  await screen.findByText(DEMO_USERS.user.email, {}, { timeout: 4000 });

  await user.click(screen.getByRole("button", { name: "Khóa tài khoản" }));
  expect(await screen.findByText("Nhập lý do")).toBeTruthy();

  await user.type(screen.getByLabelText("Lý do"), "Gian lận thanh toán");
  await user.click(screen.getByRole("button", { name: "Khóa tài khoản" }));
  await screen.findByRole("button", { name: "Mở khóa tài khoản" });
  expect(screen.getAllByText("Đã khóa").length).toBeGreaterThan(0);
  expect(state.audit.at(-1)?.action).toBe("USER_LOCKED");

  const login = await fetch("http://localhost/api/identity/v1/auth/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: DEMO_USERS.user.email, password: DEMO_PASSWORD }),
  });
  expect(login.status).toBe(403);
  expect(((await login.json()) as { code: string }).code).toBe("ACCOUNT_LOCKED");

  await user.type(screen.getByLabelText("Lý do"), "Đã xác minh lại");
  await user.click(screen.getByRole("button", { name: "Mở khóa tài khoản" }));
  await screen.findByRole("button", { name: "Khóa tài khoản" });
  expect(state.audit.at(-1)?.action).toBe("USER_UNLOCKED");
});

it("Admin không tự khóa được tài khoản của mình", async () => {
  openAsAdmin(`/admin/users/${DEMO_USERS.admin.id}`);
  expect(
    await screen.findByText("Đây là tài khoản của bạn, không thể tự khóa.", {}, { timeout: 4000 }),
  ).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Khóa tài khoản" })).toBeNull();
});

it("server chưa có API (issue #192) thì báo rõ thay vì lỗi chung", async () => {
  mockServer.use(
    http.get("*/identity/v1/admin/users", () => new HttpResponse(null, { status: 404 })),
  );
  openAsAdmin("/admin/users");
  expect(
    await screen.findByText("Máy chủ chưa có API quản lý người dùng", {}, { timeout: 4000 }),
  ).toBeTruthy();
});
