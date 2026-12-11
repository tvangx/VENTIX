import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { financeApi, toProblem, type FinanceSchemas } from "@/lib/api";
import { useAccount } from "@/lib/auth/account";
import { orgKeys } from "@/lib/organizer/api";
import { organizerFinanceApi } from "@/lib/organizer/tenant";

// Quyết toán (T-406): tài khoản nhận tiền của ban tổ chức, yêu cầu payout, và phía Admin duyệt /
// tạm giữ / chi trả, đối soát tiền cổng thanh toán, công nợ thu hồi. Tiền là chuỗi số nguyên VND.

type S = FinanceSchemas["schemas"];
export type BankAccount = S["OrganizerBankAccountResponse"];
export type BankAccountInput = S["UpsertOrganizerBankAccountDto"];
export type PayoutSummary = S["EventPayoutSummaryResponse"];
export type Payout = S["PayoutResponse"];
export type PayoutDetail = S["PayoutDetailResponse"];
export type PayoutStatus = Payout["status"];
export type PlatformAccount = S["PlatformBankAccountResponse"];
export type PlatformAccountInput = S["UpsertPlatformBankAccountDto"];
export type FinanceOverview = S["AdminFinanceOverviewResponse"];
export type FinanceEventRow = S["AdminFinanceEventRowDto"];
export type Settlement = S["ProviderSettlementResponse"];
export type SettlementInput = S["RecordProviderSettlementDto"];
export type Clawback = S["ClawbackResponse"];
export type FinanceDiscrepancy = S["FinanceDiscrepancyResponse"];

export const vnd = (value: string | null | undefined) => Number(value ?? 0);
const idem = () => ({ "Idempotency-Key": crypto.randomUUID() });

export const PAYOUT_STATUS_LABELS: Record<PayoutStatus, string> = {
  PENDING_APPROVAL: "Chờ duyệt",
  APPROVED: "Đã duyệt, chờ chuyển khoản",
  ON_HOLD: "Đang tạm giữ",
  PAID: "Đã chuyển khoản",
  REJECTED: "Bị từ chối",
  CANCELLED: "Đã hủy",
};
export const PAYOUT_STATUSES = Object.keys(PAYOUT_STATUS_LABELS) as PayoutStatus[];

export const INELIGIBLE_REASONS: Record<NonNullable<PayoutSummary["ineligible_reason"]>, string> = {
  EVENT_CANCELLED: "Sự kiện đã bị hủy nên không quyết toán.",
  ACTIVE_PAYOUT_EXISTS: "Đã có một yêu cầu quyết toán đang xử lý cho sự kiện này.",
  NO_BANK_ACCOUNT:
    "Chưa có tài khoản ngân hàng nhận tiền. Thêm tài khoản mặc định hoặc riêng cho sự kiện.",
  NO_UNSETTLED_REVENUE: "Không còn doanh thu nào chưa quyết toán.",
  EVENT_NOT_ENDED: "Sự kiện chưa kết thúc.",
  HOLD_PERIOD_ACTIVE: "Đang trong thời gian chờ sau khi sự kiện kết thúc (để xử lý hoàn tiền).",
};

export const SOURCE_LABELS = {
  EVENT_OVERRIDE: "Tài khoản riêng của sự kiện",
  ORGANIZER_DEFAULT: "Tài khoản mặc định",
} as const;

const ERRORS: Record<string, string> = {
  BANK_ENCRYPTION_UNAVAILABLE:
    "Máy chủ chưa cấu hình khóa mã hóa số tài khoản (FINANCE_BANK_ENCRYPTION_KEYS). Liên hệ quản trị hệ thống.",
  INVALID_BANK_ACCOUNT_NUMBER: "Số tài khoản phải gồm 6–34 chữ hoặc số.",
  PAYOUT_CONFLICT:
    "Trạng thái quyết toán vừa thay đổi. Dữ liệu đã được tải lại, kiểm tra rồi thử lại.",
  CLAWBACK_CONFLICT: "Công nợ vừa thay đổi. Dữ liệu đã được tải lại.",
  PLATFORM_ACCOUNT_NOT_CONFIGURED: "Chưa cấu hình tài khoản ngân hàng nhận quyết toán của sàn.",
  EVENT_CANCELLED: "Sự kiện đã bị hủy.",
  INVALID_AMOUNT: "Số tiền không hợp lệ.",
  INVALID_PERIOD: "Khoảng thời gian không hợp lệ.",
  NOT_READY: "Chưa đủ điều kiện để thực hiện.",
  INVALID_PAYOUT_STATE: "Trạng thái hiện tại của đợt không cho phép thao tác này.",
  INSUFFICIENT_PLATFORM_CASH:
    "Quỹ sàn chưa đủ tiền để chi. Ghi nhận tiền cổng thanh toán về ngân hàng sàn (mục Đối soát) trước.",
  PAYOUT_CONTAINS_REFUNDED_ORDERS:
    "Đợt này có đơn vừa được hoàn tiền nên không gỡ tạm giữ được. Hãy hủy đợt rồi lập đợt mới.",
  EXCEEDS_PROVIDER_RECEIVABLE: "Số tiền vượt quá khoản cổng thanh toán còn phải chuyển về.",
  DUPLICATE_BANK_REFERENCE: "Mã giao dịch ngân hàng này đã được ghi nhận trước đó.",
  CLAWBACK_AMOUNT_EXCEEDS_AVAILABLE: "Số tiền vượt quá công nợ còn có thể ghi nhận.",
  INVALID_CURSOR: "Trang dữ liệu đã hết hạn hoặc không hợp lệ. Tải lại danh sách từ đầu.",
};

