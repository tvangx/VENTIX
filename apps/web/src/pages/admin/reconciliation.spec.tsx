// @vitest-environment jsdom
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeAll, describe, expect, it } from "vitest";
import { useAuthStore } from "@/lib/http/auth-store";
import { DEMO_USERS, issueAccessToken, state } from "@/mocks/db";
import { mockServer } from "@/mocks/node";
import { mockService, problem } from "@/mocks/handlers/typed";
import { SERVICE_PREFIX, type FinancePaths } from "@/lib/api";
import { renderApp, setupAppHarness } from "@/test/app-harness";
import { parseVndInput, periodEndIso, todayInVietnam } from "./reconciliation-page";

setupAppHarness();

const finance = mockService<FinancePaths>(SERVICE_PREFIX.finance);

beforeAll(async () => {
  await Promise.all([
    import("@/pages/admin/admin-layout"),
    import("@/pages/admin/reconciliation-page"),
  ]);
});

function asAdmin(path = "/admin/reconciliation") {
  useAuthStore.getState().setAccessToken(issueAccessToken(DEMO_USERS.admin.id));
  return renderApp(path);
}

const TIME = "2026-10-01T00:00:00.000Z";

function configurePlatformAccount() {
  state.finance.platformAccount = {
    id: "75000000-0000-4000-8000-000000000001",
    bank_code: "TCB",
    bank_name: "Techcombank",
    account_holder_name: "CONG TY VENTIX",
    account_number_masked: "*******5566",
    version: 1,
  } as NonNullable<typeof state.finance.platformAccount>;
}

