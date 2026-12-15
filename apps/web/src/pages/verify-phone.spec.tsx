// @vitest-environment jsdom
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { normalizePhone } from "@/lib/auth/phone";
import { useAuthStore } from "@/lib/http/auth-store";
import {
  DEMO_USERS,
  issueAccessToken,
  MOCK_OTP,
  seatsOf,
  state,
  userById,
  type MockOrder,
} from "@/mocks/db";
import { issueTickets } from "@/mocks/handlers/ticket";
import { mockServer } from "@/mocks/node";
import { renderApp, setupAppHarness } from "@/test/app-harness";

setupAppHarness();

const KICH = "30000000-0000-4000-8000-000000000004";
const BUY = `/events/${KICH}/buy`;
const signIn = (userId: string) => useAuthStore.getState().setAccessToken(issueAccessToken(userId));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-18T05:00:00Z"));
  vi.stubEnv("VITE_PHONE_VERIFICATION", "true");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

it.each([
  ["0901234567", "0901234567"],
  ["+84 901 234 567", "0901234567"],
  ["84901234567", "0901234567"],
  ["090.123.4567", "0901234567"],
  ["0201234567", null],
  ["090123456", null],
  ["abc", null],
  ["", null],
])("normalizePhone(%s) → %s", (input, expected) => {
  expect(normalizePhone(input)).toBe(expected);
});

const phonePanel = async () =>
  within(await screen.findByRole("region", { name: "Số điện thoại" }, { timeout: 4000 }));

