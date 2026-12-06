// @vitest-environment jsdom
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { useAuthStore } from "@/lib/http/auth-store";
import { DEMO_USERS, issueAccessToken, MOCK_OTP, seatsOf, state, type MockOrder } from "@/mocks/db";
import { issueTickets } from "@/mocks/handlers/ticket";
import { renderApp, setupAppHarness } from "@/test/app-harness";

setupAppHarness();

// V-509: xác thực KYC trên /account và tra cứu vé công khai /verify.

it("KYC: CCCD sai định dạng bị chặn; gửi mã, nhập sai báo lỗi, nhập đúng thì đã xác thực", async () => {
  useAuthStore.getState().setAccessToken(issueAccessToken(DEMO_USERS.user.id));
  renderApp("/account");
  const user = userEvent.setup();
  const panel = await screen.findByRole(
    "region",
    { name: "Xác thực danh tính" },
    { timeout: 4000 },
  );

  await user.type(await within(panel).findByLabelText("Số CCCD"), "12345");
  await user.type(within(panel).getByLabelText("Họ và tên"), "Nguyễn Văn A");
  await user.click(within(panel).getByRole("button", { name: "Gửi mã xác thực qua email" }));
  expect(within(panel).getByText("Số CCCD gồm đúng 12 chữ số")).toBeTruthy();

  await user.clear(within(panel).getByLabelText("Số CCCD"));
  await user.type(within(panel).getByLabelText("Số CCCD"), "001099012345");
  await user.click(within(panel).getByRole("button", { name: "Gửi mã xác thực qua email" }));
  await user.type(await within(panel).findByLabelText("Mã xác thực"), "000000");
  await user.click(within(panel).getByRole("button", { name: "Xác thực" }));
  expect(await within(panel).findByText("Mã không đúng hoặc đã hết hạn.")).toBeTruthy();

  await user.clear(within(panel).getByLabelText("Mã xác thực"));
  await user.type(within(panel).getByLabelText("Mã xác thực"), MOCK_OTP);
  await user.click(within(panel).getByRole("button", { name: "Xác thực" }));
  expect(await within(panel).findByText("Tài khoản đã được xác thực")).toBeTruthy();
  expect(state.kyc.get(DEMO_USERS.user.id)?.verified).toBe(true);
});

it("tra cứu vé công khai: không cần đăng nhập, mã sai định dạng, vé không có, vé hợp lệ", async () => {
  const kich = "30000000-0000-4000-8000-000000000004";
  const order = {
    event_id: kich,
    user_id: DEMO_USERS.user.id,
    seat_ids: [seatsOf(kich)[0]?.id ?? ""],
    ga_items: [],
  };
  issueTickets(order as unknown as MockOrder);
  const ticketId = state.tickets[0]?.id ?? "";

  const { router } = renderApp("/verify");
  const user = userEvent.setup();
  const box = () => screen.getByLabelText("Mã vé");
  await screen.findByLabelText("Mã vé");
  await user.type(box(), "abc");
  await user.click(screen.getByRole("button", { name: "Tra cứu" }));
  expect(screen.getByText(/Mã vé có dạng UUID/)).toBeTruthy();

  await user.clear(box());
  await user.type(box(), "00000000-0000-4000-8000-00000000dead");
  await user.click(screen.getByRole("button", { name: "Tra cứu" }));
  expect(await screen.findByText("Không tìm thấy vé")).toBeTruthy();

  await user.clear(box());
  await user.type(box(), ticketId);
  await user.click(screen.getByRole("button", { name: "Tra cứu" }));
  await waitFor(() => expect(router.state.location.pathname).toBe(`/verify/${ticketId}`));
  expect(await screen.findByText("Vé hợp lệ")).toBeTruthy();
  expect(screen.getByText(/không chứng minh người đang cầm là chủ vé/)).toBeTruthy();
});
