// @vitest-environment jsdom
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it } from "vitest";
import { useAuthStore } from "@/lib/http/auth-store";
import { DEMO_USERS, issueAccessToken, setRefreshSession, state } from "@/mocks/db";
import { renderApp, setupAppHarness } from "@/test/app-harness";
import type { ResalePayout } from "@/lib/finance/resale-payouts";

setupAppHarness();

beforeAll(async () => {
  await Promise.all([
    import("@/pages/admin/admin-layout"),
    import("@/pages/admin/resale-payouts-page"),
  ]);
});

const TIME = "2026-10-01T00:00:00.000Z";
let seq = 0;

function signIn(userId: string) {
  setRefreshSession(userId);
  useAuthStore.getState().setAccessToken(issueAccessToken(userId));
}

function seedPayout(patch: Partial<ResalePayout> = {}): ResalePayout {
  seq += 1;
  const id = `78000000-0000-4000-8000-${String(seq).padStart(12, "0")}`;
  const payout: ResalePayout = {
    id,
    escrow_id: `79000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
    resale_order_id: `7a000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
    listing_id: `7b000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
    payment_id: `7c000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
    seller_id: DEMO_USERS.user.id,
    seller_name: null,
    seller_email: null,
    event_id: null,
    event_title: null,
    reason: "EVENT_ENDED",
    gross_amount_vnd: "120000",
    platform_fee_rate: "0.0500",
    platform_fee_vnd: "6000",
    payout_amount_vnd: "114000",
    status: "PENDING_APPROVAL",
    hold_reason: null,
    held_from: null,
    reject_reason: null,
    unclaimed_resolution: null,
    resolution_note: null,
    bank: null,
    approved_at: null,
    paid_at: null,
    bank_reference: null,
    note: null,
    version: 1,
    created_at: TIME,
    ...patch,
  };
  state.finance.resalePayouts.set(id, payout);
  return payout;
}

function seedSellerAccount() {
  state.finance.sellerAccounts.set(DEMO_USERS.user.id, {
    user_id: DEMO_USERS.user.id,
    bank_code: "VCB",
    bank_name: "Vietcombank",
    account_holder_name: "NGUYEN VAN A",
    account_number_masked: "******6789",
    version: 1,
    full: "0123456789",
  });
}

describe("người bán resale", () => {
  it("chưa có tài khoản: cảnh báo, chuẩn hóa số có gạch ngang, rồi hiện bản che", async () => {
    seedPayout();
    signIn(DEMO_USERS.user.id);
    renderApp("/account/payouts");
    const user = userEvent.setup();
    expect(await screen.findByText(/chưa đăng ký tài khoản nhận tiền/)).toBeTruthy();
    expect(
      await screen.findByText(/chưa có tài khoản nhận tiền\. Thêm tài khoản ở trên/),
    ).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Lưu tài khoản" }));
    expect(await screen.findByText("Nhập tên ngân hàng")).toBeTruthy();
    expect(state.finance.sellerAccounts.size).toBe(0);

    await user.type(screen.getByLabelText("Mã ngân hàng"), "vcb");
    await user.type(screen.getByLabelText("Tên ngân hàng"), "Vietcombank");
    await user.type(screen.getByLabelText("Chủ tài khoản"), "NGUYEN VAN A");
    await user.type(screen.getByLabelText("Số tài khoản"), "0123-4567 89");
    await user.click(screen.getByRole("button", { name: "Lưu tài khoản" }));
    expect(await screen.findByText("******6789")).toBeTruthy();
    expect(state.finance.sellerAccounts.get(DEMO_USERS.user.id)?.full).toBe("0123456789");
  }, 20_000);

  it("danh sách khoản tiền: ẩn lý do nội bộ của Admin với người bán", async () => {
    seedSellerAccount();
    seedPayout({ status: "ON_HOLD", hold_reason: "Nghi ngờ gian lận", held_from: "APPROVED" });
    seedPayout({
      status: "REJECTED",
      reject_reason: "Vi phạm điều khoản",
      created_at: "2026-10-02T00:00:00.000Z",
    });
    signIn(DEMO_USERS.user.id);
    renderApp("/account/payouts");
    const list = await screen.findByRole("list", { name: "Khoản tiền bán vé" });
    expect(within(list).getByText("Đang tạm giữ")).toBeTruthy();
    expect(within(list).getByText("Bị từ chối")).toBeTruthy();
    expect(screen.queryByText(/Nghi ngờ gian lận/)).toBeNull();
    expect(screen.queryByText(/Vi phạm điều khoản/)).toBeNull();
  });
});

