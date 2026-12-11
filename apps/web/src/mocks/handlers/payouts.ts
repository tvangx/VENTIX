import { HttpResponse } from "msw";
import { SERVICE_PREFIX, type FinancePaths, type FinanceSchemas } from "@/lib/api";
import { mockId, splitVat, state, type MockFinanceState } from "../db";
import { authenticate, mockService, problem } from "./typed";

// Quyết toán (T-406) trong mock: doanh thu lấy từ đơn đã thanh toán (CONFIRMED) của sự kiện, phí sàn
// 5%, không có thời gian chờ sau sự kiện. Trạng thái payout đi đúng state machine của finance.

const api = mockService<FinancePaths>(SERVICE_PREFIX.finance);
type S = FinanceSchemas["schemas"];
type Account = MockFinanceState["defaultAccounts"] extends Map<string, infer A> ? A : never;
type MockPayout = MockFinanceState["payouts"] extends Map<string, infer P> ? P : never;

const FEE_RATE = 0.05;
const ACCOUNT_RE = /^[A-Za-z0-9]{6,34}$/;
const BANK_CODE_RE = /^[A-Za-z0-9_-]{2,32}$/;
const fin = () => state.finance;

/** Phân trang theo con trỏ là id của phần tử cuối trang trước (như finance thật). */
function paginate<T extends { id: string }>(items: T[], request: Request) {
  const query = new URL(request.url).searchParams;
  const limit = Math.min(Math.max(Number(query.get("limit") ?? 50) || 50, 1), 200);
  const cursor = query.get("cursor");
  const start = cursor ? items.findIndex((item) => item.id === cursor) + 1 : 0;
  const slice = items.slice(start, start + limit);
  const last = slice[slice.length - 1];
  return { items: slice, next_cursor: start + limit < items.length && last ? last.id : null };
}

const mask = (full: string) => `${"*".repeat(Math.max(full.length - 4, 2))}${full.slice(-4)}`;

function organizerOf(request: Request) {
  const auth = authenticate(request);
  if (!auth.ok) return { error: auth.response };
  if (!auth.grant.organizerId || !auth.roles.includes("ORGANIZER")) {
    return { error: problem(403, "FORBIDDEN", "Cần quyền ban tổ chức") };
  }
  return { organizerId: auth.grant.organizerId, userId: auth.grant.userId };
}

function adminOf(request: Request) {
  const auth = authenticate(request);
  if (!auth.ok) return { error: auth.response };
  if (!auth.roles.includes("ADMIN")) return { error: problem(403, "FORBIDDEN", "Cần quyền Admin") };
  return { userId: auth.grant.userId };
}

function toAccount(
  body: S["UpsertOrganizerBankAccountDto"],
  organizerId: string,
  eventId: string | null,
  userId: string,
  previous: Account | undefined,
): Account | Response {
  const full = String(body.account_number ?? "").replace(/\s+/g, "");
  if (!ACCOUNT_RE.test(full)) {
    return problem(400, "INVALID_BANK_ACCOUNT_NUMBER", "Số tài khoản không hợp lệ");
  }
  if (!BANK_CODE_RE.test(body.bank_code ?? ""))
    return problem(400, "INVALID_INPUT", "Mã ngân hàng");
  const now = new Date().toISOString();
  return {
    id: previous?.id ?? mockId("71000000"),
    organizer_id: organizerId,
    event_id: eventId,
    scope: eventId ? "EVENT_OVERRIDE" : "ORGANIZER_DEFAULT",
    bank_code: body.bank_code.toUpperCase(),
    bank_name: body.bank_name,
    branch_name: body.branch_name ?? null,
    account_holder_name: body.account_holder_name,
    account_number_masked: mask(full),
    account_number_last4: full.slice(-4),
    tax_code: body.tax_code ?? null,
    note: body.note ?? null,
    updated_by: userId,
    created_at: previous?.created_at ?? now,
    updated_at: now,
    version: (previous?.version ?? 0) + 1,
    full,
  } as Account;
}

const publicAccount = (account: Account | undefined) => {
  if (!account) return null;
  const { full: _full, ...rest } = account;
  void _full;
  return rest;
};

function effectiveAccount(organizerId: string, eventId: string) {
  const override = fin().eventAccounts.get(eventId);
  const fallback = fin().defaultAccounts.get(organizerId);
  return override
    ? { source: "EVENT_OVERRIDE" as const, account: override }
    : fallback
      ? { source: "ORGANIZER_DEFAULT" as const, account: fallback }
      : null;
}