describe("xác thực số điện thoại trước khi mua vé", () => {
  it("chưa xác thực thì sang form trên trang tài khoản, xong quay lại trang mua và lần sau không hỏi nữa", async () => {
    const user = userEvent.setup();
    signIn(DEMO_USERS.user.id);
    const first = renderApp(BUY);
    const panel = await phonePanel();
    expect(first.router.state.location.pathname).toBe("/account");
    expect(first.router.state.location.search).toBe(
      `?verify=phone&next=${encodeURIComponent(BUY)}`,
    );
    // Đến từ trang mua: form mở sẵn, khung có nhãn "Chưa xác thực" và nhấp nháy cho bắt mắt.
    expect(panel.getByText("Chưa xác thực")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Số điện thoại" }).className).toContain(
      "attention-pulse",
    );
    const phone = panel.getByLabelText("Số điện thoại");

    await user.type(phone, "12345");
    await user.click(panel.getByRole("button", { name: "Gửi mã xác thực" }));
    expect(panel.getByText(/Nhập số di động Việt Nam/)).toBeTruthy();
    await user.clear(phone);
    await user.type(phone, "0901234567");
    await user.click(panel.getByRole("button", { name: "Gửi mã xác thực" }));

    const code = await panel.findByLabelText("Mã xác thực");
    await user.type(code, "000000");
    await user.click(panel.getByRole("button", { name: "Xác thực" }));
    await panel.findByText("Mã không đúng hoặc đã hết hạn.");
    expect(userById(DEMO_USERS.user.id)?.phone).toBeUndefined();
    await user.clear(code);
    await user.type(code, MOCK_OTP);
    await user.click(panel.getByRole("button", { name: "Xác thực" }));
    await waitFor(() => expect(first.router.state.location.pathname).toBe(BUY));
    expect(userById(DEMO_USERS.user.id)?.phone).toBe("0901234567");
    first.unmount();

    // Phiên mới (cache trống) vẫn vào thẳng trang mua.
    let asked = false;
    mockServer.events.on("request:start", ({ request }) => {
      asked ||= request.url.endsWith("/v1/phone/challenges");
    });
    const second = renderApp(BUY);
    await waitFor(() =>
      expect(screen.queryByLabelText("Đang khôi phục phiên đăng nhập")).toBeNull(),
    );
    expect(second.router.state.location.pathname).toBe(BUY);
    expect(asked).toBe(false);
  }, 20_000);

  it("vào thẳng trang tài khoản: khung nổi bật, bấm nút mới hiện form, xác thực xong ở lại trang", async () => {
    const user = userEvent.setup();
    signIn(DEMO_USERS.user.id);
    const { router } = renderApp("/account");
    const panel = await phonePanel();
    expect(panel.getByText("Chưa xác thực")).toBeTruthy();
    // Tự vào trang tài khoản (không bị chặn khi mua): nổi bật nhưng không nhấp nháy.
    expect(screen.getByRole("region", { name: "Số điện thoại" }).className).not.toContain(
      "attention-pulse",
    );
    expect(panel.queryByLabelText("Số điện thoại")).toBeNull();

    await user.click(panel.getByRole("button", { name: "Xác thực số điện thoại" }));
    await user.click(panel.getByRole("button", { name: "Để sau" }));
    expect(panel.queryByLabelText("Số điện thoại")).toBeNull();
    await user.click(panel.getByRole("button", { name: "Xác thực số điện thoại" }));

    await user.type(panel.getByLabelText("Số điện thoại"), "+84 912 345 678");
    await user.click(panel.getByRole("button", { name: "Gửi mã xác thực" }));
    await user.type(await panel.findByLabelText("Mã xác thực"), MOCK_OTP);
    await user.click(panel.getByRole("button", { name: "Xác thực" }));
    expect(await panel.findByText("Đã xác thực số 091****678")).toBeTruthy();
    expect(panel.queryByText("Chưa xác thực")).toBeNull();
    expect(router.state.location.pathname).toBe("/account");
  }, 15_000);

  it("số đã dùng cho tài khoản khác thì báo trùng và không xác thực được", async () => {
    const other = userById(DEMO_USERS.staff.id);
    if (!other) throw new Error("Thiếu tài khoản demo");
    other.phone = "0901234567";
    const user = userEvent.setup();
    signIn(DEMO_USERS.user.id);
    renderApp("/account?verify=phone");
    const panel = await phonePanel();
    await user.type(panel.getByLabelText("Số điện thoại"), "090 123 4567");
    await user.click(panel.getByRole("button", { name: "Gửi mã xác thực" }));
    expect(await panel.findByText("Số này đã được dùng cho tài khoản khác.")).toBeTruthy();
    expect(panel.queryByLabelText("Mã xác thực")).toBeNull();
    expect(userById(DEMO_USERS.user.id)?.phone).toBeUndefined();
  });

  it("header nhắc chưa xác thực; đã xác thực thì hết nhắc", async () => {
    signIn(DEMO_USERS.user.id);
    const first = renderApp("/about");
    expect(
      await screen.findByRole(
        "link",
        { name: /^Tài khoản\s*\(Chưa xác thực số điện thoại\)$/ },
        { timeout: 8000 },
      ),
    ).toBeTruthy();
    first.unmount();

    const me = userById(DEMO_USERS.user.id);
    if (!me) throw new Error("Thiếu tài khoản demo");
    me.phone = "0901234567";
    renderApp("/about");
    await screen.findAllByRole("link", { name: "Tài khoản" }, { timeout: 8000 });
    await waitFor(() =>
      expect(screen.queryByText("Chưa xác thực số điện thoại", { exact: false })).toBeNull(),
    );
    expect(screen.getAllByRole("link", { name: "Tài khoản" }).length).toBeGreaterThan(0);
  }, 20_000);

  it("không đọc được trạng thái thì báo lỗi, không cho mua mà cũng không bắt xác thực lại", async () => {
    mockServer.use(
      http.get("*/v1/phone/me", () => HttpResponse.json({ message: "x" }, { status: 400 })),
    );
    signIn(DEMO_USERS.user.id);
    const { router } = renderApp(BUY);
    await screen.findByText(/chưa kiểm tra được trạng thái xác thực/);
    expect(router.state.location.pathname).toBe(BUY);
  });

  it("mua vé trên sàn bán lại cũng phải xác thực", async () => {
    const seat_ids = [seatsOf(KICH)[0]?.id ?? ""];
    const order = { event_id: KICH, user_id: DEMO_USERS.user.id, seat_ids, ga_items: [] };
    issueTickets(order as unknown as MockOrder);
    const user = userEvent.setup();
    signIn(DEMO_USERS.user.id);
    const seller = renderApp(`/resale?ticket=${state.tickets[0]?.id}`);
    await user.type(await screen.findByLabelText("Giá bán (đồng)"), "1000");
    await user.click(screen.getByRole("button", { name: "Đăng bán" }));
    await screen.findByRole("list", { name: "Vé bạn đang bán" });
    seller.unmount();

    signIn(DEMO_USERS.staff.id);
    const { router } = renderApp("/resale");
    await user.click(await screen.findByRole("button", { name: /^Mua vé/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/account"));
    expect(router.state.location.search).toBe("?verify=phone&next=%2Fresale");
  }, 15_000);
});

it("cờ tắt (mặc định): mua vé bình thường, không gọi API xác thực", async () => {
  vi.stubEnv("VITE_PHONE_VERIFICATION", "false");
  let called = false;
  mockServer.events.on("request:start", ({ request }) => {
    called ||= request.url.includes("/v1/phone/");
  });
  signIn(DEMO_USERS.user.id);
  const { router } = renderApp(BUY);
  await screen.findAllByRole("heading");
  expect(router.state.location.pathname).toBe(BUY);
  expect(called).toBe(false);
});
