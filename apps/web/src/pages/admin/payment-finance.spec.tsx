// @vitest-environment jsdom
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeAll, describe, expect, it } from "vitest";
import { formatVnd } from "@/lib/catalog/format";
import { useAuthStore } from "@/lib/http/auth-store";
import {
  DEMO_USERS,
  issueAccessToken,
  setRefreshSession,
  state,
  type MockOrder,
  type MockReconciliationDiscrepancy,
  type MockReconciliationRun,
} from "@/mocks/db";
import { mockServer } from "@/mocks/node";
import { renderApp, setupAppHarness } from "@/test/app-harness";

setupAppHarness();

beforeAll(async () => {
  await Promise.all([
    import("@/pages/admin/admin-layout"),
    import("@/pages/admin/reconciliation-page"),
    import("@/pages/admin/gateway-reconciliation"),
    import("@/pages/admin/finance-page"),
    import("@/pages/admin/payouts-page"),
    import("@/pages/admin/refunds-page"),
  ]);
});

function signIn(userId: string) {
  setRefreshSession(userId);
  useAuthStore.getState().setAccessToken(issueAccessToken(userId));
}

function problemResponse(status: number, code: string, extra: object = {}) {
  return HttpResponse.json(
    { type: "about:blank", title: code, status, code, ...extra },
    { status, headers: { "Content-Type": "application/problem+json" } },
  );
}

const T = "2026-12-10T03:00:00.000Z";
const ORDER_A = "40000000-0000-4000-8000-00000000c001";
const ORDER_B = "40000000-0000-4000-8000-00000000c002";

function seedRun(over: Partial<MockReconciliationRun> = {}): MockReconciliationRun {
  const run: MockReconciliationRun = {
    id: "53000000-0000-4000-8000-0000000000a1",
    trigger: "SCHEDULED",
    status: "COMPLETED",
    run_at: T,
    finished_at: T,
    scanned: 12,
    matched: 9,
    mismatched: 3,
    applied: 1,
    errored: 0,
    requested_by: null,
    ...over,
  };
  state.reconciliation.runs.push(run);
  return run;
}

function seedDiscrepancy(
  runId: string,
  over: Partial<MockReconciliationDiscrepancy> = {},
): MockReconciliationDiscrepancy {
  const row: MockReconciliationDiscrepancy = {
    id: "54000000-0000-4000-8000-0000000000b1",
    run_id: runId,
    payment_id: "50000000-0000-4000-8000-0000000000b1",
    purpose: "ORDER",
    order_id: ORDER_A,
    resale_order_id: null,
    provider: "VNPAY",
    kind: "AMOUNT_MISMATCH",
    resolution: "OPEN",
    local_status: "PENDING",
    gateway_status: "SUCCESS",
    local_amount_vnd: "500000",
    gateway_amount_vnd: "450000",
    seen_count: 1,
    last_seen_at: T,
    created_at: T,
    ...over,
  };
  state.reconciliation.discrepancies.push(row);
  return row;
}

async function openGatewayTab(path = "/admin/reconciliation") {
  const user = userEvent.setup();
  renderApp(path);
  await user.click(
    await screen.findByRole("tab", { name: "Đối soát cổng thanh toán" }, { timeout: 4000 }),
  );
  return user;
}