/** Đơn đã thanh toán của sự kiện chưa nằm trong đợt quyết toán nào. */
function unsettledOrders(eventId: string) {
  return [...state.orders.values()].filter(
    (order) =>
      order.event_id === eventId &&
      order.status === "CONFIRMED" &&
      !fin().settledOrders.has(order.id),
  );
}

function breakdown(eventId: string) {
  const orders = unsettledOrders(eventId);
  let gross = 0;
  let ticketNet = 0;
  let merchNet = 0;
  for (const order of orders) {
    gross += order.total_amount_vnd;
    ticketNet += Number(splitVat(order.ticket_amount_vnd).net);
    merchNet += Number(splitVat(order.merch_amount_vnd).net);
  }
  const net = ticketNet + merchNet;
  const fee = Math.round(net * FEE_RATE);
  return { orders, gross, net, vat: gross - net, ticketNet, merchNet, fee, share: net - fee };
}

const ACTIVE: S["PayoutResponse"]["status"][] = ["PENDING_APPROVAL", "APPROVED", "ON_HOLD"];

function activePayout(eventId: string) {
  return [...fin().payouts.values()].find(
    (payout) => payout.event_id === eventId && ACTIVE.includes(payout.status),
  );
}

function summary(organizerId: string, eventId: string): S["EventPayoutSummaryResponse"] | null {
  const event = state.organizer.events.get(eventId);
  if (!event || event.organizer_id !== organizerId) return null;
  const b = breakdown(eventId);
  const bank = effectiveAccount(organizerId, eventId);
  const active = activePayout(eventId);
  const ended = Date.parse(event.end_at) <= Date.now();
  const reason =
    event.status === "CANCELLED"
      ? "EVENT_CANCELLED"
      : active
        ? "ACTIVE_PAYOUT_EXISTS"
        : !ended
          ? "EVENT_NOT_ENDED"
          : !bank
            ? "NO_BANK_ACCOUNT"
            : b.orders.length === 0
              ? "NO_UNSETTLED_REVENUE"
              : null;
  const paid = [...fin().payouts.values()].filter(
    (p) => p.event_id === eventId && p.status === "PAID",
  );
  return {
    event_id: eventId,
    organizer_id: organizerId,
    title: event.title,
    event_status: event.status === "CANCELLED" ? "CANCELLED" : "APPROVED",
    end_at: event.end_at,
    payout_eligible_at: event.end_at,
    eligible_now: reason === null,
    ineligible_reason: reason,
    active_payout_id: active?.id ?? null,
    active_payout_status: active?.status ?? null,
    effective_bank_source: bank?.source ?? null,
    effective_bank_account: publicAccount(bank?.account),
    unsettled: {
      record_count: b.orders.length,
      gross_vnd: String(b.gross),
      vat_vnd: String(b.vat),
      net_vnd: String(b.net),
      ticket_net_vnd: String(b.ticketNet),
      merch_net_vnd: String(b.merchNet),
      platform_fee_rate: FEE_RATE,
      estimated_platform_fee_vnd: String(b.fee),
      estimated_organizer_share_vnd: String(b.share),
    },
    open_clawback_available_vnd: "0",
    total_paid_vnd: String(paid.reduce((sum, p) => sum + Number(p.payout_amount_vnd), 0)),
    total_pending_vnd: active?.payout_amount_vnd ?? "0",
  } as S["EventPayoutSummaryResponse"];
}