/** Mã lỗi để giao diện gợi ý bước tiếp (ví dụ dẫn sang trang Đối soát). */
export function financeErrorCode(error: unknown): string {
  return toProblem(error)?.code ?? "";
}

export function financeErrorMessage(error: unknown): string {
  const code = toProblem(error)?.code ?? "";
  return ERRORS[code] ?? "Lỗi: chưa thực hiện được. Thử lại nhé.";
}

// ---------- Ban tổ chức ----------

export const payoutKeys = {
  all: (orgId: string) => [...orgKeys.all(orgId), "payouts"] as const,
};

export function usePayoutAccounts(orgId: string) {
  return useQuery({
    queryKey: [...payoutKeys.all(orgId), "accounts"],
    queryFn: () =>
      organizerFinanceApi.get("/v1/organizer/payout-accounts", {
        query: { organizer_id: orgId },
      }),
  });
}

export function useEventPayoutAccount(orgId: string, eventId: string) {
  return useQuery({
    queryKey: [...payoutKeys.all(orgId), "event-account", eventId],
    queryFn: () =>
      organizerFinanceApi.get("/v1/organizer/events/{eventId}/payout-account", {
        path: { eventId },
      }),
  });
}

export function usePayoutSummary(orgId: string, eventId: string) {
  return useQuery({
    queryKey: [...payoutKeys.all(orgId), "summary", eventId],
    queryFn: () =>
      organizerFinanceApi.get("/v1/organizer/events/{eventId}/payout-summary", {
        path: { eventId },
      }),
  });
}

export function useOrgPayouts(orgId: string, status: PayoutStatus | "" = "") {
  return useInfiniteQuery({
    queryKey: [...payoutKeys.all(orgId), "list", status],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      organizerFinanceApi.get("/v1/organizer/payouts", {
        query: { cursor: pageParam, status: status || undefined },
      }),
    getNextPageParam: (page) => page.next_cursor ?? undefined,
  });
}

/** Công nợ thu hồi của ban tổ chức (đơn hoàn tiền sau khi đã quyết toán). */
export function useOrgClawbacks(orgId: string) {
  return useQuery({
    queryKey: [...payoutKeys.all(orgId), "clawbacks"],
    queryFn: () => organizerFinanceApi.get("/v1/organizer/clawbacks", { query: {} }),
  });
}

export const CLAWBACK_STATUS_LABELS: Record<Clawback["status"], string> = {
  OPEN: "Còn nợ",
  PARTIALLY_SETTLED: "Đã trả một phần",
  SETTLED: "Đã trả đủ",
};

export function useOrgPayout(orgId: string, id: string) {
  return useQuery({
    queryKey: [...payoutKeys.all(orgId), "detail", id],
    queryFn: () => organizerFinanceApi.get("/v1/organizer/payouts/{id}", { path: { id } }),
  });
}

/** Lệnh của ban tổ chức về quyết toán; xong (kể cả lỗi) thì tải lại mọi dữ liệu quyết toán. */
function useOrgPayoutAction<I, O>(orgId: string, fn: (input: I) => Promise<O>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => queryClient.invalidateQueries({ queryKey: payoutKeys.all(orgId) }),
  });
}

export const useSaveDefaultAccount = (orgId: string) =>
  useOrgPayoutAction(orgId, (body: BankAccountInput) =>
    organizerFinanceApi.put("/v1/organizer/payout-accounts/default", { body }),
  );

export const useSaveEventAccount = (orgId: string, eventId: string) =>
  useOrgPayoutAction(orgId, (body: BankAccountInput) =>
    organizerFinanceApi.put("/v1/organizer/events/{eventId}/payout-account", {
      path: { eventId },
      body,
    }),
  );

export const useDeleteEventAccount = (orgId: string, eventId: string) =>
  useOrgPayoutAction(orgId, () =>
    organizerFinanceApi.delete("/v1/organizer/events/{eventId}/payout-account", {
      path: { eventId },
    }),
  );

export const useRequestPayout = (orgId: string, eventId: string) =>
  useOrgPayoutAction(orgId, (note: string) =>
    organizerFinanceApi.post("/v1/organizer/events/{eventId}/payouts", {
      path: { eventId },
      body: note ? { note } : {},
      headers: idem(),
    }),
  );

// ---------- Admin ----------

function useAdminFinanceQuery<T>(key: readonly unknown[], queryFn: () => Promise<T>) {
  const account = useAccount();
  return useQuery({ queryKey: ["admin", account, "finance", ...key], queryFn, staleTime: 0 });
}

