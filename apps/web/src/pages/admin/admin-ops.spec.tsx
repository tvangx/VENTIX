// @vitest-environment jsdom
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeAll, expect, it } from "vitest";
import { useAuthStore } from "@/lib/http/auth-store";
import { DEMO_USERS, issueAccessToken, state, type MockOrder } from "@/mocks/db";
import { mockServer } from "@/mocks/node";
import { renderApp, setupAppHarness } from "@/test/app-harness";

setupAppHarness();

// V-508: hoàn tiền đơn lẻ + lọc trạng thái, bỏ qua tin lỗi DLQ, lọc và xem chi tiết nhật ký.

beforeAll(async () => {
  await Promise.all([
    import("@/pages/admin/admin-layout"),
    import("@/pages/admin/refunds-page"),
    import("@/pages/admin/dlq-page"),
    import("@/pages/admin/audit-page"),
  ]);
});

function asAdmin(path: string) {
  useAuthStore.getState().setAccessToken(issueAccessToken(DEMO_USERS.admin.id));
  return renderApp(path);
}

const ORDER = "40000000-0000-4000-8000-00000000e001";

it("hoàn tiền một đơn: kiểm tra mã đơn và xác nhận, xong thì thấy trong danh sách đã hoàn", async () => {
  state.orders.set(ORDER, {
    id: ORDER,
    user_id: DEMO_USERS.user.id,
    event_id: "30000000-0000-4000-8000-000000000004",
    seat_ids: [],
    ga_items: [],
    merch_items: [],
    status: "CONFIRMED",
    ticket_amount_vnd: 500_000,
    merch_amount_vnd: 0,
    total_amount_vnd: 500_000,
    expires_at: new Date().toISOString(),
  } satisfies MockOrder);
  asAdmin("/admin/refunds");
  const user = userEvent.setup();
  const panel = await screen.findByRole("region", { name: "Hoàn tiền một đơn" }, { timeout: 4000 });

  await user.type(within(panel).getByLabelText("Mã đơn hàng"), "khong-phai-uuid");
  await user.click(within(panel).getByRole("button", { name: "Hoàn tiền đơn này" }));
  expect(within(panel).getByText("Mã đơn có dạng UUID (36 ký tự)")).toBeTruthy();
  expect(within(panel).getByText("Đánh dấu xác nhận trước khi hoàn tiền")).toBeTruthy();

  await user.clear(within(panel).getByLabelText("Mã đơn hàng"));
  await user.type(within(panel).getByLabelText("Mã đơn hàng"), ORDER);
  await user.type(within(panel).getByLabelText("Lý do hoàn"), "Khách khiếu nại");
  await user.click(within(panel).getByRole("checkbox"));
  await user.click(within(panel).getByRole("button", { name: "Hoàn tiền đơn này" }));
  await within(panel).findByText("Đã tạo lệnh hoàn tiền, theo dõi ở danh sách bên dưới.");

  // Mặc định lọc "Tất cả"; đổi sang "Đã hoàn" thì chỉ còn khoản vừa hoàn xong.
  const list = screen.getByRole("region", { name: "Các khoản hoàn tiền" });
  await user.selectOptions(within(list).getByRole("combobox", { name: "Trạng thái" }), "SUCCEEDED");
  const rows = await within(list).findByRole("list", { name: "Các khoản hoàn tiền" });
  expect(within(rows).getByText("Khách khiếu nại")).toBeTruthy();

  // Hoàn lại đơn đã hoàn: báo lỗi rõ ràng.
  await user.type(within(panel).getByLabelText("Mã đơn hàng"), ORDER);
  await user.type(within(panel).getByLabelText("Lý do hoàn"), "Lần hai");
  await user.click(within(panel).getByRole("checkbox"));
  await user.click(within(panel).getByRole("button", { name: "Hoàn tiền đơn này" }));
  expect(
    await within(panel).findByText("Đơn này chưa thanh toán hoặc đã được hoàn tiền."),
  ).toBeTruthy();
}, 20_000);

it("hoàn tiền một đơn có vé đã bán lại: báo rõ lý do bị chặn thay vì lỗi chung", async () => {
  mockServer.use(
    http.post(/\/v1\/admin\/refunds$/, () =>
      HttpResponse.json(
        {
          type: "about:blank",
          title: "Conflict",
          status: 409,
          code: "REFUND_BLOCKED_RESOLD_TICKET",
          detail: "1 vé đã được bán lại",
        },
        { status: 409, headers: { "content-type": "application/problem+json" } },
      ),
    ),
  );
  asAdmin("/admin/refunds");
  const user = userEvent.setup();
  const panel = await screen.findByRole("region", { name: "Hoàn tiền một đơn" }, { timeout: 4000 });
  await user.type(within(panel).getByLabelText("Mã đơn hàng"), ORDER);
  await user.type(within(panel).getByLabelText("Lý do hoàn"), "Khách khiếu nại");
  await user.click(within(panel).getByRole("checkbox"));
  await user.click(within(panel).getByRole("button", { name: "Hoàn tiền đơn này" }));
  expect(await within(panel).findByText(/có vé đã được bán lại/)).toBeTruthy();
  expect(within(panel).queryByText(/chưa hoàn được/)).toBeNull();
}, 20_000);