function createPayout(
  organizerId: string,
  eventId: string,
  userId: string,
  note?: string,
): MockPayout | null {
  const bank = effectiveAccount(organizerId, eventId);
  const b = breakdown(eventId);
  if (!bank || b.orders.length === 0) return null;
  const now = new Date().toISOString();
  const id = mockId("72000000");
  for (const order of b.orders) fin().settledOrders.add(order.id);
  const payout = {
    id,
    organizer_id: organizerId,
    event_title: state.organizer.events.get(eventId)?.title ?? null,
    event_id: eventId,
    status: "PENDING_APPROVAL",
    ledger_accrued: false,
    gross_vnd: String(b.gross),
    vat_vnd: String(b.vat),
    net_vnd: String(b.net),
    ticket_net_vnd: String(b.ticketNet),
    merch_net_vnd: String(b.merchNet),
    platform_fee_rate: FEE_RATE,
    platform_fee_vnd: String(b.fee),
    organizer_share_vnd: String(b.share),
    clawback_deducted_vnd: "0",
    payout_amount_vnd: String(b.share),
    record_count: b.orders.length,
    period_start: now,
    period_end: now,
    bank_account_source: bank.source,
    bank_account_id: bank.account.id,
    bank_snapshot: {
      bank_code: bank.account.bank_code,
      bank_name: bank.account.bank_name,
      branch_name: bank.account.branch_name,
      account_holder_name: bank.account.account_holder_name,
      account_number_masked: bank.account.account_number_masked,
      account_number_last4: bank.account.account_number_last4,
      tax_code: bank.account.tax_code,
    },
    requested_by: userId,
    approved_by: null,
    approved_at: null,
    paid_by: null,
    paid_at: null,
    bank_reference: null,
    transfer_mode: null,
    hold_reason: null,
    rejection_reason: null,
    cancellation_reason: null,
    note: note ?? null,
    created_at: now,
    updated_at: now,
    version: 1,
    items: b.orders.map((order) => {
      const net = Number(splitVat(order.total_amount_vnd).net);
      const fee = Math.round(net * FEE_RATE);
      return {
        id: mockId("73000000"),
        revenue_record_id: mockId("74000000"),
        order_id: order.id,
        category: order.merch_amount_vnd > 0 && order.ticket_amount_vnd === 0 ? "MERCH" : "TICKET",
        gross_vnd: String(order.total_amount_vnd),
        net_vnd: String(net),
        vat_vnd: String(order.total_amount_vnd - net),
        platform_fee_vnd: String(fee),
        organizer_share_vnd: String(net - fee),
        created_at: now,
      };
    }),
    clawback_offsets: [],
    full: bank.account.full,
  } as MockPayout;
  fin().payouts.set(id, payout);
  return payout;
}

const view = (payout: MockPayout) => {
  const { full: _full, ...rest } = payout;
  void _full;
  return rest;
};
const listView = (payout: MockPayout) => {
  const { items: _items, clawback_offsets: _offsets, ...rest } = view(payout);
  void _items;
  void _offsets;
  return rest;
};

/** Trạng thái được phép trước mỗi thao tác (giống payout-state.ts của finance). */
const FROM: Record<string, S["PayoutResponse"]["status"][]> = {
  approve: ["PENDING_APPROVAL"],
  reject: ["PENDING_APPROVAL"],
  hold: ["PENDING_APPROVAL", "APPROVED"],
  "release-hold": ["ON_HOLD"],
  cancel: ["PENDING_APPROVAL", "APPROVED", "ON_HOLD"],
  pay: ["APPROVED"],
};

/** Kết quả mọi nhánh cùng kiểu (body đã đúng PayoutResponse) để dùng chung cho 6 endpoint. */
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
    const payout = fin().payouts.get(String(params.id));
    if (!payout) return problem(404, "PAYOUT_NOT_FOUND", "Không tìm thấy đợt quyết toán");
    if (!FROM[action]?.includes(payout.status)) {
      return problem(409, "PAYOUT_CONFLICT", "Trạng thái không cho phép thao tác này");
    }
    const body = ((await request.json().catch(() => ({}))) ?? {}) as Record<
      string,
      string | undefined
    >;
    const now = new Date().toISOString();
    const releaseOrders = () => {
      for (const item of payout.items) fin().settledOrders.delete(item.order_id);
    };
    switch (action) {
      case "approve":
        Object.assign(payout, {
          status: "APPROVED",
          approved_by: admin.userId,
          approved_at: now,
          ledger_accrued: true,
        });
        break;
      case "reject":
        if (!body.reason) return problem(400, "INVALID_INPUT", "Cần lý do");
        Object.assign(payout, { status: "REJECTED", rejection_reason: body.reason });
        releaseOrders();
        break;
      case "hold":
        if (!body.reason) return problem(400, "INVALID_INPUT", "Cần lý do");
        Object.assign(payout, { status: "ON_HOLD", hold_reason: body.reason });
        break;
      case "release-hold":
        Object.assign(payout, {
          status: payout.approved_at ? "APPROVED" : "PENDING_APPROVAL",
          hold_reason: null,
        });
        break;
      case "cancel":
        if (!body.reason) return problem(400, "INVALID_INPUT", "Cần lý do");
        Object.assign(payout, { status: "CANCELLED", cancellation_reason: body.reason });
        releaseOrders();
        break;
      case "pay": {
        // Như finance: chỉ chi khi quỹ sàn (tiền cổng đã về trừ phần đã chi) đủ tiền.
        const cash =
          fin().settlements.reduce((t, row) => t + Number(row.amount_vnd), 0) -
          [...fin().payouts.values()]
            .filter((p) => p.status === "PAID")
            .reduce((t, p) => t + Number(p.payout_amount_vnd), 0);
        if (body.transfer_mode !== "DEMO_SIMULATED" && cash < Number(payout.payout_amount_vnd)) {
          return problem(409, "INSUFFICIENT_PLATFORM_CASH", "Quỹ sàn không đủ");
        }
        Object.assign(payout, {
          status: "PAID",
          paid_by: admin.userId,
          paid_at: now,
          transfer_mode: body.transfer_mode ?? "MANUAL_BANK",
          bank_reference: body.bank_reference ?? null,
        });
        break;
      }
    }
    payout.updated_at = now;
    payout.version += 1;
    return HttpResponse.json(listView(payout)) as unknown as Reply;
  };
}

