import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { financeApi, paymentApi, SERVICE_PREFIX } from "@/lib/api";
import { useAccount } from "@/lib/auth/account";
import { apiClient } from "@/lib/http/client";
import { useIdempotentMutation } from "@/lib/idempotency";

// Màn demo "Luồng tiền" (ADR-0035). Các endpoint /v1/demo/* và /v1/gateway-info của payment, cùng sổ cái
// /v1/admin/finance/ledger/* của finance, chưa nằm trong OpenAPI đã bàn giao nên gọi qua axios thô với kiểu khai báo tại đây.

export type GatewayInfo = {
  mode: "mock" | "vnpay" | "none";
  mock_flow: string | null;
  demo_tools: boolean;
};

export type DemoScenario = {
  name: string;
  label: string;
  description: string;
  demonstrates: string;
  ipn: string;
  browser_return: boolean;
};

export type IpnLogEntry = { attempt: number; rsp_code: string; message: string; at: string };

export type GatewayView = {
  status: string;
  scenario: string | null;
  response_code: string | null;
  transaction_status: string | null;
  transaction_no: string | null;
  amount_vnd: number | string;
  paid_amount_vnd: number | string | null;
  ipn_mode: string | null;
  ipn_due_at: string | null;
  ipn_attempts: number;
  ipn_last_rsp: string | null;
  ipn_delivered_at: string | null;
  ipn_log: IpnLogEntry[];
  refunds: { request_id: string; refund_txn_no: string | null; amount_vnd: string }[];
};

export type DemoPayment = {
  payment: {
    id: string;
    purpose: string;
    ref_id: string;
    provider: string;
    status: string;
    amount_vnd: string;
    paid_at: string | null;
    created_at: string;
    expires_at: string;
    order_id: string | null;
    resale_order_id: string | null;
  };
  gateway: GatewayView | null;
  refunds: {
    id: string;
    status: string;
    amount_vnd: string;
    attempts: number;
    last_error: string | null;
  }[];
  discrepancies: {
    kind: string;
    resolution: string | null;
    local_status: string | null;
    gateway_status: string | null;
    local_amount_vnd: string | null;
    gateway_amount_vnd: string | null;
    seen_count: number;
  }[];
};

export type GatewaySettings = {
  refund_outcome: "SUCCESS" | "REJECTED" | "LOST_RESPONSE";
  ipn_delay_sec: number;
};

export type SettlementReport = {
  period_start: string;
  period_end: string;
  fee_bps: number;
  payment_count: number;
  refund_count: number;
  gross_vnd: string;
  refunded_vnd: string;
  fee_vnd: string;
  net_vnd: string;
};

export type TrialBalance = {
  accounts: {
    account: string;
    provider: string | null;
    debit_vnd: string;
    credit_vnd: string;
    net_vnd: string;
  }[];
  total_debit_vnd: string;
  total_credit_vnd: string;
  balanced: boolean;
  entry_count: number;
  unbalanced_transactions: number;
};

export type LedgerEntry = {
  id: string;
  txn_id: string;
  kind: string;
  account: string;
  provider: string | null;
  debit_vnd: string;
  credit_vnd: string;
  ref_type: string;
  ref_id: string;
  created_at: string;
};

const pay = SERVICE_PREFIX.payment;
const fin = SERVICE_PREFIX.finance;
const newKey = () => ({ "Idempotency-Key": crypto.randomUUID() });

function useDemoQuery<T>(key: readonly unknown[], queryFn: () => Promise<T>, enabled = true) {
  const account = useAccount();
  return useQuery({
    queryKey: ["admin", account, "money-flow", ...key],
    queryFn,
    enabled,
    staleTime: 0,
  });
}

function useDemoAction<I, O>(mutationFn: (input: I) => Promise<O>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["admin"] }),
  });
}

/** Công khai, không cần đăng nhập: cho biết cổng đang chạy chế độ nào và công cụ demo có bật không. */
export function useGatewayInfo() {
  return useQuery({
    queryKey: ["gateway-info"],
    queryFn: async ({ signal }) =>
      (await apiClient.get<GatewayInfo>(`${pay}/v1/gateway-info`, { signal })).data,
    staleTime: 60_000,
    retry: false,
  });
}