describe("Admin payout resale", () => {
  it("duyệt khi người bán chưa có tài khoản báo SELLER_ACCOUNT_REQUIRED, có tài khoản thì duyệt được", async () => {
    const payout = seedPayout();
    signIn(DEMO_USERS.admin.id);
    renderApp("/admin/resale-payouts");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Duyệt" }));
    await user.click(screen.getByRole("button", { name: "Xác nhận: Duyệt" }));
    expect(await screen.findByText(/chưa đăng ký tài khoản nhận tiền/)).toBeTruthy();
    expect(state.finance.resalePayouts.get(payout.id)?.status).toBe("PENDING_APPROVAL");

    seedSellerAccount();
    await user.click(screen.getByRole("button", { name: "Xác nhận: Duyệt" }));
    await waitFor(() =>
      expect(state.finance.resalePayouts.get(payout.id)?.status).toBe("APPROVED"),
    );
    expect(
      await screen.findByText("Đã duyệt, chờ chuyển khoản", { selector: "span" }),
    ).toBeTruthy();
  });

  it("tạm giữ cần lý do; tiếp tục đưa về trạng thái trước", async () => {
    const payout = seedPayout();
    signIn(DEMO_USERS.admin.id);
    renderApp("/admin/resale-payouts");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Tạm giữ" }));
    await user.click(screen.getByRole("button", { name: "Xác nhận: Tạm giữ" }));
    expect(await screen.findByText("Nhập lý do (ít nhất 3 ký tự)")).toBeTruthy();
    expect(state.finance.resalePayouts.get(payout.id)?.status).toBe("PENDING_APPROVAL");
    await user.type(screen.getByLabelText("Lý do"), "Kiểm tra giao dịch");
    await user.click(screen.getByRole("button", { name: "Xác nhận: Tạm giữ" }));
    await waitFor(() => expect(state.finance.resalePayouts.get(payout.id)?.status).toBe("ON_HOLD"));
    await user.click(await screen.findByRole("button", { name: "Tiếp tục xử lý" }));
    await user.click(screen.getByRole("button", { name: "Xác nhận: Tiếp tục xử lý" }));
    await waitFor(() =>
      expect(state.finance.resalePayouts.get(payout.id)?.status).toBe("PENDING_APPROVAL"),
    );
  });

  it("chi trả: xem số tài khoản, thiếu quỹ thì dẫn sang Đối soát, đủ quỹ thì thành công", async () => {
    seedSellerAccount();
    const payout = seedPayout({
      status: "APPROVED",
      bank: {
        bank_code: "VCB",
        bank_name: "Vietcombank",
        account_holder_name: "NGUYEN VAN A",
        account_number_last4: "6789",
      },
    });
    state.finance.resalePayouts.set(payout.id, { ...payout, account_full: "0123456789" });
    signIn(DEMO_USERS.admin.id);
    renderApp("/admin/resale-payouts");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Xem số tài khoản đầy đủ" }));
    expect(await screen.findByText("0123456789")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Xác nhận đã chuyển khoản" }));
    const submit = () => screen.getByRole("button", { name: "Xác nhận: Xác nhận đã chuyển khoản" });
    await user.click(submit());
    expect(await screen.findByText(/Mã giao dịch ngân hàng tối thiểu 3 ký tự/)).toBeTruthy();
    await user.type(screen.getByLabelText("Mã giao dịch ngân hàng"), "FT26340123");
    await user.click(submit());
    expect(await screen.findByText(/Quỹ sàn chưa đủ tiền để chi/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Sang Đối soát" }).getAttribute("href")).toBe(
      "/admin/reconciliation",
    );

    state.finance.settlements.push({
      id: "76000000-0000-4000-8000-0000000000aa",
      provider: "VNPAY",
      platform_account_id: "75000000-0000-4000-8000-000000000001",
      platform_account_snapshot: {},
      amount_vnd: "500000",
      fee_amount_vnd: "0",
      bank_reference: "VNP-X",
      period_start: null,
      period_end: TIME,
      note: null,
      recorded_by: DEMO_USERS.admin.id,
      created_at: TIME,
    });
    await user.click(submit());
    await waitFor(() => expect(state.finance.resalePayouts.get(payout.id)?.status).toBe("PAID"));
  });

  it("từ chối rồi xử lý quỹ: sung công cần lý do; trả lại cần tài khoản người bán", async () => {
    const rejected = seedPayout({ status: "REJECTED", reject_reason: "Gian lận" });
    signIn(DEMO_USERS.admin.id);
    renderApp("/admin/resale-payouts?resolution=UNRESOLVED");
    const user = userEvent.setup();
    const list = await screen.findByRole("list", { name: "Payout resale" });
    expect(within(list).getByText(/Lý do từ chối/)).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Duyệt trả lại người bán" }));
    await user.click(screen.getByRole("button", { name: "Xác nhận: Duyệt trả lại người bán" }));
    expect(await screen.findByText(/chưa đăng ký tài khoản nhận tiền/)).toBeTruthy();
    expect(state.finance.resalePayouts.get(rejected.id)?.unclaimed_resolution).toBeNull();

    await user.click(screen.getByRole("button", { name: "Sung công" }));
    await user.click(screen.getByRole("button", { name: "Xác nhận: Sung công" }));
    expect(await screen.findByText("Nhập lý do (ít nhất 3 ký tự)")).toBeTruthy();
    await user.type(screen.getByLabelText("Lý do"), "Theo điều khoản mục 7");
    await user.click(screen.getByRole("button", { name: "Xác nhận: Sung công" }));
    await waitFor(() =>
      expect(state.finance.resalePayouts.get(rejected.id)?.unclaimed_resolution).toBe("FORFEITED"),
    );
  });

  it("người không phải Admin không vào được trang", async () => {
    signIn(DEMO_USERS.user.id);
    renderApp("/admin/resale-payouts");
    expect(await screen.findByText(/Bạn không có quyền quản trị/)).toBeTruthy();
  });
});
