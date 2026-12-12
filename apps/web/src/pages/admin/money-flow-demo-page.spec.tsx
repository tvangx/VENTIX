// @vitest-environment jsdom
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeAll, describe, expect, it } from "vitest";
import { API_BASE_URL } from "@/lib/http/client";
import { SERVICE_PREFIX } from "@/lib/api";
import { useAuthStore } from "@/lib/http/auth-store";
import { DEMO_USERS, issueAccessToken } from "@/mocks/db";
import { mockServer } from "@/mocks/node";
import { renderApp, setupAppHarness } from "@/test/app-harness";

setupAppHarness();

beforeAll(async () => {
  await Promise.all([
    import("@/pages/admin/admin-layout"),
    import("@/pages/admin/money-flow-demo-page"),
  ]);
});

const pay = (path: string) => `*${API_BASE_URL}${SERVICE_PREFIX.payment}${path}`;
const fin = (path: string) => `*${API_BASE_URL}${SERVICE_PREFIX.finance}${path}`;

function asAdmin(path = "/admin/money-flow") {
  useAuthStore.getState().setAccessToken(issueAccessToken(DEMO_USERS.admin.id));
  return renderApp(path);
}

const PAYMENT_ID = "11111111-1111-4111-8111-111111111111";
const ORDER_ID = "22222222-2222-4222-8222-222222222222";

function enableDemo(overrides: { balanced?: boolean; gatewayStatus?: string } = {}) {
  const calls: { decide: unknown[]; settlements: unknown[] } = { decide: [], settlements: [] };
  mockServer.use(
    http.get(pay("/v1/gateway-info"), () =>
      HttpResponse.json({ mode: "mock", mock_flow: "interactive", demo_tools: true }),
    ),
    http.get(pay("/v1/demo/scenarios"), () =>
      HttpResponse.json({
        items: [
          {
            name: "SUCCESS",
            label: "Thanh toán thành công",
            description: "Khách trả đủ tiền.",
            demonstrates: "Luồng cơ bản",
            ipn: "IMMEDIATE",
            browser_return: true,
          },
          {
            name: "SUCCESS_IPN_LOST",
            label: "Thành công nhưng mất IPN",
            description: "Cổng thu tiền nhưng IPN không đến.",
            demonstrates: "Đối soát tự sửa",
            ipn: "NONE",
            browser_return: true,
          },
        ],
      }),
    ),
    http.get(pay("/v1/demo/payments"), () =>
      HttpResponse.json({
        items: [
          {
            payment: {
              id: PAYMENT_ID,
              purpose: "ORDER",
              ref_id: ORDER_ID,
              provider: "MOCK",
              status: "PENDING",
              amount_vnd: "500000",
              paid_at: null,
              created_at: "2026-12-11T01:00:00.000Z",
              expires_at: "2026-12-11T01:15:00.000Z",
              order_id: ORDER_ID,
              resale_order_id: null,
            },
            gateway: {
              status: overrides.gatewayStatus ?? "PAID",
              scenario: "SUCCESS_IPN_LOST",
              response_code: "00",
              transaction_status: "00",
              transaction_no: "14000001",
              amount_vnd: "500000",
              paid_amount_vnd: "500000",
              ipn_mode: "NONE",
              ipn_due_at: null,
              ipn_attempts: 0,
              ipn_last_rsp: null,
              ipn_delivered_at: null,
              ipn_log: [],
              refunds: [],
            },
            refunds: [],
            discrepancies: [
              {
                kind: "STATUS_MISMATCH",
                resolution: null,
                local_status: "PENDING",
                gateway_status: "PAID",
                local_amount_vnd: null,
                gateway_amount_vnd: null,
                seen_count: 1,
              },
            ],
          },
        ],
      }),
    ),
    http.post(pay("/v1/demo/payments/:id/decide"), async ({ request }) => {
      calls.decide.push(await request.json());
      return HttpResponse.json({ scenario: "SUCCESS", status: "PAID", replayed: false });
    }),
    http.get(pay("/v1/demo/gateway-settings"), () =>
      HttpResponse.json({ refund_outcome: "SUCCESS", ipn_delay_sec: 45 }),
    ),
    http.get(pay("/v1/demo/settlement-report"), () =>
      HttpResponse.json({
        period_start: "2026-12-10T01:00:00.000Z",
        period_end: "2026-12-11T01:00:00.000Z",
        fee_bps: 110,
        payment_count: 2,
        refund_count: 1,
        gross_vnd: "1000000",
        refunded_vnd: "200000",
        fee_vnd: "11000",
        net_vnd: "789000",
      }),
    ),
    http.get(fin("/v1/admin/finance/ledger/trial-balance"), () =>
      HttpResponse.json({
        accounts: [
          {
            account: "PROVIDER_RECEIVABLE",
            provider: "MOCK",
            debit_vnd: "1000000",
            credit_vnd: "200000",
            net_vnd: "800000",
          },
          {
            account: "REVENUE_TICKET",
            provider: null,
            debit_vnd: "0",
            credit_vnd: "800000",
            net_vnd: "-800000",
          },
        ],
        total_debit_vnd: "1000000",
        total_credit_vnd: "1000000",
        balanced: overrides.balanced ?? true,
        entry_count: 4,
        unbalanced_transactions: 0,
      }),
    ),
    http.post(fin("/v1/admin/finance/settlements"), async ({ request }) => {
      calls.settlements.push({
        body: await request.json(),
        key: request.headers.get("idempotency-key"),
      });
      return HttpResponse.json({}, { status: 201 });
    }),
  );
  return calls;
}

