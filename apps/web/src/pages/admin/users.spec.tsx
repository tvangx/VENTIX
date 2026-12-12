// @vitest-environment jsdom
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeAll, expect, it } from "vitest";
import { DEMO_PASSWORD, DEMO_USERS, setRefreshSession, state, userById } from "@/mocks/db";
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
  expect((screen.getByRole("button", { name: "Trước" }) as HTMLButtonElement).disabled).toBe(true);
  await user.click(screen.getByRole("button", { name: "Sau" }));
  await waitFor(async () =>
    expect(within(await list()).getByText(DEMO_USERS.user.email)).toBeTruthy(),
  );
  expect(screen.getByText("Trang 2")).toBeTruthy();
  expect(within(await list()).queryByText(DEMO_USERS.admin.email)).toBeNull();
  await user.click(screen.getByRole("button", { name: "Trước" }));
  await waitFor(async () =>
    expect(within(await list()).getByText(DEMO_USERS.admin.email)).toBeTruthy(),
  );

  // 50 dòng mỗi trang: đủ cả 35 người trên một trang, không còn trang sau.
  await user.selectOptions(screen.getByRole("combobox", { name: "Mỗi trang" }), "50");
  await waitFor(async () =>
    expect(within(await list()).getAllByRole("link").length).toBe(state.users.size),
  );
  expect((screen.getByRole("button", { name: "Sau" }) as HTMLButtonElement).disabled).toBe(true);
  // 10 dòng mỗi trang.
  await user.selectOptions(screen.getByRole("combobox", { name: "Mỗi trang" }), "10");
  await waitFor(async () => expect(within(await list()).getAllByRole("link")).toHaveLength(10));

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
  expect(((await login.json()) as { code: string }).code).toBe("USER_LOCKED");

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

it("lỗi tải danh sách thì báo lỗi và cho thử lại", async () => {
  mockServer.use(
    http.get("*/identity/v1/admin/users", () => new HttpResponse(null, { status: 500 })),
  );
  openAsAdmin("/admin/users");
  expect(
    await screen.findByText("Lỗi: chưa tải được danh sách người dùng.", {}, { timeout: 4000 }),
  ).toBeTruthy();
  expect(screen.getByRole("button", { name: "Thử lại" })).toBeTruthy();
});

it("khóa: server từ chối CANNOT_LOCK_SELF hoặc xung đột version thì báo đúng lỗi", async () => {
  openAsAdmin(`/admin/users/${DEMO_USERS.user.id}`);
  const user = userEvent.setup();
  await screen.findByText(DEMO_USERS.user.email, {}, { timeout: 4000 });
  const lockUrl = `*/identity/v1/admin/users/${DEMO_USERS.user.id}/lock`;
  const fail = (status: number, code: string) =>
    http.post(
      lockUrl,
      () =>
        HttpResponse.json(
          { type: "about:blank", title: code, status, code },
          { status, headers: { "Content-Type": "application/problem+json" } },
        ),
      { once: true },
    );

  mockServer.use(fail(409, "CANNOT_LOCK_SELF"));
  await user.type(screen.getByLabelText("Lý do"), "Thử");
  await user.click(screen.getByRole("button", { name: "Khóa tài khoản" }));
  expect(await screen.findByText("Không thể tự khóa tài khoản của mình.")).toBeTruthy();

  mockServer.use(fail(409, "USER_VERSION_CONFLICT"));
  await user.click(screen.getByRole("button", { name: "Khóa tài khoản" }));
  expect(
    await screen.findByText("Tài khoản vừa được Admin khác thay đổi. Dữ liệu đã được tải lại."),
  ).toBeTruthy();
  expect(userById(DEMO_USERS.user.id)?.status ?? "ACTIVE").toBe("ACTIVE");
});

it("trang chi tiết tài khoản bị khóa hiện lý do và thời điểm khóa", async () => {
  const target = userById(DEMO_USERS.user.id);
  if (!target) throw new Error("thiếu người dùng demo");
  target.status = "LOCKED";
  target.version = 3;
  target.locked_at = "2026-12-01T03:00:00.000Z";
  target.lock_reason = "Chargeback liên tiếp";
  openAsAdmin(`/admin/users/${DEMO_USERS.user.id}`);
  expect(await screen.findByText(/Chargeback liên tiếp/, {}, { timeout: 4000 })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Mở khóa tài khoản" })).toBeTruthy();
});
