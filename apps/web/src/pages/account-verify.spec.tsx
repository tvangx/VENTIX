// @vitest-environment jsdom
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it } from "vitest";
import { DEMO_USERS, seatsOf, state, type MockOrder } from "@/mocks/db";
import { issueTickets } from "@/mocks/handlers/ticket";
import { renderApp, setupAppHarness } from "@/test/app-harness";

setupAppHarness();

// V-509: tra cứu vé công khai /verify. (Xác thực CCCD trên /account đã bỏ, chỉ còn số điện thoại.)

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