describe("màn Luồng tiền", () => {
  it("công cụ demo tắt: không có mục menu và trang báo rõ là đang tắt", async () => {
    asAdmin();
    expect(await screen.findByText("Công cụ demo đang tắt")).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Luồng tiền/ })).toBeNull();
    expect(screen.queryByText("Kịch bản có tên")).toBeNull();
  });

  it("công cụ demo bật: hiện mục menu, thanh toán hai phía và chênh lệch đối soát", async () => {
    enableDemo();
    asAdmin();
    expect(await screen.findByText("Cổng thanh toán GIẢ LẬP")).toBeTruthy();
    expect(await screen.findByRole("link", { name: /Luồng tiền/ })).toBeTruthy();
    const row = await screen.findByRole("listitem", { name: `Thanh toán ${PAYMENT_ID}` });
    expect(within(row).getByText("Sàn: PENDING")).toBeTruthy();
    expect(within(row).getByText("Cổng: PAID")).toBeTruthy();
    expect(within(row).getByText(/STATUS_MISMATCH/)).toBeTruthy();
    expect(await screen.findByText("Sổ cái cân")).toBeTruthy();
  });

  it("báo SỔ CÁI LỆCH khi tổng Nợ khác Có", async () => {
    enableDemo({ balanced: false });
    asAdmin();
    expect(await screen.findByText("SỔ CÁI LỆCH")).toBeTruthy();
  });

  it("áp dụng kịch bản gửi đúng kịch bản đã chọn cho đúng payment", async () => {
    const calls = enableDemo({ gatewayStatus: "CREATED" });
    asAdmin();
    const row = await screen.findByRole("listitem", { name: `Thanh toán ${PAYMENT_ID}` });
    await userEvent.selectOptions(
      within(row).getByLabelText(`Kịch bản cho ${PAYMENT_ID}`),
      "SUCCESS_IPN_LOST",
    );
    await userEvent.click(within(row).getByRole("button", { name: "Áp dụng kết quả" }));
    await waitFor(() => expect(calls.decide).toEqual([{ scenario: "SUCCESS_IPN_LOST" }]));
  });

  it("cổng đã có kết cục thì khóa nút áp dụng (không áp lại kết quả)", async () => {
    enableDemo({ gatewayStatus: "PAID" });
    asAdmin();
    const row = await screen.findByRole("listitem", { name: `Thanh toán ${PAYMENT_ID}` });
    const apply = within(row).getByRole("button", { name: "Áp dụng kết quả" }) as HTMLButtonElement;
    expect(apply.disabled).toBe(true);
  });

  it("ghi nhận tiền về dùng số tiền ròng và phí của báo cáo cổng, provider MOCK", async () => {
    const calls = enableDemo();
    asAdmin();
    expect(
      await screen.findByText("Báo cáo đối soát của cổng và ghi nhận tiền về ngân hàng"),
    ).toBeTruthy();
    await screen.findByText(/789\.000/);
    await userEvent.type(screen.getByLabelText("Mã giao dịch ngân hàng"), "MOCKSETTLE-001");
    await userEvent.click(screen.getByRole("button", { name: "Ghi nhận tiền về" }));
    await waitFor(() => expect(calls.settlements).toHaveLength(1));
    const [sent] = calls.settlements as { body: Record<string, string>; key: string | null }[];
    expect(sent.body).toMatchObject({
      provider: "MOCK",
      amount_vnd: "789000",
      fee_amount_vnd: "11000",
      bank_reference: "MOCKSETTLE-001",
    });
    expect(sent.key).toBeTruthy();
    expect(await screen.findByText("Đã ghi nhận khoản tiền về và phí cổng.")).toBeTruthy();
  });
});