function useAdminFinanceAction<I, O>(fn: (input: I) => Promise<O>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["admin"] }),
  });
}

export const useFinanceOverview = () =>
  useAdminFinanceQuery(["overview"], () => financeApi.get("/v1/admin/finance/overview"));

export const usePlatformAccount = () =>
  useAdminFinanceQuery(["platform-account"], () =>
    financeApi.get("/v1/admin/finance/platform-account"),
  );

export const useSavePlatformAccount = () =>
  useAdminFinanceAction((body: PlatformAccountInput) =>
    financeApi.put("/v1/admin/finance/platform-account", { body }),
  );

export function useFinanceEvents() {
  const account = useAccount();
  return useInfiniteQuery({
    queryKey: ["admin", account, "finance", "events"],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      financeApi.get("/v1/admin/finance/events", { query: { cursor: pageParam } }),
    getNextPageParam: (page) => page.next_cursor ?? undefined,
  });
}

export function useAdminPayouts(status: PayoutStatus | "") {
  const account = useAccount();
  return useInfiniteQuery({
    queryKey: ["admin", account, "finance", "payouts", status],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      financeApi.get("/v1/admin/payouts", {
        query: { cursor: pageParam, status: status || undefined },
      }),
    getNextPageParam: (page) => page.next_cursor ?? undefined,
  });
}

export const useAdminPayout = (id: string) =>
  useAdminFinanceQuery(["payout", id], () =>
    financeApi.get("/v1/admin/payouts/{id}", { path: { id } }),
  );

/** Xem số tài khoản đầy đủ: chỉ gọi khi Admin bấm (mỗi lần xem đều ghi nhật ký). */
export const useRevealBankDetails = () =>
  useMutation({
    mutationFn: (id: string) =>
      financeApi.get("/v1/admin/payouts/{id}/bank-details", { path: { id } }),
  });

export type PayoutAction = "approve" | "reject" | "hold" | "release-hold" | "cancel" | "pay";

export const usePayoutAction = () =>
  useAdminFinanceAction(
    (input: {
      id: string;
      action: PayoutAction;
      reason?: string;
      note?: string;
      transfer_mode?: "MANUAL_BANK" | "DEMO_SIMULATED";
      bank_reference?: string;
    }) => {
      const path = { id: input.id };
      const headers = idem();
      switch (input.action) {
        case "approve":
          return financeApi.post("/v1/admin/payouts/{id}/approve", {
            path,
            headers,
            body: input.note ? { note: input.note } : {},
          });
        case "release-hold":
          return financeApi.post("/v1/admin/payouts/{id}/release-hold", {
            path,
            headers,
            body: input.note ? { note: input.note } : {},
          });
        case "reject":
        case "hold":
        case "cancel":
          return financeApi.post(`/v1/admin/payouts/{id}/${input.action}`, {
            path,
            headers,
            body: { reason: input.reason ?? "" },
          });
        case "pay":
          return financeApi.post("/v1/admin/payouts/{id}/pay", {
            path,
            headers,
            body: {
              transfer_mode: input.transfer_mode ?? "MANUAL_BANK",
              bank_reference: input.bank_reference || undefined,
              note: input.note || undefined,
            },
          });
      }
    },
  );

export const useCreateAdminPayout = () =>
  useAdminFinanceAction(
    (body: { event_id: string; force_before_hold_end?: boolean; note?: string }) =>
      financeApi.post("/v1/admin/payouts", { body, headers: idem() }),
  );

export function useSettlements() {
  const account = useAccount();
  return useInfiniteQuery({
    queryKey: ["admin", account, "finance", "settlements"],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      financeApi.get("/v1/admin/finance/settlements", { query: { cursor: pageParam } }),
    getNextPageParam: (page) => page.next_cursor ?? undefined,
  });
}

export const useRecordSettlement = () =>
  useAdminFinanceAction((body: SettlementInput) =>
    financeApi.post("/v1/admin/finance/settlements", { body, headers: idem() }),
  );

export function useClawbacks() {
  const account = useAccount();
  return useInfiniteQuery({
    queryKey: ["admin", account, "finance", "clawbacks"],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      financeApi.get("/v1/admin/finance/clawbacks", { query: { cursor: pageParam } }),
    getNextPageParam: (page) => page.next_cursor ?? undefined,
  });
}

export const useSettleClawback = () =>
  useAdminFinanceAction((input: { id: string; amount_vnd: string; bank_reference: string }) =>
    financeApi.post("/v1/admin/finance/clawbacks/{id}/settle", {
      path: { id: input.id },
      body: { amount_vnd: input.amount_vnd, bank_reference: input.bank_reference },
      headers: idem(),
    }),
  );

/** Chênh lệch cần xử lý (ví dụ hoàn tiền không khớp số tiền đơn); hệ thống không tự đảo bút toán. */
export function useFinanceDiscrepancies() {
  const account = useAccount();
  return useInfiniteQuery({
    queryKey: ["admin", account, "finance", "discrepancies"],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      financeApi.get("/v1/admin/finance/discrepancies", { query: { cursor: pageParam } }),
    getNextPageParam: (page) => page.next_cursor ?? undefined,
  });
}