describe("đối soát cổng thanh toán (payment #237)", () => {
  it("liệt kê các đợt và chênh lệch của đợt", async () => {
    const run = seedRun();
    seedDiscrepancy(run.id);
    signIn(DEMO_USERS.admin.id);
    const user = await openGatewayTab();
    const list = await screen.findByRole("list", { name: "Các đợt đối soát cổng" });
    expect(within(list).getByText(/Quét 12 · khớp 9 · lệch 3 · đã áp dụng 1 · lỗi 0/)).toBeTruthy();
    await user.click(within(list).getByRole("button", { name: "Xem chênh lệch" }));
    const rows = await screen.findByRole("list", { name: "Chênh lệch của đợt" });
    expect(within(rows).getByText(/Lệch số tiền · VNPAY/)).toBeTruthy();
    expect(within(rows).getByText(ORDER_A)).toBeTruthy();
    expect(within(rows).getByText(`Hệ thống ${formatVnd(500_000)}`)).toBeTruthy();
    expect(within(rows).getByText(`Cổng ${formatVnd(450_000)}`)).toBeTruthy();
    expect(within(rows).getByText("Cần xử lý tay")).toBeTruthy();
  });

  it("chưa có đợt nào thì báo trống", async () => {
    signIn(DEMO_USERS.admin.id);
    await openGatewayTab();
    expect(await screen.findByText("Chưa có đợt đối soát nào.")).toBeTruthy();
  });

  it("chạy đối soát: tạo đợt đang chạy, bấm tiếp khi đợt còn chạy thì báo đang có đợt chạy", async () => {
    signIn(DEMO_USERS.admin.id);
    const user = await openGatewayTab();
    await screen.findByText("Chưa có đợt đối soát nào.");
    await user.click(screen.getByRole("button", { name: "Chạy đối soát" }));
    expect(await screen.findByText(/Đã bắt đầu đối soát/)).toBeTruthy();
    expect(state.reconciliation.runs).toHaveLength(1);
    expect(state.reconciliation.runs[0]?.trigger).toBe("MANUAL");
    expect(state.reconciliation.runs[0]?.requested_by).toBe(DEMO_USERS.admin.id);
    // Danh sách tải lại sau khi chạy: đợt hiện ra và mock hoàn tất ở lần hỏi kế tiếp.
    await waitFor(() =>
      expect(screen.getByRole("list", { name: "Các đợt đối soát cổng" })).toBeTruthy(),
    );

    state.reconciliation.runs[0]!.status = "RUNNING";
    await user.click(screen.getByRole("button", { name: "Chạy đối soát" }));
    expect(
      await screen.findByText("Đang có một đợt đối soát chạy. Chờ đợt đó xong rồi thử lại."),
    ).toBeTruthy();
  });

  it("chạy quá sớm sau lần trước: báo rate limit kèm số giây chờ", async () => {
    mockServer.use(
      http.post("*/payment/v1/admin/payment-reconciliation/run", () =>
        problemResponse(429, "RECONCILIATION_RATE_LIMITED", { retry_after_seconds: 42 }),
      ),
    );
    signIn(DEMO_USERS.admin.id);
    const user = await openGatewayTab();
    await user.click(await screen.findByRole("button", { name: "Chạy đối soát" }));
    expect(await screen.findByText(/Thử lại sau khoảng 42 giây/)).toBeTruthy();
  });

  it("mock: lần chạy thứ hai ngay sau lần đầu bị 429 khi đợt trước đã xong", async () => {
    seedRun({ trigger: "MANUAL", run_at: new Date().toISOString() });
    signIn(DEMO_USERS.admin.id);
    const user = await openGatewayTab();
    await user.click(await screen.findByRole("button", { name: "Chạy đối soát" }));
    expect(
      await screen.findByText(/Vừa chạy đối soát xong. Thử lại sau khoảng \d+ giây/),
    ).toBeTruthy();
  });

  it("Admin có tenant bị 403: báo chỉ Admin toàn sàn mới chạy được", async () => {
    mockServer.use(
      http.post("*/payment/v1/admin/payment-reconciliation/run", () =>
        problemResponse(403, "FORBIDDEN"),
      ),
    );
    signIn(DEMO_USERS.admin.id);
    const user = await openGatewayTab();
    await user.click(await screen.findByRole("button", { name: "Chạy đối soát" }));
    expect(await screen.findByText(/Chỉ Admin toàn sàn mới chạy được/)).toBeTruthy();
  });

  it("lỗi tải danh sách các đợt hiện thông báo và nút thử lại", async () => {
    mockServer.use(
      http.get(
        "*/payment/v1/admin/payment-reconciliation/runs",
        () => new HttpResponse(null, { status: 500 }),
      ),
    );
    signIn(DEMO_USERS.admin.id);
    await openGatewayTab();
    expect(await screen.findByText("Lỗi: chưa tải được các đợt đối soát.")).toBeTruthy();
  });
});