/** Công cụ demo chỉ hiện khi payment báo `demo_tools` (mock + môi trường không phải production). */
export function useDemoToolsEnabled(): boolean {
  const info = useGatewayInfo();
  return info.data?.demo_tools === true;
}

export const useDemoScenarios = () =>
  useDemoQuery(
    ["scenarios"],
    async () => (await apiClient.get<{ items: DemoScenario[] }>(`${pay}/v1/demo/scenarios`)).data,
  );

export const useDemoPayments = (limit = 15) =>
  useDemoQuery(
    ["payments", limit],
    async () =>
      (
        await apiClient.get<{ items: DemoPayment[] }>(`${pay}/v1/demo/payments`, {
          params: { limit },
        })
      ).data,
  );

export const useDemoDecide = () =>
  useDemoAction(
    async (input: { paymentId: string; scenario: string }) =>
      (
        await apiClient.post(`${pay}/v1/demo/payments/${input.paymentId}/decide`, {
          scenario: input.scenario,
        })
      ).data,
  );

export const useDemoResendIpn = () =>
  useDemoAction(
    async (paymentId: string) =>
      (await apiClient.post(`${pay}/v1/demo/payments/${paymentId}/ipn`)).data,
  );

export const useDemoAge = () =>
  useDemoAction(
    async (input: { paymentId: string; minutes?: number }) =>
      (
        await apiClient.post(`${pay}/v1/demo/payments/${input.paymentId}/age`, {
          minutes: input.minutes ?? 60,
        })
      ).data,
  );

export const useGatewaySettings = () =>
  useDemoQuery(
    ["settings"],
    async () => (await apiClient.get<GatewaySettings>(`${pay}/v1/demo/gateway-settings`)).data,
  );

export const useUpdateGatewaySettings = () =>
  useDemoAction(
    async (body: Partial<GatewaySettings>) =>
      (await apiClient.put<GatewaySettings>(`${pay}/v1/demo/gateway-settings`, body)).data,
  );

export const useSettlementReport = (from: string, to: string, enabled = true) =>
  useDemoQuery(
    ["settlement-report", from, to],
    async () =>
      (
        await apiClient.get<SettlementReport>(`${pay}/v1/demo/settlement-report`, {
          params: { from, to },
        })
      ).data,
    enabled,
  );

export const useTrialBalance = () =>
  useDemoQuery(
    ["trial-balance"],
    async () =>
      (await apiClient.get<TrialBalance>(`${fin}/v1/admin/finance/ledger/trial-balance`)).data,
  );

/** Sổ cái theo mã tham chiếu (đơn / payout / hoàn tiền...). `refId` rỗng thì không gọi. */
export const useLedgerEntries = (refId: string) =>
  useDemoQuery(
    ["ledger-entries", refId],
    async () =>
      (
        await apiClient.get<{
          items: LedgerEntry[];
          next_cursor: string | null;
          page_net_vnd: string;
        }>(`${fin}/v1/admin/finance/ledger/entries`, { params: { ref_id: refId, limit: 50 } })
      ).data,
    refId.length > 0,
  );

export const useDemoRunReconciliation = () =>
  useDemoAction(() =>
    paymentApi.post("/v1/admin/payment-reconciliation/run", { headers: newKey() }),
  );

/** Ghi nhận khoản cổng chuyển về ngân hàng sàn (net = gộp − hoàn − phí) và phí MDR, qua đúng API finance. */
export function useDemoRecordSettlement() {
  const queryClient = useQueryClient();
  return useIdempotentMutation({
    fn: (
      input: {
        amount_vnd: string;
        fee_amount_vnd: string;
        bank_reference: string;
        period_end: string;
        period_start?: string;
      },
      key,
    ) =>
      financeApi.post("/v1/admin/finance/settlements", {
        body: { provider: "MOCK", ...input },
        headers: { "Idempotency-Key": key },
      }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["admin"] }),
  });
}
