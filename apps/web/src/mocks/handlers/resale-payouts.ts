import { HttpResponse } from "msw";
import { SERVICE_PREFIX, type FinancePaths, type FinanceSchemas } from "@/lib/api";
import { state } from "../db";
import { authenticate, mockService, problem } from "./typed";

// Payout cho người bán resale (ADR-0025, S-501) trong mock: tài khoản nhận tiền của người bán và
// các thao tác Admin theo đúng state machine (duyệt, tạm giữ, tiếp tục, từ chối, chi trả, xử lý quỹ).
// Payout do test hoặc seed đẩy thẳng vào `state.finance.resalePayouts`.

const api = mockService<FinancePaths>(SERVICE_PREFIX.finance);
type S = FinanceSchemas["schemas"];
type Payout = S["ResalePayoutResponse"] & { account_full?: string };

const fin = () => state.finance;
const ACCOUNT_RE = /^[A-Za-z0-9]{6,34}$/;
const BANK_CODE_RE = /^[A-Za-z0-9_-]{2,32}$/;
const mask = (full: string) => `${"*".repeat(Math.max(full.length - 4, 2))}${full.slice(-4)}`;

function paginate<T extends { id: string }>(items: T[], request: Request) {
  const query = new URL(request.url).searchParams;
  const limit = Math.min(Math.max(Number(query.get("limit") ?? 50) || 50, 1), 200);
  const cursor = query.get("cursor");
  const start = cursor ? items.findIndex((item) => item.id === cursor) + 1 : 0;
  const slice = items.slice(start, start + limit);
  const last = slice[slice.length - 1];
  return { items: slice, next_cursor: start + limit < items.length && last ? last.id : null };
}

function adminOf(request: Request) {
  const auth = authenticate(request);
  if (!auth.ok) return { error: auth.response };
  if (!auth.roles.includes("ADMIN")) return { error: problem(403, "FORBIDDEN", "Cần quyền Admin") };
  return { userId: auth.grant.userId };
}

const adminView = (payout: Payout): S["ResalePayoutResponse"] => {
  const { account_full: _full, ...rest } = payout;
  void _full;
  return rest;
};

/** Người bán không thấy ghi chú nội bộ của Admin (lý do tạm giữ / từ chối / sung công). */
const sellerView = (payout: Payout): S["ResalePayoutResponse"] => ({
  ...adminView(payout),
  hold_reason: null,
  held_from: null,
  reject_reason: null,
  resolution_note: null,
});

const cashOf = () =>
  fin().settlements.reduce((t, s) => t + Number(s.amount_vnd), 0) -
  [...fin().resalePayouts.values()]
    .filter((p) => p.status === "PAID" || p.unclaimed_resolution === "RETURNED")
    .reduce((t, p) => t + Number(p.payout_amount_vnd), 0);

type Reply = HttpResponse<never>;

