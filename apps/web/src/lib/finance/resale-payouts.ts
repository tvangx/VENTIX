import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import axios from "axios";
import { financeApi, toProblem, type FinanceSchemas } from "@/lib/api";
import { useAccount } from "@/lib/auth/account";
import { useIdempotentMutation } from "@/lib/idempotency";

// Payout cho người bán resale (ADR-0025, S-501): người bán đăng ký tài khoản nhận tiền và theo dõi
// các khoản chờ nhận; Admin duyệt → xem số tài khoản → chuyển khoản thủ công → xác nhận, cùng với
// tạm giữ / tiếp tục / từ chối / xử lý quỹ chờ xử lý (trả lại hoặc sung công).

type S = FinanceSchemas["schemas"];
export type SellerAccount = S["SellerAccountResponse"];
export type SellerAccountInput = S["UpsertSellerAccountDto"];
export type ResalePayout = S["ResalePayoutResponse"];
export type ResalePayoutStatus = ResalePayout["status"];
export type UnclaimedResolution = NonNullable<ResalePayout["unclaimed_resolution"]>;
export type ResolutionFilter = "UNRESOLVED" | UnclaimedResolution;

export const RESALE_PAYOUT_STATUS_LABELS: Record<ResalePayoutStatus, string> = {
  PENDING_APPROVAL: "Chờ duyệt",
  APPROVED: "Đã duyệt, chờ chuyển khoản",
  ON_HOLD: "Đang tạm giữ",
  PAID: "Đã chuyển khoản",
  REJECTED: "Bị từ chối",
};
export const RESALE_PAYOUT_STATUSES = Object.keys(
  RESALE_PAYOUT_STATUS_LABELS,
) as ResalePayoutStatus[];

export const RESOLUTION_LABELS: Record<UnclaimedResolution, string> = {
  RETURN_APPROVED: "Đã duyệt trả lại, chờ chuyển khoản",
  RETURNED: "Đã trả lại người bán",
  FORFEITED: "Đã sung công",
};

export const REASON_LABELS: Record<ResalePayout["reason"], string> = {
  BUYER_CHECKED_IN: "Người mua đã vào cửa",
  EVENT_ENDED: "Sự kiện đã kết thúc",
  ADMIN: "Admin giải ngân",
};

/** Trạng thái hiển thị cho người bán: payout bị từ chối thì nêu cách xử lý tiếp theo (nếu đã có). */
export function sellerStatusLabel(payout: ResalePayout): string {
  if (payout.status === "REJECTED" && payout.unclaimed_resolution) {
    return RESOLUTION_LABELS[payout.unclaimed_resolution];
  }
  return RESALE_PAYOUT_STATUS_LABELS[payout.status];
}

/** Chuẩn hóa như server: bỏ khoảng trắng và gạch ngang trong số tài khoản. */
export const normalizeSellerAccount = (value: string) => value.replace(/[\s-]+/g, "");

export function sellerAccountErrors(
  input: SellerAccountInput,
): Partial<Record<keyof SellerAccountInput, string>> {
  const errors: Partial<Record<keyof SellerAccountInput, string>> = {};
  if (!/^[A-Za-z0-9_-]{2,32}$/.test(input.bank_code)) {
    errors.bank_code = "Mã ngân hàng 2–32 ký tự chữ hoặc số, ví dụ VCB";
  }
  if (input.bank_name.length < 2 || input.bank_name.length > 120) {
    errors.bank_name = "Nhập tên ngân hàng";
  }
  if (input.account_holder_name.length < 2 || input.account_holder_name.length > 120) {
    errors.account_holder_name = "Nhập tên chủ tài khoản";
  }
  if (!/^[A-Za-z0-9]{6,34}$/.test(input.account_number)) {
    errors.account_number = "Số tài khoản gồm 6–34 chữ hoặc số";
  }
  return errors;
}

// ---------- Người bán ----------

/** Tài khoản nhận tiền của tôi; null khi chưa đăng ký (server trả 404 SELLER_ACCOUNT_NOT_FOUND). */
export function useSellerAccount() {
  const account = useAccount();
  return useQuery({
    queryKey: ["seller-payout", account, "account"],
    queryFn: async () => {
      try {
        return await financeApi.get("/v1/me/payout-account");
      } catch (error) {
        if (toProblem(error)?.code === "SELLER_ACCOUNT_NOT_FOUND") return null;
        if (axios.isAxiosError(error) && error.response?.status === 404) return null;
        throw error;
      }
    },
  });
}