function seedSettlements(count: number) {
  for (let i = 1; i <= count; i += 1) {
    state.finance.settlements.push({
      id: `76000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      provider: "VNPAY",
      platform_account_id: "75000000-0000-4000-8000-000000000001",
      platform_account_snapshot: {},
      amount_vnd: "1000",
      fee_amount_vnd: "0",
      bank_reference: `REF-${String(i).padStart(3, "0")}`,
      period_start: null,
      period_end: TIME,
      note: null,
      recorded_by: DEMO_USERS.admin.id,
      created_at: TIME,
    });
  }
}

describe("periodEndIso", () => {
  const NOW = new Date("2026-12-11T13:30:00.000Z"); // 20:30 giờ VN, ngày 11/12

  it("ngày đã qua thì lấy hết ngày đó theo giờ VN", () => {
    expect(periodEndIso("2026-12-10", NOW)).toBe("2026-12-10T16:59:59.000Z");
  });

  it("chọn hôm nay thì không vượt quá hiện tại (finance từ chối period_end ở tương lai)", () => {
    const iso = periodEndIso("2026-12-11", NOW);
    expect(new Date(iso).getTime()).toBeLessThan(NOW.getTime());
    expect(new Date(iso).getTime()).toBeGreaterThan(NOW.getTime() - 5 * 60_000);
  });

  it("todayInVietnam lấy ngày theo giờ VN, không phải UTC", () => {
    expect(todayInVietnam(new Date("2026-12-11T18:00:00.000Z"))).toBe("2026-12-12");
    expect(todayInVietnam(new Date("2026-12-11T13:30:00.000Z"))).toBe("2026-12-11");
  });
});

describe("parseVndInput", () => {
  it("nhận chữ số và khoảng trắng, từ chối dấu . , và số không hợp lệ", () => {
    expect(parseVndInput("5000000")).toBe("5000000");
    expect(parseVndInput(" 5 000 000 ")).toBe("5000000");
    expect(parseVndInput("1,5")).toBeNull();
    expect(parseVndInput("1.500.000")).toBeNull();
    expect(parseVndInput("0")).toBeNull();
    expect(parseVndInput("-5")).toBeNull();
    expect(parseVndInput("")).toBeNull();
  });
});

describe("trang Đối soát", () => {
  it("lỗi tải danh sách không bị hiểu thành 'chưa có đợt đối soát'", async () => {
    mockServer.use(
      finance.get("/v1/admin/finance/settlements", () =>
        problem(503, "SERVICE_UNAVAILABLE", "Dịch vụ tạm ngưng"),
      ),
      finance.get("/v1/admin/finance/clawbacks", () => problem(403, "FORBIDDEN", "Cần quyền")),
    );
    asAdmin();
    expect(await screen.findByText(/chưa tải được danh sách đợt đối soát/)).toBeTruthy();
    expect(await screen.findByText(/chưa tải được danh sách công nợ/)).toBeTruthy();
    expect(screen.queryByText("Chưa có đợt đối soát nào.")).toBeNull();
    expect(screen.queryByText("Không có công nợ nào.")).toBeNull();
  });

  it("phân trang các đợt: trang sau có phần còn lại, quay lại được trang trước", async () => {
    configurePlatformAccount();
    seedSettlements(55);
    const user = userEvent.setup();
    asAdmin();
    const list = await screen.findByRole("list", { name: "Các đợt đối soát" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(50);
    const rows = () =>
      within(screen.getByRole("list", { name: "Các đợt đối soát" })).getAllByRole("listitem");
    await user.click(screen.getByRole("button", { name: "Trang sau" }));
    await waitFor(() => expect(rows()).toHaveLength(5));
    await user.click(screen.getByRole("button", { name: "Trang trước" }));
    await waitFor(() => expect(rows()).toHaveLength(50));
  });

  it("checklist: chưa có tài khoản sàn thì link sang Tài chính; có công nợ thì điền sẵn tối đa", async () => {
    state.finance.providerReceivable = 2_500_000;
    const user = userEvent.setup();
    asAdmin();
    const checklist = await screen.findByRole("list", { name: "Điều kiện ghi nhận tiền về" });
    expect(
      within(checklist)
        .getByRole("link", { name: "Cấu hình ở mục Tài chính" })
        .getAttribute("href"),
    ).toBe("/admin/finance");
    await user.click(await screen.findByRole("button", { name: /Điền tối đa/ }));
    // Ô tiền hiện dấu chấm ngăn nghìn; giá trị gửi đi vẫn là chữ số liền.
    expect((screen.getByLabelText("Số tiền (VND)") as HTMLInputElement).value).toBe("2.500.000");
  });

  it("form: từ chối '1,5' và mã giao dịch dưới 3 ký tự, không gọi API", async () => {
    configurePlatformAccount();
    const user = userEvent.setup();
    asAdmin();
    await user.type(await screen.findByLabelText("Số tiền (VND)"), "1,5");
    await user.type(screen.getByLabelText("Mã giao dịch ngân hàng"), "ab");
    await user.type(screen.getByLabelText("Cuối kỳ đối soát"), "2026-11-30");
    await user.click(screen.getByRole("button", { name: "Ghi nhận tiền đã về" }));
    expect(await screen.findByText(/không dùng dấu/)).toBeTruthy();
    expect(screen.getByText("Mã giao dịch ngân hàng tối thiểu 3 ký tự")).toBeTruthy();
    expect(state.finance.settlements).toHaveLength(0);
  });

  it("báo rõ khi vượt công nợ phải thu và khi trùng mã giao dịch", async () => {
    configurePlatformAccount();
    state.finance.providerReceivable = 1_000_000;
    const user = userEvent.setup();
    asAdmin();
    const amount = await screen.findByLabelText("Số tiền (VND)");
    await user.type(amount, "2000000");
    await user.type(screen.getByLabelText("Mã giao dịch ngân hàng"), "VNP-1");
    await user.type(screen.getByLabelText("Cuối kỳ đối soát"), "2026-11-30");
    await user.click(screen.getByRole("button", { name: "Ghi nhận tiền đã về" }));
    expect(await screen.findByText(/vượt quá khoản cổng thanh toán còn phải chuyển/)).toBeTruthy();

    await user.clear(amount);
    await user.type(amount, "600000");
    await user.click(screen.getByRole("button", { name: "Ghi nhận tiền đã về" }));
    await waitFor(() => expect(state.finance.settlements).toHaveLength(1));

    await user.type(screen.getByLabelText("Số tiền (VND)"), "100000");
    await user.type(screen.getByLabelText("Mã giao dịch ngân hàng"), "VNP-1");
    await user.click(screen.getByRole("button", { name: "Ghi nhận tiền đã về" }));
    expect(await screen.findByText(/đã được ghi nhận trước đó/)).toBeTruthy();
    expect(state.finance.settlements).toHaveLength(1);
  });

  it("chọn hôm nay làm cuối kỳ: gửi period_end không ở tương lai", async () => {
    configurePlatformAccount();
    state.finance.providerReceivable = 1_000_000;
    const user = userEvent.setup();
    asAdmin();
    await user.type(await screen.findByLabelText("Số tiền (VND)"), "1000");
    await user.type(screen.getByLabelText("Mã giao dịch ngân hàng"), "VNP-TODAY");
    const day = screen.getByLabelText("Cuối kỳ đối soát") as HTMLInputElement;
    expect(day.max).toBe(todayInVietnam());
    await user.type(day, todayInVietnam());
    await user.click(screen.getByRole("button", { name: "Ghi nhận tiền đã về" }));
    await waitFor(() => expect(state.finance.settlements).toHaveLength(1));
    const sent = state.finance.settlements[0]?.period_end ?? "";
    expect(new Date(sent).getTime()).toBeLessThanOrEqual(Date.now());
  });

  function gatewayMode(mode: "mock" | "vnpay") {
    mockServer.use(
      http.get("*/payment/v1/gateway-info", () =>
        HttpResponse.json({ mode, mock_flow: null, demo_tools: false }),
      ),
    );
  }
  const providerSelect = async () =>
    (await screen.findByLabelText("Cổng thanh toán")) as HTMLSelectElement;

  it("cổng đang chạy mock thì mặc định chọn MOCK và ghi nhận đúng cổng đó", async () => {
    gatewayMode("mock");
    configurePlatformAccount();
    state.finance.providerReceivable = 1_000_000;
    const user = userEvent.setup();
    asAdmin();
    const select = await providerSelect();
    await waitFor(() => expect(select.value).toBe("MOCK"));
    await user.type(screen.getByLabelText("Số tiền (VND)"), "1000");
    await user.type(screen.getByLabelText("Mã giao dịch ngân hàng"), "MOCK-1");
    await user.type(screen.getByLabelText("Cuối kỳ đối soát"), "2026-11-30");
    await user.click(screen.getByRole("button", { name: "Ghi nhận tiền đã về" }));
    await waitFor(() => expect(state.finance.settlements).toHaveLength(1));
    expect(state.finance.settlements[0]?.provider).toBe("MOCK");
  });

  it("cổng VNPay thì mặc định VNPAY; lựa chọn tay được giữ nguyên", async () => {
    gatewayMode("vnpay");
    const user = userEvent.setup();
    asAdmin();
    const select = await providerSelect();
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "Ghi nhận tiền đã về" }) as HTMLButtonElement).disabled,
      ).toBe(false),
    );
    expect(select.value).toBe("VNPAY");
    await user.selectOptions(select, "MOMO");
    expect(select.value).toBe("MOMO");
  });

  it("báo khi chưa cấu hình tài khoản sàn và khi máy chủ thiếu khóa mã hóa", async () => {
    mockServer.use(
      finance.post("/v1/admin/finance/settlements", () =>
        problem(503, "BANK_ENCRYPTION_UNAVAILABLE", "Thiếu khóa"),
      ),
    );
    configurePlatformAccount();
    const user = userEvent.setup();
    asAdmin();
    await user.type(await screen.findByLabelText("Số tiền (VND)"), "1000");
    await user.type(screen.getByLabelText("Mã giao dịch ngân hàng"), "VNP-9");
    await user.type(screen.getByLabelText("Cuối kỳ đối soát"), "2026-11-30");
    await user.click(screen.getByRole("button", { name: "Ghi nhận tiền đã về" }));
    expect(await screen.findByText(/FINANCE_BANK_ENCRYPTION_KEYS/)).toBeTruthy();
  });
});