function transition(action: string) {
  return async ({
    request,
    params,
  }: {
    request: Request;
    params: { id: string };
  }): Promise<Reply> => {
    const admin = adminOf(request);
    if (admin.error) return admin.error;
    const payout = fin().resalePayouts.get(String(params.id));
    if (!payout) return problem(404, "RESALE_PAYOUT_NOT_FOUND", "Không tìm thấy payout");
    const body = ((await request.json().catch(() => ({}))) ?? {}) as Record<
      string,
      string | undefined
    >;
    const bad = (code = "INVALID_PAYOUT_STATE") =>
      problem(409, code, "Trạng thái hiện tại không cho phép thao tác này");
    const needReason = () =>
      (body.reason ?? "").trim().length < 3
        ? problem(400, "INVALID_INPUT", "Cần lý do (ít nhất 3 ký tự)")
        : null;
    const reference = () => {
      const ref = (body.bank_reference ?? "").trim();
      if (ref.length < 3) return problem(400, "BANK_REFERENCE_REQUIRED", "Cần mã giao dịch");
      const used = [...fin().resalePayouts.values()].some((p) => p.bank_reference === ref);
      return used ? problem(409, "DUPLICATE_BANK_REFERENCE", "Mã giao dịch đã được ghi nhận") : ref;
    };
    const now = new Date().toISOString();
    const snapshotSeller = () => {
      const seller = fin().sellerAccounts.get(payout.seller_id);
      if (!seller) return null;
      payout.bank = {
        bank_code: seller.bank_code,
        bank_name: seller.bank_name,
        account_holder_name: seller.account_holder_name,
        account_number_last4: seller.account_number_masked.slice(-4),
      };
      payout.account_full = seller.full;
      return seller;
    };
    const rejected = payout.status === "REJECTED";

    switch (action) {
      case "approve": {
        if (payout.status !== "PENDING_APPROVAL") return bad();
        if (!snapshotSeller()) {
          return problem(409, "SELLER_ACCOUNT_REQUIRED", "Người bán chưa có tài khoản nhận tiền");
        }
        Object.assign(payout, { status: "APPROVED", approved_at: now });
        break;
      }
      case "hold": {
        if (payout.status !== "PENDING_APPROVAL" && payout.status !== "APPROVED") return bad();
        const missing = needReason();
        if (missing) return missing;
        Object.assign(payout, {
          held_from: payout.status,
          status: "ON_HOLD",
          hold_reason: body.reason,
        });
        break;
      }
      case "resume": {
        if (payout.status !== "ON_HOLD") return bad();
        Object.assign(payout, {
          status: payout.held_from ?? "PENDING_APPROVAL",
          held_from: null,
          hold_reason: null,
        });
        break;
      }
      case "reject": {
        if (payout.status === "PAID" || rejected) return bad();
        const missing = needReason();
        if (missing) return missing;
        Object.assign(payout, {
          status: "REJECTED",
          reject_reason: body.reason,
          hold_reason: null,
          held_from: null,
          bank: null,
          account_full: undefined,
        });
        break;
      }
      case "pay": {
        if (payout.status !== "APPROVED") return bad();
        const ref = reference();
        if (typeof ref !== "string") return ref;
        if (cashOf() < Number(payout.payout_amount_vnd)) {
          return problem(409, "INSUFFICIENT_PLATFORM_CASH", "Quỹ sàn không đủ");
        }
        Object.assign(payout, {
          status: "PAID",
          paid_at: now,
          bank_reference: ref,
          note: body.note ?? null,
        });
        break;
      }
      case "forfeit": {
        if (!rejected || payout.unclaimed_resolution) return bad();
        const missing = needReason();
        if (missing) return missing;
        Object.assign(payout, { unclaimed_resolution: "FORFEITED", resolution_note: body.reason });
        break;
      }
      case "return": {
        if (!rejected || payout.unclaimed_resolution) return bad();
        if (!snapshotSeller()) {
          return problem(409, "SELLER_ACCOUNT_REQUIRED", "Người bán chưa có tài khoản nhận tiền");
        }
        payout.unclaimed_resolution = "RETURN_APPROVED";
        break;
      }
      case "return-pay": {
        if (!rejected || payout.unclaimed_resolution !== "RETURN_APPROVED") return bad();
        const ref = reference();
        if (typeof ref !== "string") return ref;
        if (cashOf() < Number(payout.payout_amount_vnd)) {
          return problem(409, "INSUFFICIENT_PLATFORM_CASH", "Quỹ sàn không đủ");
        }
        Object.assign(payout, {
          unclaimed_resolution: "RETURNED",
          paid_at: now,
          bank_reference: ref,
        });
        break;
      }
    }
    payout.version += 1;
    return HttpResponse.json(adminView(payout), { status: 201 }) as unknown as Reply;
  };
}