it("tin lỗi: xem nội dung đã giải mã, bỏ qua phải xác nhận, hiện lại khi bật xem tin đã xử lý", async () => {
  asAdmin("/admin/dlq");
  const user = userEvent.setup();
  const list = await screen.findByRole("list", { name: "Tin lỗi" }, { timeout: 4000 });
  await user.click(within(list).getByText("Xem nội dung tin"));
  expect(within(list).getByText(/"note": "mock"/)).toBeTruthy();

  await user.click(within(list).getByRole("button", { name: "Bỏ qua" }));
  expect(state.dlq[0]?.status).toBe("PENDING");
  await user.click(within(list).getByRole("button", { name: "Xác nhận bỏ qua" }));
  await screen.findByText("Không có tin lỗi nào.");
  expect(state.dlq[0]?.status).toBe("DISCARDED");

  await user.click(screen.getByRole("checkbox", { name: "Hiện cả tin đã phát lại / đã bỏ qua" }));
  const all = await screen.findByRole("list", { name: "Tin lỗi" });
  expect(within(all).getByText("Đã bỏ qua")).toBeTruthy();
});

it("nhật ký: lọc theo thao tác và mở xem trạng thái trước / sau", async () => {
  asAdmin("/admin/audit");
  const user = userEvent.setup();
  const log = await screen.findByRole("list", { name: "Nhật ký" }, { timeout: 4000 });
  await user.click(within(log).getByText("ORGANIZER_APPROVED"));
  expect(within(log).getByText(/"status": "PENDING"/)).toBeTruthy();
  expect(within(log).getByText(/"status": "APPROVED"/)).toBeTruthy();

  // Ô lọc chỉ chọn trong danh sách, không gõ.
  await user.selectOptions(screen.getByRole("combobox", { name: "Thao tác" }), "USER_LOCKED");
  await user.click(screen.getByRole("button", { name: "Lọc" }));
  await waitFor(() => expect(screen.getByText("Không có dòng nào khớp bộ lọc.")).toBeTruthy());
});

it("nhật ký: chia trang 10/20/50 dòng, mới nhất trước, sắp theo số", async () => {
  const seed = state.audit[0]!;
  // 1 dòng có sẵn + 24 dòng thêm = 25 dòng; id "2".."25" để thử sắp theo số ("10" sau "9").
  for (let i = 2; i <= 25; i++)
    state.audit.push({ ...seed, id: String(i), action: "PAYOUT_APPROVED", resource_id: `r-${i}` });
  asAdmin("/admin/audit");
  const user = userEvent.setup();
  const log = await screen.findByRole("list", { name: "Nhật ký" }, { timeout: 4000 });
  const pager = screen.getByRole("navigation", { name: "Phân trang nhật ký" });

  // Mặc định 20 dòng: trang 1 là id 25..6, có 2 trang.
  expect(within(log).getAllByRole("listitem")).toHaveLength(20);
  expect(within(log).getByText("r-25")).toBeTruthy();
  expect(within(pager).getByRole("button", { name: "Trang 2" })).toBeTruthy();

  await user.click(within(pager).getByRole("button", { name: "Trang 2" }));
  await waitFor(() => expect(within(log).getAllByRole("listitem")).toHaveLength(5));
  expect(within(log).getByText("ORGANIZER_APPROVED")).toBeTruthy();

  // Đổi số dòng thì về trang 1.
  await user.selectOptions(within(pager).getByRole("combobox", { name: "Mỗi trang" }), "10");
  await waitFor(() => expect(within(log).getAllByRole("listitem")).toHaveLength(10));
  expect(within(log).getByText("r-25")).toBeTruthy();
  expect(within(pager).getByRole("button", { name: "Trang 3" })).toBeTruthy();

  await user.selectOptions(within(pager).getByRole("combobox", { name: "Mỗi trang" }), "50");
  await waitFor(() => expect(within(log).getAllByRole("listitem")).toHaveLength(25));
  expect((within(pager).getByRole("button", { name: "Sau" }) as HTMLButtonElement).disabled).toBe(
    true,
  );
});