export const payoutHandlers = [
  // ---------- Ban tổ chức ----------
  api.get("/v1/organizer/payout-accounts", ({ request }) => {
    const org = organizerOf(request);
    if (org.error) return org.error;
    return HttpResponse.json({
      organizer_id: org.organizerId,
      default_account: publicAccount(fin().defaultAccounts.get(org.organizerId)),
      event_overrides: [...fin().eventAccounts.values()]
        .filter((a) => a.organizer_id === org.organizerId)
        .map((a) => publicAccount(a) as S["OrganizerBankAccountResponse"]),
    } as S["OrganizerBankAccountListResponse"]);
  }),

  api.put("/v1/organizer/payout-accounts/default", async ({ request }) => {
    const org = organizerOf(request);
    if (org.error) return org.error;
    const body = await request.json();
    const saved = toAccount(
      body,
      org.organizerId,
      null,
      org.userId,
      fin().defaultAccounts.get(org.organizerId),
    );
    if (saved instanceof Response) return saved;
    fin().defaultAccounts.set(org.organizerId, saved);
    return HttpResponse.json(publicAccount(saved) as S["OrganizerBankAccountResponse"]);
  }),

  api.get("/v1/organizer/events/{eventId}/payout-account", ({ request, params }) => {
    const org = organizerOf(request);
    if (org.error) return org.error;
    const bank = effectiveAccount(org.organizerId, params.eventId);
    return HttpResponse.json({
      event_id: params.eventId,
      organizer_id: org.organizerId,
      effective_source: bank?.source ?? null,
      effective_account: publicAccount(bank?.account),
      event_override: publicAccount(fin().eventAccounts.get(params.eventId)),
      organizer_default: publicAccount(fin().defaultAccounts.get(org.organizerId)),
    } as S["EventBankAccountResolutionResponse"]);
  }),

  api.put("/v1/organizer/events/{eventId}/payout-account", async ({ request, params }) => {
    const org = organizerOf(request);
    if (org.error) return org.error;
    const body = await request.json();
    const saved = toAccount(
      body,
      org.organizerId,
      params.eventId,
      org.userId,
      fin().eventAccounts.get(params.eventId),
    );
    if (saved instanceof Response) return saved;
    fin().eventAccounts.set(params.eventId, saved);
    return HttpResponse.json(publicAccount(saved) as S["OrganizerBankAccountResponse"]);
  }),

  api.delete("/v1/organizer/events/{eventId}/payout-account", ({ request, params }) => {
    const org = organizerOf(request);
    if (org.error) return org.error;
    const deleted = fin().eventAccounts.delete(params.eventId);
    return HttpResponse.json({ deleted, event_id: params.eventId });
  }),

  api.get("/v1/organizer/events/{eventId}/payout-summary", ({ request, params }) => {
    const org = organizerOf(request);
    if (org.error) return org.error;
    const result = summary(org.organizerId, params.eventId);
    return result
      ? HttpResponse.json(result)
      : problem(404, "EVENT_NOT_FOUND", "Không tìm thấy sự kiện");
  }),

  api.post("/v1/organizer/events/{eventId}/payouts", async ({ request, params }) => {
    const org = organizerOf(request);
    if (org.error) return org.error;
    const current = summary(org.organizerId, params.eventId);
    if (!current) return problem(404, "EVENT_NOT_FOUND", "Không tìm thấy sự kiện");
    if (!current.eligible_now) return problem(409, "NOT_READY", current.ineligible_reason ?? "");
    const body = (await request.json().catch(() => ({}))) as { note?: string };
    const payout = createPayout(org.organizerId, params.eventId, org.userId, body?.note);
    return payout
      ? HttpResponse.json(listView(payout), { status: 201 })
      : problem(409, "NOT_READY", "");
  }),

  api.get("/v1/organizer/clawbacks", ({ request }) => {
    const org = organizerOf(request);
    if (org.error) return org.error;
    const items = fin().clawbacks.filter((c) => c.organizer_id === org.organizerId);
    return HttpResponse.json({ items, next_cursor: null });
  }),

  api.get("/v1/organizer/payouts", ({ request }) => {
    const org = organizerOf(request);
    if (org.error) return org.error;
    const status = new URL(request.url).searchParams.get("status");
    const items = [...fin().payouts.values()]
      .filter((p) => p.organizer_id === org.organizerId && (!status || p.status === status))
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map(listView);
    return HttpResponse.json({ items, next_cursor: null } as S["PayoutPageResponse"]);
  }),

  api.get("/v1/organizer/payouts/{id}", ({ request, params }) => {
    const org = organizerOf(request);
    if (org.error) return org.error;
    const payout = fin().payouts.get(params.id);
    if (!payout || payout.organizer_id !== org.organizerId) {
      return problem(404, "PAYOUT_NOT_FOUND", "Không tìm thấy đợt quyết toán");
    }
    return HttpResponse.json(view(payout) as S["PayoutDetailResponse"]);
  }),

  // ---------- Admin ----------
  api.get("/v1/admin/finance/overview", ({ request }) => {
    const admin = adminOf(request);
    if (admin.error) return admin.error;
    const payouts = [...fin().payouts.values()];
    const sum = (
      rows: MockPayout[],
      key: "payout_amount_vnd" | "gross_vnd" | "net_vnd" | "platform_fee_vnd",
    ) => String(rows.reduce((total, row) => total + Number(row[key]), 0));
    const statuses = [...new Set(payouts.map((p) => p.status))];
    const unsettledEvents = [...state.organizer.events.keys()]
      .map(breakdown)
      .filter((b) => b.orders.length > 0);
    const paid = payouts.filter((p) => p.status === "PAID");
    const settledCash = fin().settlements.reduce((t, s) => t + Number(s.amount_vnd), 0);
    // Phải thu theo cổng: doanh thu đã xác nhận (mock gán VNPAY) trừ phần cổng đã chuyển về + phí.
    const confirmed = [...state.orders.values()]
      .filter((o) => o.status === "CONFIRMED")
      .reduce((t, o) => t + o.total_amount_vnd, 0);
    const providers = ["VNPAY", "MOMO", "MOCK"] as const;
    const providerReceivable = providers
      .map((provider) => ({
        provider,
        total:
          (provider === "VNPAY" ? confirmed : 0) -
          fin()
            .settlements.filter((s) => s.provider === provider)
            .reduce((t, s) => t + Number(s.amount_vnd) + Number(s.fee_amount_vnd ?? 0), 0),
      }))
      .filter((p) => p.total !== 0);
    return HttpResponse.json({
      config: {
        platform_fee_rate: FEE_RATE,
        payout_hold_hours: 0,
        vat_rate_ticket: 0.1,
        vat_rate_merch: 0.1,
        bank_encryption_configured: true,
      },
      platform_account: fin().platformAccount,
      ledger: {
        provider_receivable_vnd: String(
          fin().providerReceivable ?? providerReceivable.reduce((t, p) => t + p.total, 0),
        ),
        provider_receivable_by_provider:
          fin().providerReceivable === null
            ? providerReceivable.map((p) => ({
                provider: p.provider,
                balance_vnd: String(p.total),
              }))
            : [{ provider: "VNPAY" as const, balance_vnd: String(fin().providerReceivable) }],
        provider_receivable_unallocated_vnd: "0",
        payment_gateway_fee_expense_vnd: String(
          fin().settlements.reduce((t, s) => t + Number(s.fee_amount_vnd ?? 0), 0),
        ),
        platform_cash_vnd: String(settledCash - Number(sum(paid, "payout_amount_vnd"))),
        unallocated_revenue_ticket_vnd: "0",
        unallocated_revenue_merch_vnd: "0",
        unallocated_net_revenue_vnd: String(unsettledEvents.reduce((t, b) => t + b.net, 0)),
        vat_payable_ticket_vnd: "0",
        vat_payable_merch_vnd: "0",
        vat_payable_total_vnd: sum(payouts, "gross_vnd"),
        platform_fee_revenue_vnd: sum(paid, "platform_fee_vnd"),
        organizer_payable_vnd: sum(
          payouts.filter((p) => p.status === "APPROVED"),
          "payout_amount_vnd",
        ),
        organizer_clawback_vnd: "0",
        seller_payable_vnd: String(
          [...fin().resalePayouts.values()]
            .filter(
              (p) =>
                p.status === "PENDING_APPROVAL" ||
                p.status === "APPROVED" ||
                p.status === "ON_HOLD",
            )
            .reduce((t, p) => t + Number(p.payout_amount_vnd), 0),
        ),
        unclaimed_seller_funds_vnd: String(
          [...fin().resalePayouts.values()]
            .filter((p) => p.status === "REJECTED" && !p.unclaimed_resolution)
            .reduce((t, p) => t + Number(p.payout_amount_vnd), 0),
        ),
        platform_other_income_vnd: "0",
      },
      unsettled_revenue: {
        event_count: unsettledEvents.length,
        record_count: unsettledEvents.reduce((t, b) => t + b.orders.length, 0),
        gross_vnd: String(unsettledEvents.reduce((t, b) => t + b.gross, 0)),
        vat_vnd: String(unsettledEvents.reduce((t, b) => t + b.vat, 0)),
        net_vnd: String(unsettledEvents.reduce((t, b) => t + b.net, 0)),
        estimated_platform_fee_vnd: String(unsettledEvents.reduce((t, b) => t + b.fee, 0)),
        estimated_organizer_share_vnd: String(unsettledEvents.reduce((t, b) => t + b.share, 0)),
      },
      payouts_by_status: statuses.map((status) => {
        const rows = payouts.filter((p) => p.status === status);
        return {
          status,
          count: rows.length,
          gross_vnd: sum(rows, "gross_vnd"),
          net_vnd: sum(rows, "net_vnd"),
          platform_fee_vnd: sum(rows, "platform_fee_vnd"),
          organizer_share_vnd: sum(rows, "payout_amount_vnd"),
          clawback_deducted_vnd: "0",
          payout_amount_vnd: sum(rows, "payout_amount_vnd"),
        };
      }),
      open_clawbacks: {
        open_count: 0,
        outstanding_vnd: "0",
        reserved_vnd: "0",
        available_vnd: "0",
      },
    } as S["AdminFinanceOverviewResponse"]);
  }),

  api.get("/v1/admin/finance/platform-account", ({ request }) => {
    const admin = adminOf(request);
    if (admin.error) return admin.error;
    return HttpResponse.json({
      account: fin().platformAccount,
    } as S["PlatformAccountEnvelopeResponse"]);
  }),

  api.put("/v1/admin/finance/platform-account", async ({ request }) => {
    const admin = adminOf(request);
    if (admin.error) return admin.error;
    const body = await request.json();
    const full = String(body.account_number ?? "");
    if (!ACCOUNT_RE.test(full))
      return problem(400, "INVALID_BANK_ACCOUNT_NUMBER", "Số tài khoản không hợp lệ");
    const now = new Date().toISOString();
    const account = {
      id: fin().platformAccount?.id ?? mockId("75000000"),
      is_active: true,
      bank_code: body.bank_code,
      bank_name: body.bank_name,
      branch_name: body.branch_name ?? null,
      account_holder_name: body.account_holder_name,
      account_number_masked: mask(full),
      account_number_last4: full.slice(-4),
      gateway_provider: body.gateway_provider,
      gateway_merchant_label: body.gateway_merchant_label ?? null,
      note: body.note ?? null,
      updated_by: admin.userId,
      created_at: fin().platformAccount?.created_at ?? now,
      updated_at: now,
      version: (fin().platformAccount?.version ?? 0) + 1,
    } as S["PlatformBankAccountResponse"];
    fin().platformAccount = account;
    return HttpResponse.json(account);
  }),

  api.get("/v1/admin/finance/events", ({ request }) => {
    const admin = adminOf(request);
    if (admin.error) return admin.error;
    const items = [...state.organizer.events.values()]
      .filter((event) => event.status !== "DRAFT")
      .map((event) => {
        const b = breakdown(event.id);
        const bank = effectiveAccount(event.organizer_id, event.id);
        const active = activePayout(event.id);
        const all = [...fin().payouts.values()].filter((p) => p.event_id === event.id);
        return {
          event_id: event.id,
          organizer_id: event.organizer_id,
          title: event.title,
          status: event.status === "CANCELLED" ? "CANCELLED" : "APPROVED",
          start_at: event.start_at,
          end_at: event.end_at,
          cancelled_at: null,
          has_bank_account: Boolean(bank),
          bank_account_source: bank?.source ?? null,
          bank_account_masked: bank?.account.account_number_masked ?? null,
          gross_vnd: String(b.gross + all.reduce((t, p) => t + Number(p.gross_vnd), 0)),
          vat_vnd: String(b.vat),
          net_vnd: String(b.net + all.reduce((t, p) => t + Number(p.net_vnd), 0)),
          unsettled_net_vnd: String(b.net),
          unsettled_record_count: b.orders.length,
          paid_payout_vnd: String(
            all
              .filter((p) => p.status === "PAID")
              .reduce((t, p) => t + Number(p.payout_amount_vnd), 0),
          ),
          active_payout_id: active?.id ?? null,
          active_payout_status: active?.status ?? null,
        };
      });
    return HttpResponse.json({ items, next_cursor: null } as S["AdminFinanceEventsPageResponse"]);
  }),

  api.get("/v1/admin/finance/settlements", ({ request }) => {
    const admin = adminOf(request);
    if (admin.error) return admin.error;
    return HttpResponse.json(paginate([...fin().settlements].reverse(), request));
  }),

  api.get("/v1/admin/finance/discrepancies", ({ request }) => {
    const admin = adminOf(request);
    if (admin.error) return admin.error;
    const query = new URL(request.url).searchParams;
    const cursor = query.get("cursor");
    const rows = fin().discrepancies;
    if (cursor && !rows.some((row) => row.id === cursor)) {
      return problem(400, "INVALID_CURSOR", "Cursor không hợp lệ");
    }
    const limit = Number(query.get("limit")) || 20;
    const start = cursor ? rows.findIndex((row) => row.id === cursor) + 1 : 0;
    const items = rows.slice(start, start + limit);
    const last = items[items.length - 1];
    return HttpResponse.json({
      items,
      next_cursor: start + limit < rows.length && last ? last.id : null,
    });
  }),

  api.post("/v1/admin/finance/settlements", async ({ request }) => {
    const admin = adminOf(request);
    if (admin.error) return admin.error;
    if (!fin().platformAccount) {
      return problem(409, "PLATFORM_ACCOUNT_NOT_CONFIGURED", "Chưa cấu hình tài khoản sàn");
    }
    const body = await request.json();
    if (!/^[1-9]\d{0,17}$/.test(String(body.amount_vnd)))
      return problem(400, "INVALID_AMOUNT", "Số tiền");
    if (body.fee_amount_vnd !== undefined && !/^(0|[1-9]\d{0,17})$/.test(body.fee_amount_vnd)) {
      return problem(400, "INVALID_AMOUNT", "Phí cổng");
    }
    if (String(body.bank_reference ?? "").trim().length < 3) {
      return problem(400, "INVALID_INPUT", "Mã giao dịch ngân hàng tối thiểu 3 ký tự");
    }
    if (fin().settlements.some((row) => row.bank_reference === body.bank_reference)) {
      return problem(409, "DUPLICATE_BANK_REFERENCE", "Mã giao dịch đã được ghi nhận");
    }
    const receivable = fin().providerReceivable;
    const settled = Number(body.amount_vnd) + Number(body.fee_amount_vnd ?? 0);
    if (receivable !== null && settled > receivable) {
      return problem(409, "EXCEEDS_PROVIDER_RECEIVABLE", "Vượt quá khoản cổng còn phải chuyển");
    }
    if (receivable !== null) fin().providerReceivable = receivable - settled;
    const row = {
      id: mockId("76000000"),
      provider: body.provider,
      platform_account_id: fin().platformAccount?.id ?? "",
      platform_account_snapshot: {},
      amount_vnd: String(body.amount_vnd),
      fee_amount_vnd: String(body.fee_amount_vnd ?? "0"),
      bank_reference: body.bank_reference,
      period_start: body.period_start ?? null,
      period_end: body.period_end,
      note: body.note ?? null,
      recorded_by: admin.userId,
      created_at: new Date().toISOString(),
    } as S["ProviderSettlementResponse"];
    fin().settlements.push(row);
    return HttpResponse.json(row, { status: 201 });
  }),

  api.get("/v1/admin/finance/clawbacks", ({ request }) => {
    const admin = adminOf(request);
    if (admin.error) return admin.error;
    return HttpResponse.json(paginate(fin().clawbacks, request));
  }),

  api.post("/v1/admin/finance/clawbacks/{id}/settle", async ({ request, params }) => {
    const admin = adminOf(request);
    if (admin.error) return admin.error;
    const clawback = fin().clawbacks.find((c) => c.id === params.id);
    if (!clawback) return problem(404, "CLAWBACK_NOT_FOUND", "Không tìm thấy công nợ");
    const body = await request.json();
    const amount = Number(body.amount_vnd);
    if (!(amount > 0) || amount > Number(clawback.available_to_settle_vnd)) {
      return problem(400, "INVALID_AMOUNT", "Số tiền");
    }
    clawback.settled_vnd = String(Number(clawback.settled_vnd) + amount);
    clawback.outstanding_vnd = String(Number(clawback.outstanding_vnd) - amount);
    clawback.available_to_settle_vnd = String(Number(clawback.available_to_settle_vnd) - amount);
    clawback.status = Number(clawback.outstanding_vnd) === 0 ? "SETTLED" : "PARTIALLY_SETTLED";
    clawback.version += 1;
    return HttpResponse.json(clawback);
  }),

  api.get("/v1/admin/payouts", ({ request }) => {
    const admin = adminOf(request);
    if (admin.error) return admin.error;
    const status = new URL(request.url).searchParams.get("status");
    const items = [...fin().payouts.values()]
      .filter((p) => !status || p.status === status)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map(listView);
    return HttpResponse.json({ items, next_cursor: null } as S["PayoutPageResponse"]);
  }),

  api.post("/v1/admin/payouts", async ({ request }) => {
    const admin = adminOf(request);
    if (admin.error) return admin.error;
    const body = await request.json();
    const event = state.organizer.events.get(String(body.event_id));
    if (!event) return problem(404, "EVENT_NOT_FOUND", "Không tìm thấy sự kiện");
    if (activePayout(event.id)) return problem(409, "PAYOUT_CONFLICT", "Đã có đợt đang xử lý");
    if (body.force_before_hold_end && (body.note ?? "").trim().length < 3) {
      return problem(400, "INVALID_INPUT", "Lập sớm cần ghi chú");
    }
    const payout = createPayout(event.organizer_id, event.id, admin.userId, body.note);
    return payout
      ? HttpResponse.json(listView(payout), { status: 201 })
      : problem(409, "NOT_READY", "");
  }),

  api.get("/v1/admin/payouts/{id}", ({ request, params }) => {
    const admin = adminOf(request);
    if (admin.error) return admin.error;
    const payout = fin().payouts.get(params.id);
    return payout
      ? HttpResponse.json(view(payout) as S["PayoutDetailResponse"])
      : problem(404, "PAYOUT_NOT_FOUND", "Không tìm thấy đợt quyết toán");
  }),

  api.get("/v1/admin/payouts/{id}/bank-details", ({ request, params }) => {
    const admin = adminOf(request);
    if (admin.error) return admin.error;
    const payout = fin().payouts.get(params.id);
    if (!payout) return problem(404, "PAYOUT_NOT_FOUND", "Không tìm thấy đợt quyết toán");
    return HttpResponse.json({
      payout_id: payout.id,
      organizer_id: payout.organizer_id,
      event_id: payout.event_id,
      status: payout.status,
      payout_amount_vnd: payout.payout_amount_vnd,
      bank_code: payout.bank_snapshot.bank_code,
      bank_name: payout.bank_snapshot.bank_name,
      branch_name: payout.bank_snapshot.branch_name,
      account_holder_name: payout.bank_snapshot.account_holder_name,
      account_number: payout.full,
      account_number_masked: payout.bank_snapshot.account_number_masked,
      tax_code: payout.bank_snapshot.tax_code,
    } as S["PayoutBankDetailsResponse"]);
  }),

  api.post("/v1/admin/payouts/{id}/approve", transition("approve")),
  api.post("/v1/admin/payouts/{id}/reject", transition("reject")),
  api.post("/v1/admin/payouts/{id}/hold", transition("hold")),
  api.post("/v1/admin/payouts/{id}/release-hold", transition("release-hold")),
  api.post("/v1/admin/payouts/{id}/cancel", transition("cancel")),
  api.post("/v1/admin/payouts/{id}/pay", transition("pay")),
];