export const resalePayoutHandlers = [
  api.get("/v1/me/payout-account", ({ request }) => {
    const auth = authenticate(request);
    if (!auth.ok) return auth.response;
    const account = fin().sellerAccounts.get(auth.grant.userId);
    if (!account) return problem(404, "SELLER_ACCOUNT_NOT_FOUND", "Chưa có tài khoản nhận tiền");
    const { full: _full, ...rest } = account;
    void _full;
    return HttpResponse.json(rest);
  }),

  api.put("/v1/me/payout-account", async ({ request }) => {
    const auth = authenticate(request);
    if (!auth.ok) return auth.response;
    const body = await request.json();
    const number = String(body.account_number ?? "").replace(/[\s-]+/g, "");
    if (!ACCOUNT_RE.test(number)) {
      return problem(400, "INVALID_BANK_ACCOUNT_NUMBER", "Số tài khoản không hợp lệ");
    }
    if (!BANK_CODE_RE.test(String(body.bank_code ?? ""))) {
      return problem(400, "INVALID_INPUT", "Mã ngân hàng không hợp lệ");
    }
    const previous = fin().sellerAccounts.get(auth.grant.userId);
    const account = {
      user_id: auth.grant.userId,
      bank_code: body.bank_code,
      bank_name: body.bank_name,
      account_holder_name: body.account_holder_name,
      account_number_masked: mask(number),
      version: (previous?.version ?? 0) + 1,
      full: number,
    };
    fin().sellerAccounts.set(auth.grant.userId, account);
    const { full: _full, ...rest } = account;
    void _full;
    return HttpResponse.json(rest);
  }),

  api.get("/v1/me/resale-payouts", ({ request }) => {
    const auth = authenticate(request);
    if (!auth.ok) return auth.response;
    const rows = [...fin().resalePayouts.values()]
      .filter((p) => p.seller_id === auth.grant.userId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map(sellerView);
    return HttpResponse.json(paginate(rows, request));
  }),

  api.get("/v1/admin/resale-payouts", ({ request }) => {
    const admin = adminOf(request);
    if (admin.error) return admin.error;
    const query = new URL(request.url).searchParams;
    const status = query.get("status");
    const resolution = query.get("resolution");
    const rows = [...fin().resalePayouts.values()]
      .filter((p) => !status || p.status === status)
      .filter((p) => {
        if (!resolution) return true;
        if (resolution === "UNRESOLVED") return p.status === "REJECTED" && !p.unclaimed_resolution;
        return p.unclaimed_resolution === resolution;
      })
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map(adminView);
    return HttpResponse.json(paginate(rows, request));
  }),

  api.get("/v1/admin/resale-payouts/{id}", ({ request, params }) => {
    const admin = adminOf(request);
    if (admin.error) return admin.error;
    const payout = fin().resalePayouts.get(params.id);
    return payout
      ? HttpResponse.json(adminView(payout))
      : problem(404, "RESALE_PAYOUT_NOT_FOUND", "Không tìm thấy payout");
  }),

  api.get("/v1/admin/resale-payouts/{id}/bank-details", ({ request, params }) => {
    const admin = adminOf(request);
    if (admin.error) return admin.error;
    const payout = fin().resalePayouts.get(params.id);
    if (!payout) return problem(404, "RESALE_PAYOUT_NOT_FOUND", "Không tìm thấy payout");
    if (!payout.bank || !payout.account_full) {
      return problem(409, "INVALID_PAYOUT_STATE", "Payout chưa có tài khoản đã chụp");
    }
    return HttpResponse.json({
      payout_id: payout.id,
      bank_code: payout.bank.bank_code,
      bank_name: payout.bank.bank_name,
      account_holder_name: payout.bank.account_holder_name,
      account_number: payout.account_full,
      payout_amount_vnd: payout.payout_amount_vnd,
      transfer_note: `VENTIX-RESALE-${payout.id.slice(0, 8).toUpperCase()}`,
    });
  }),

  api.post("/v1/admin/resale-payouts/{id}/approve", transition("approve")),
  api.post("/v1/admin/resale-payouts/{id}/hold", transition("hold")),
  api.post("/v1/admin/resale-payouts/{id}/resume", transition("resume")),
  api.post("/v1/admin/resale-payouts/{id}/reject", transition("reject")),
  api.post("/v1/admin/resale-payouts/{id}/unclaimed/forfeit", transition("forfeit")),
  api.post("/v1/admin/resale-payouts/{id}/unclaimed/return", transition("return")),
  api.post("/v1/admin/resale-payouts/{id}/unclaimed/return/pay", transition("return-pay")),
  api.post("/v1/admin/resale-payouts/{id}/pay", transition("pay")),
];