export function useSaveSellerAccount() {
  const queryClient = useQueryClient();
  return useIdempotentMutation({
    fn: (body: SellerAccountInput) => financeApi.put("/v1/me/payout-account", { body }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["seller-payout"] }),
  });
}

export function useMyResalePayouts() {
  const account = useAccount();
  return useInfiniteQuery({
    queryKey: ["seller-payout", account, "list"],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      financeApi.get("/v1/me/resale-payouts", { query: { cursor: pageParam } }),
    getNextPageParam: (page) => page.next_cursor ?? undefined,
  });
}

// ---------- Admin ----------

export function useAdminResalePayouts(
  status: ResalePayoutStatus | "",
  resolution: ResolutionFilter | "",
) {
  const account = useAccount();
  return useInfiniteQuery({
    queryKey: ["admin", account, "finance", "resale-payouts", status, resolution],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      financeApi.get("/v1/admin/resale-payouts", {
        query: {
          cursor: pageParam,
          status: status || undefined,
          resolution: resolution || undefined,
        },
      }),
    getNextPageParam: (page) => page.next_cursor ?? undefined,
  });
}

/** Xem số tài khoản đầy đủ: mỗi lần xem đều ghi nhật ký ở server. */
export function useRevealResaleBank() {
  const queryClient = useQueryClient();
  return useIdempotentMutation({
    fn: (id: string) =>
      financeApi.get("/v1/admin/resale-payouts/{id}/bank-details", { path: { id } }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["admin"] }),
  });
}

export type ResalePayoutAction =
  "approve" | "hold" | "resume" | "reject" | "pay" | "forfeit" | "return" | "return-pay";

export interface ResalePayoutActionInput {
  id: string;
  action: ResalePayoutAction;
  reason?: string;
  bank_reference?: string;
  note?: string;
}

export function useResalePayoutAction() {
  const queryClient = useQueryClient();
  return useIdempotentMutation({
    fn: (input: ResalePayoutActionInput, key: string) => {
      const path = { id: input.id };
      const headers = { "Idempotency-Key": key };
      const reason = input.reason ?? "";
      const note = input.note || undefined;
      switch (input.action) {
        case "approve":
          return financeApi.post("/v1/admin/resale-payouts/{id}/approve", { path, headers });
        case "resume":
          return financeApi.post("/v1/admin/resale-payouts/{id}/resume", { path, headers });
        case "hold":
          return financeApi.post("/v1/admin/resale-payouts/{id}/hold", {
            path,
            headers,
            body: { reason },
          });
        case "reject":
          return financeApi.post("/v1/admin/resale-payouts/{id}/reject", {
            path,
            headers,
            body: { reason },
          });
        case "forfeit":
          return financeApi.post("/v1/admin/resale-payouts/{id}/unclaimed/forfeit", {
            path,
            headers,
            body: { reason },
          });
        case "return":
          return financeApi.post("/v1/admin/resale-payouts/{id}/unclaimed/return", {
            path,
            headers,
          });
        case "pay":
          return financeApi.post("/v1/admin/resale-payouts/{id}/pay", {
            path,
            headers,
            body: { bank_reference: input.bank_reference ?? "", note },
          });
        case "return-pay":
          return financeApi.post("/v1/admin/resale-payouts/{id}/unclaimed/return/pay", {
            path,
            headers,
            body: { bank_reference: input.bank_reference ?? "", note },
          });
      }
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["admin"] }),
  });
}

/** Thao tác Admin được phép theo trạng thái (đúng state machine của ADR-0025). */
export function allowedActions(payout: ResalePayout): ResalePayoutAction[] {
  switch (payout.status) {
    case "PENDING_APPROVAL":
      return ["approve", "hold", "reject"];
    case "APPROVED":
      return ["pay", "hold", "reject"];
    case "ON_HOLD":
      return ["resume", "reject"];
    case "REJECTED":
      if (payout.unclaimed_resolution === null) return ["return", "forfeit"];
      if (payout.unclaimed_resolution === "RETURN_APPROVED") return ["return-pay"];
      return [];
    case "PAID":
      return [];
  }
}
