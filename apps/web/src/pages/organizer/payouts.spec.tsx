// @vitest-environment jsdom
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it } from "vitest";
import { formatVnd } from "@/lib/catalog/format";
import { useAuthStore } from "@/lib/http/auth-store";
import {
  DEMO_ORGANIZER_ID,
  DEMO_USERS,
  issueAccessToken,
  setRefreshSession,
  splitVat,
  state,
  type MockOrder,
} from "@/mocks/db";
import { seedEvents } from "@/mocks/seed";
import { renderApp, setupAppHarness } from "@/test/app-harness";

setupAppHarness();

beforeAll(async () => {
  await Promise.all([
    import("@/pages/organizer/organizer-layout"),
    import("@/pages/organizer/payouts-page"),
    import("@/pages/organizer/payout-detail-page"),
    import("@/pages/admin/admin-layout"),
    import("@/pages/admin/payouts-page"),
    import("@/pages/admin/finance-page"),
    import("@/pages/admin/reconciliation-page"),
  ]);
});

/** Đổi tài khoản giữa chừng: đặt cả phiên refresh lẫn access token đang giữ trong bộ nhớ. */
function signIn(userId: string) {
  setRefreshSession(userId);
  useAuthStore.getState().setAccessToken(issueAccessToken(userId));
}

const TIME = "2026-10-01T00:00:00.000Z";

/** Sự kiện seed đã công khai và đã kết thúc, có một đơn 1.000.000đ đã thanh toán. */
function seedEndedEventWithOrder() {
  const event = seedEvents.find((e) => e.title === "Hòa nhạc Giao hưởng Mùa Xuân");
  if (!event) throw new Error("Seed thiếu sự kiện");
  const { id, organizer_id, venue_id, title, start_at } = event;
  state.organizer.events.set(id, {
    version: 0,
    created_at: TIME,
    updated_at: TIME,
    id,
    organizer_id,
    venue_id,
    title,
    start_at,
    end_at: "2026-10-02T00:00:00.000Z",
    status: "PUBLISHED",
    description: "",
    banner_key: null,
    banner_url: null,
    thumbnail_url: null,
  });
  const order: MockOrder = {
    id: "40000000-0000-4000-8000-00000000f001",
    user_id: DEMO_USERS.user.id,
    event_id: id,
    seat_ids: [],
    ga_items: [],
    merch_items: [],
    status: "CONFIRMED",
    ticket_amount_vnd: 1_000_000,
    merch_amount_vnd: 0,
    total_amount_vnd: 1_000_000,
    expires_at: TIME,
  };
  state.orders.set(order.id, order);
  return { event, order };
}

const net = Number(splitVat(1_000_000).net);
const share = net - Math.round(net * 0.05);

async function addDefaultAccount(user: ReturnType<typeof userEvent.setup>, number: string) {
  const panel = await screen.findByRole(
    "region",
    { name: "Tài khoản nhận tiền mặc định" },
    { timeout: 4000 },
  );
  await within(panel).findByLabelText("Mã ngân hàng", {}, { timeout: 4000 });
  await user.type(within(panel).getByLabelText("Mã ngân hàng"), "VCB");
  await user.type(within(panel).getByLabelText("Tên ngân hàng"), "Vietcombank");
  await user.type(within(panel).getByLabelText("Chủ tài khoản"), "CONG TY ANH SAO");
  await user.type(within(panel).getByLabelText("Số tài khoản"), number);
  await user.click(within(panel).getByRole("button", { name: "Lưu tài khoản mặc định" }));
  return panel;
}