describe("chênh lệch tài chính và ghi nhận tiền về có phí (finance #238)", () => {
  const discrepancy = (n: number) => ({
    id: `55000000-0000-4000-8000-00000000000${n}`,
    kind: "REFUND_AMOUNT_MISMATCH" as const,
    resource_type: "order",
    resource_id: `40000000-0000-4000-8000-00000000d00${n}`,
    expected_vnd: "500000",
    received_vnd: "450000",
    details: {},
    created_at: T,
  });

  it("tab Chênh lệch liệt kê từ GET /v1/admin/finance/discrepancies", async () => {
    state.finance.discrepancies.push(discrepancy(1));
    signIn(DEMO_USERS.admin.id);
    const user = userEvent.setup();
    renderApp("/admin/reconciliation");
    await user.click(await screen.findByRole("tab", { name: "Chênh lệch" }, { timeout: 4000 }));
    const list = await screen.findByRole("list", { name: "Chênh lệch tài chính" });
    expect(within(list).getByText("Hoàn tiền không khớp số tiền đơn")).toBeTruthy();
    expect(within(list).getByText(`Kỳ vọng ${formatVnd(500_000)}`)).toBeTruthy();
    expect(within(list).getByText(`Nhận được ${formatVnd(450_000)}`)).toBeTruthy();
  });

  it("tab Chênh lệch: danh sách rỗng và INVALID_CURSOR có thông báo riêng", async () => {
    signIn(DEMO_USERS.admin.id);
    const user = userEvent.setup();
    renderApp("/admin/reconciliation");
    await user.click(await screen.findByRole("tab", { name: "Chênh lệch" }, { timeout: 4000 }));
    expect(await screen.findByText("Không có chênh lệch sổ cái nào.")).toBeTruthy();
    expect(await screen.findByText("Không có chênh lệch nào với cổng đang mở.")).toBeTruthy();
  });

  const uuid = (prefix: string, n: number) =>
    `${prefix}-0000-4000-8000-${String(n).padStart(12, "0")}`;

  async function openDiscrepancyTab() {
    signIn(DEMO_USERS.admin.id);
    const user = userEvent.setup();
    renderApp("/admin/reconciliation");
    await user.click(await screen.findByRole("tab", { name: "Chênh lệch" }, { timeout: 4000 }));
    return user;
  }

  it("tab Chênh lệch: gom chênh lệch cổng còn mở của mọi đợt, loại trùng và bỏ cái đã áp dụng", async () => {
    const first = seedRun({ id: uuid("53000000", 1) });
    // Đợt bị hủy giữa chừng: bộ đếm còn 0 nhưng vẫn có thể đã ghi chênh lệch.
    const aborted = seedRun({ id: uuid("53000000", 2), status: "ABORTED", mismatched: 0 });
    const clean = seedRun({ id: uuid("53000000", 3), mismatched: 0 });
    const later = seedRun({ id: uuid("53000000", 4) });
    seedDiscrepancy(first.id, { id: uuid("54000000", 1) });
    seedDiscrepancy(first.id, {
      id: uuid("54000000", 2),
      payment_id: uuid("50000000", 2),
      order_id: ORDER_B,
      kind: "STATUS_MISMATCH",
      resolution: "APPLIED",
    });
    seedDiscrepancy(aborted.id, {
      id: uuid("54000000", 3),
      payment_id: uuid("50000000", 3),
      kind: "GATEWAY_ATTENTION",
      gateway_amount_vnd: null,
    });
    // Cùng giao dịch + loại lệch xuất hiện lại ở đợt sau: chỉ tính một lần.
    seedDiscrepancy(later.id, { id: uuid("54000000", 4) });
    seedDiscrepancy(later.id, {
      id: uuid("54000000", 5),
      payment_id: uuid("50000000", 5),
      kind: "NOT_FOUND_AT_GATEWAY",
      gateway_amount_vnd: null,
    });
    const fetched: string[] = [];
    mockServer.events.on("request:start", ({ request }) => {
      const id = /runs\/([^/]+)\/discrepancies/.exec(request.url)?.[1];
      if (id) fetched.push(id);
    });
    await openDiscrepancyTab();
    const list = await screen.findByRole("list", { name: "Chênh lệch cổng thanh toán" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(3);
    expect(within(list).getByText(/Lệch số tiền · VNPAY/)).toBeTruthy();
    expect(within(list).getByText(/Cổng cần chú ý · VNPAY/)).toBeTruthy();
    expect(within(list).getByText(/Cổng không có giao dịch · VNPAY/)).toBeTruthy();
    expect(within(list).queryByText(/Lệch trạng thái/)).toBeNull();
    expect(fetched).not.toContain(clean.id);
  });

  it("tab Chênh lệch: đi hết các trang đợt nên thấy chênh lệch của đợt cũ", async () => {
    const oldest = seedRun({ id: uuid("53000000", 1) });
    for (let i = 2; i <= 105; i += 1) seedRun({ id: uuid("53000000", i), mismatched: 0 });
    seedDiscrepancy(oldest.id);
    await openDiscrepancyTab();
    const list = await screen.findByRole("list", { name: "Chênh lệch cổng thanh toán" });
    expect(within(list).getByText(ORDER_A)).toBeTruthy();
  });

  it("tab Chênh lệch: lỗi tải chi tiết đợt thì báo lỗi, không báo là hết chênh lệch", async () => {
    seedRun();
    mockServer.use(
      http.get("*/payment/v1/admin/payment-reconciliation/runs/:id/discrepancies", () =>
        problemResponse(503, "SERVICE_UNAVAILABLE"),
      ),
    );
    await openDiscrepancyTab();
    expect(
      await screen.findByText(/chưa tải được chênh lệch với cổng/, {}, { timeout: 15_000 }),
    ).toBeTruthy();
    expect(screen.queryByText("Không có chênh lệch nào với cổng đang mở.")).toBeNull();
  }, 20_000);

  it("tab Chênh lệch: server báo INVALID_CURSOR thì hiện thông báo tiếng Việt", async () => {
    mockServer.use(
      http.get("*/finance/v1/admin/finance/discrepancies", () =>
        problemResponse(400, "INVALID_CURSOR"),
      ),
    );
    signIn(DEMO_USERS.admin.id);
    const user = userEvent.setup();
    renderApp("/admin/reconciliation");
    await user.click(await screen.findByRole("tab", { name: "Chênh lệch" }, { timeout: 4000 }));
    expect(await screen.findByText(/Trang dữ liệu đã hết hạn hoặc không hợp lệ/)).toBeTruthy();
  });

  async function configurePlatformAccount() {
    state.finance.platformAccount = {
      id: "75000000-0000-4000-8000-000000000001",
      gateway_provider: "VNPAY",
      bank_code: "TCB",
      bank_name: "Techcombank",
      branch_name: null,
      account_holder_name: "CONG TY VENTIX",
      account_number_masked: "*******5566",
      account_number_last4: "5566",
      tax_code: null,
      note: null,
      updated_by: DEMO_USERS.admin.id,
      created_at: T,
      updated_at: T,
      version: 1,
    } as unknown as NonNullable<typeof state.finance.platformAccount>;
  }

  it("ghi nhận tiền về kèm phí cổng: gửi fee_amount_vnd, lịch sử hiện phí; phí sai bị chặn", async () => {
    await configurePlatformAccount();
    signIn(DEMO_USERS.admin.id);
    const user = userEvent.setup();
    renderApp("/admin/reconciliation");
    await user.type(
      await screen.findByLabelText("Số tiền (VND)", {}, { timeout: 4000 }),
      "5000000",
    );
    await user.type(screen.getByLabelText("Mã giao dịch ngân hàng"), "VNP-0613");
    await user.type(screen.getByLabelText("Cuối kỳ đối soát"), "2026-11-30");

    await user.type(screen.getByLabelText("Phí cổng thanh toán (VND)"), "-5");
    await user.click(screen.getByRole("button", { name: "Ghi nhận tiền đã về" }));
    expect(await screen.findByText("Phí cổng là số nguyên VND, từ 0 trở lên")).toBeTruthy();
    expect(state.finance.settlements).toHaveLength(0);

    await user.clear(screen.getByLabelText("Phí cổng thanh toán (VND)"));
    await user.type(screen.getByLabelText("Phí cổng thanh toán (VND)"), "55000");
    await user.click(screen.getByRole("button", { name: "Ghi nhận tiền đã về" }));
    const list = await screen.findByRole("list", { name: "Các đợt đối soát" });
    expect(within(list).getByText(/phí cổng 55\.000/)).toBeTruthy();
    expect(state.finance.settlements[0]?.fee_amount_vnd).toBe("55000");
  }, 20_000);

  it("tổng quan tài chính hiện phải thu theo từng cổng và chi phí cổng", async () => {
    await configurePlatformAccount();
    const order: MockOrder = {
      id: ORDER_B,
      user_id: DEMO_USERS.user.id,
      event_id: "30000000-0000-4000-8000-000000000004",
      seat_ids: [],
      ga_items: [],
      merch_items: [],
      status: "CONFIRMED",
      ticket_amount_vnd: 2_000_000,
      merch_amount_vnd: 0,
      total_amount_vnd: 2_000_000,
      expires_at: T,
    };
    state.orders.set(order.id, order);
    state.finance.settlements.push({
      id: "76000000-0000-4000-8000-000000000009",
      provider: "VNPAY",
      platform_account_id: "75000000-0000-4000-8000-000000000001",
      platform_account_snapshot: {},
      amount_vnd: "1000000",
      fee_amount_vnd: "20000",
      bank_reference: "VNP-9",
      period_start: null,
      period_end: T,
      note: null,
      recorded_by: DEMO_USERS.admin.id,
      created_at: T,
    });
    signIn(DEMO_USERS.admin.id);
    renderApp("/admin/finance");
    const byProvider = await screen.findByRole(
      "list",
      { name: "Phải thu theo cổng thanh toán" },
      { timeout: 4000 },
    );
    // 2.000.000 đã xác nhận trừ (1.000.000 đã về + 20.000 phí) = 980.000 còn phải thu từ VNPAY.
    expect(within(byProvider).getByText("Cổng VNPAY")).toBeTruthy();
    expect(within(byProvider).getByText(formatVnd(980_000))).toBeTruthy();
    const tiles = screen.getByRole("list", { name: "Số dư sổ cái" });
    expect(within(tiles).getByText("Chi phí cổng thanh toán")).toBeTruthy();
    expect(within(tiles).getByText(formatVnd(20_000))).toBeTruthy();
  });

  it("danh sách quyết toán của Admin hiện tên sự kiện", async () => {
    const id = "72000000-0000-4000-8000-0000000000f1";
    state.finance.payouts.set(id, {
      id,
      organizer_id: "10000000-0000-4000-8000-000000000001",
      event_id: "30000000-0000-4000-8000-000000000004",
      event_title: "Đêm nhạc Quyết Toán",
      status: "PENDING_APPROVAL",
      payout_amount_vnd: "900000",
      record_count: 3,
      bank_snapshot: { account_holder_name: "CONG TY ANH SAO" },
      created_at: T,
      full: "0011",
    } as unknown as NonNullable<ReturnType<typeof state.finance.payouts.get>>);
    signIn(DEMO_USERS.admin.id);
    renderApp("/admin/payouts");
    const list = await screen.findByRole("list", { name: "Các đợt quyết toán" }, { timeout: 4000 });
    expect(within(list).getByText("Đêm nhạc Quyết Toán")).toBeTruthy();
    expect(within(list).getByText(/CONG TY ANH SAO/)).toBeTruthy();
  });
});

describe("hoàn tiền (payment #237)", () => {
  const refund = (n: number, over: object = {}) => ({
    id: `52000000-0000-4000-8000-00000000000${n}`,
    payment_id: `50000000-0000-4000-8000-00000000000${n}`,
    purpose: "ORDER" as const,
    order_id: n === 1 ? ORDER_A : ORDER_B,
    resale_order_id: null,
    batch_id: null,
    amount_vnd: "100000",
    reason: `Lý do ${n}`,
    status: "NEEDS_MANUAL" as const,
    attempts: 5,
    next_attempt_at: null,
    last_error: null,
    provider_refund_id: null,
    created_at: `2026-12-0${n}T00:00:00.000Z`,
    updated_at: `2026-12-0${n}T00:00:00.000Z`,
    ...over,
  });

  it("hiện mã đơn / đơn resale, mới nhất trước, lọc theo mã đơn", async () => {
    state.refunds.push(
      refund(1),
      refund(2),
      refund(3, {
        purpose: "RESALE",
        order_id: null,
        resale_order_id: "60000000-0000-4000-8000-000000000003",
      }),
    );
    signIn(DEMO_USERS.admin.id);
    const user = userEvent.setup();
    renderApp("/admin/refunds");
    const region = await screen.findByRole(
      "region",
      { name: "Các khoản hoàn tiền" },
      { timeout: 4000 },
    );
    const list = await within(region).findByRole("list", { name: "Các khoản hoàn tiền" });
    const reasons = within(list)
      .getAllByRole("listitem")
      .map((li) => li.textContent ?? "");
    // Server trả mới nhất trước: 3, 2, 1.
    expect(reasons[0]).toContain("Lý do 3");
    expect(reasons[0]).toContain("Đơn resale");
    expect(reasons[0]).toContain("60000000-0000-4000-8000-000000000003");
    expect(reasons[2]).toContain(ORDER_A);

    await user.type(within(region).getByLabelText("Lọc theo mã đơn"), "khong-phai-uuid");
    expect(within(region).getByText("Mã đơn có dạng UUID (36 ký tự)")).toBeTruthy();
    await user.clear(within(region).getByLabelText("Lọc theo mã đơn"));
    await user.type(within(region).getByLabelText("Lọc theo mã đơn"), ORDER_B);
    await waitFor(() => {
      const items = within(
        screen.getByRole("region", { name: "Các khoản hoàn tiền" }),
      ).getAllByRole("listitem");
      expect(items).toHaveLength(1);
      expect(items[0]?.textContent).toContain("Lý do 2");
    });
  });
});