describe("quyết toán", () => {
  it("ban tổ chức: tài khoản sai bị chặn trên form; có tài khoản thì gửi yêu cầu quyết toán", async () => {
    seedEndedEventWithOrder();
    signIn(DEMO_USERS.organizer.id);
    renderApp("/organizer/payouts");
    const user = userEvent.setup();

    const panel = await addDefaultAccount(user, "12ab");
    expect(within(panel).getByText("Số tài khoản gồm 6–34 chữ hoặc số")).toBeTruthy();
    await user.clear(within(panel).getByLabelText("Số tài khoản"));
    await user.type(within(panel).getByLabelText("Số tài khoản"), "0011002233445");
    await user.click(within(panel).getByRole("button", { name: "Lưu tài khoản mặc định" }));
    expect(await within(panel).findByText("*********3445")).toBeTruthy();

    const summary = await screen.findByRole("region", { name: "Doanh thu chưa quyết toán" });
    await within(summary).findByText(formatVnd(share));
    await user.click(within(summary).getByRole("button", { name: "Gửi yêu cầu quyết toán" }));

    const history = await screen.findByRole("list", { name: "Các đợt quyết toán" });
    expect(within(history).getByText("Chờ duyệt")).toBeTruthy();
    expect(within(history).getByText(formatVnd(share))).toBeTruthy();
    await waitFor(() =>
      expect(within(summary).getByText(/Đã có một yêu cầu quyết toán đang xử lý/)).toBeTruthy(),
    );
  }, 20_000);

  it("admin: duyệt, xem số tài khoản đầy đủ, xác nhận chuyển khoản phải có mã giao dịch", async () => {
    seedEndedEventWithOrder();
    // Ban tổ chức đã có tài khoản và yêu cầu quyết toán.
    signIn(DEMO_USERS.organizer.id);
    const organizer = renderApp("/organizer/payouts");
    const user = userEvent.setup();
    await addDefaultAccount(user, "0011002233445");
    const summary = await screen.findByRole("region", { name: "Doanh thu chưa quyết toán" });
    await user.click(
      await within(summary).findByRole("button", { name: "Gửi yêu cầu quyết toán" }),
    );
    await screen.findByRole("list", { name: "Các đợt quyết toán" });
    organizer.unmount();
    const payoutId = [...state.finance.payouts.keys()][0];

    signIn(DEMO_USERS.admin.id);
    renderApp(`/admin/payouts/${payoutId}`);
    await user.click(await screen.findByRole("button", { name: "Duyệt" }, { timeout: 4000 }));
    // Nút chọn thao tác và nút xác nhận cùng tên: bấm nút xác nhận (cuối).
    await user.click(screen.getAllByRole("button", { name: "Duyệt" }).at(-1) as HTMLElement);
    await screen.findByRole("button", { name: "Xác nhận đã chuyển khoản" });

    await user.click(screen.getByRole("button", { name: "Xem số tài khoản đầy đủ" }));
    expect(await screen.findByText("0011002233445")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Xác nhận đã chuyển khoản" }));
    const submit = screen
      .getAllByRole("button", { name: "Xác nhận đã chuyển khoản" })
      .at(-1) as HTMLElement;
    await user.click(submit);
    expect(await screen.findByText("Nhập mã giao dịch ngân hàng")).toBeTruthy();
    await user.type(screen.getByLabelText("Mã giao dịch ngân hàng"), "FT26339000123");
    await user.click(submit);
    // Quỹ sàn chưa có tiền cổng thanh toán về: báo lỗi và dẫn sang Đối soát.
    expect(await screen.findByText(/Quỹ sàn chưa đủ tiền để chi/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Sang Đối soát" }).getAttribute("href")).toBe(
      "/admin/reconciliation",
    );
    expect(state.finance.payouts.get(payoutId ?? "")?.status).toBe("APPROVED");

    state.finance.settlements.push({
      id: "76000000-0000-4000-8000-000000000001",
      provider: "VNPAY",
      platform_account_id: "75000000-0000-4000-8000-000000000001",
      platform_account_snapshot: {},
      amount_vnd: "5000000",
      fee_amount_vnd: "0",
      bank_reference: "VNP-1",
      period_start: null,
      period_end: TIME,
      note: null,
      recorded_by: DEMO_USERS.admin.id,
      created_at: TIME,
    });
    await user.click(submit);
    await waitFor(() => expect(state.finance.payouts.get(payoutId ?? "")?.status).toBe("PAID"));
    expect((await screen.findAllByText("Đã chuyển khoản")).length).toBeGreaterThan(0);
  }, 20_000);

  it("admin: cấu hình tài khoản sàn rồi ghi nhận tiền cổng thanh toán về", async () => {
    signIn(DEMO_USERS.admin.id);
    const finance = renderApp("/admin/finance");
    const user = userEvent.setup();
    const panel = await screen.findByRole(
      "region",
      { name: "Tài khoản ngân hàng của sàn" },
      { timeout: 4000 },
    );
    await user.type(
      await within(panel).findByLabelText("Mã ngân hàng", {}, { timeout: 4000 }),
      "TCB",
    );
    await user.type(within(panel).getByLabelText("Tên ngân hàng"), "Techcombank");
    await user.type(within(panel).getByLabelText("Chủ tài khoản"), "CONG TY VENTIX");
    await user.type(within(panel).getByLabelText("Số tài khoản"), "19033445566");
    await user.click(within(panel).getByRole("button", { name: "Lưu tài khoản sàn" }));
    expect(await within(panel).findByText("*******5566")).toBeTruthy();
    finance.unmount();

    renderApp("/admin/reconciliation");
    await user.type(
      await screen.findByLabelText("Số tiền (VND)", {}, { timeout: 4000 }),
      "5000000",
    );
    await user.type(screen.getByLabelText("Mã giao dịch ngân hàng"), "VNP-0612");
    await user.type(screen.getByLabelText("Cuối kỳ đối soát"), "2026-11-30");
    await user.click(screen.getByRole("button", { name: "Ghi nhận tiền đã về" }));
    const list = await screen.findByRole("list", { name: "Các đợt đối soát" });
    expect(within(list).getByText(formatVnd(5_000_000))).toBeTruthy();
  }, 20_000);

  it("admin: lập quyết toán sớm (trước hết thời gian chờ) bắt buộc ghi lý do", async () => {
    const { event } = seedEndedEventWithOrder();
    signIn(DEMO_USERS.organizer.id);
    const organizer = renderApp("/organizer/payouts");
    const user = userEvent.setup();
    await addDefaultAccount(user, "0011002233445");
    await screen.findAllByText("*********3445");
    organizer.unmount();

    signIn(DEMO_USERS.admin.id);
    renderApp("/admin/finance");
    const table = await screen.findByRole(
      "table",
      { name: "Đối soát theo sự kiện" },
      { timeout: 4000 },
    );
    await user.click(within(table).getByRole("button", { name: "Lập quyết toán" }));
    const form = screen.getByRole("form", { name: `Lập quyết toán cho ${event.title}` });
    await user.click(within(form).getByRole("checkbox"));
    await user.click(within(form).getByRole("button", { name: "Lập quyết toán" }));
    expect(within(form).getByText("Ghi rõ lý do lập sớm (ít nhất 3 ký tự)")).toBeTruthy();
    expect(state.finance.payouts.size).toBe(0);
    await user.type(
      within(form).getByLabelText("Lý do lập sớm"),
      "Đã đối chiếu, không còn khiếu nại",
    );
    await user.click(within(form).getByRole("button", { name: "Lập quyết toán" }));
    await waitFor(() => expect(state.finance.payouts.size).toBe(1));
    expect(await within(table).findByText("Chờ duyệt")).toBeTruthy();
  }, 20_000);

  it("ban tổ chức thấy công nợ thu hồi và lọc lịch sử theo trạng thái", async () => {
    state.finance.clawbacks.push({
      id: "77000000-0000-4000-8000-000000000001",
      organizer_id: DEMO_ORGANIZER_ID,
      event_id: "30000000-0000-4000-8000-000000000003",
      order_id: "40000000-0000-4000-8000-00000000f001",
      payout_id: "72000000-0000-4000-8000-000000000009",
      refund_id: "52000000-0000-4000-8000-000000000009",
      amount_vnd: "300000",
      settled_vnd: "0",
      reserved_vnd: "0",
      outstanding_vnd: "300000",
      available_to_settle_vnd: "300000",
      platform_fee_reversed_vnd: "0",
      status: "OPEN",
      created_at: TIME,
      updated_at: TIME,
      version: 1,
    });
    signIn(DEMO_USERS.organizer.id);
    renderApp("/organizer/payouts");
    const list = await screen.findByRole("list", { name: "Công nợ thu hồi" }, { timeout: 4000 });
    expect(within(list).getByText(`Còn nợ ${formatVnd(300_000)}`)).toBeTruthy();
    const user = userEvent.setup();
    await user.selectOptions(screen.getByRole("combobox", { name: "Trạng thái" }), "PAID");
    expect(await screen.findByText("Chưa có đợt quyết toán nào.")).toBeTruthy();
  });
});
