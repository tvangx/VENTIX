import { Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { AuthUser } from "@ticketing/auth-guard";
import { ProblemException } from "@ticketing/common";
import { newMessage } from "@ticketing/event-contracts";
import { OutboxService } from "@ticketing/outbox-inbox";
import { ENV } from "../../app.tokens";
import { Env } from "../../config/env.schema";
import { PlatformBankAccountRow, toPlatformBankView } from "../bank-accounts/bank-accounts.service";
import { BankAccountCrypto } from "../crypto/bank-account.crypto";
import { FinanceRepository } from "../finance.repository";
import { FinanceIdempotencyService } from "../idempotency/idempotency.service";
import { splitPlatformFee } from "../ledger/fee";
import {
  getLedgerBalances,
  getProviderReceivables,
  PAYMENT_PROVIDERS,
  postLedgerTransaction,
} from "../ledger/ledger.helper";

export interface RecordProviderSettlementInput {
  provider: "VNPAY" | "MOMO" | "MOCK";
  amount_vnd: string;
  /** Phí cổng (MDR) trừ khỏi khoản chuyển về; mặc định 0. */
  fee_amount_vnd?: string;
  bank_reference: string;
  period_start?: string;
  period_end: string;
  note?: string;
}

export interface SettleClawbackInput {
  amount_vnd: string;
  bank_reference: string;
  note?: string;
}

interface ProviderSettlementRow {
  id: string;
  provider: "VNPAY" | "MOMO" | "MOCK";
  platform_account_id: string;
  platform_account_snapshot: Record<string, unknown>;
  amount_vnd: string;
  fee_amount_vnd: string;
  bank_reference: string;
  period_start: Date | null;
  period_end: Date;
  note: string | null;
  recorded_by: string;
  created_at: Date;
}

interface ClawbackRow {
  id: string;
  organizer_id: string;
  event_id: string;
  order_id: string;
  payout_id: string;
  refund_id: string;
  amount_vnd: string;
  settled_vnd: string;
  reserved_vnd: string;
  platform_fee_reversed_vnd: string;
  status: "OPEN" | "PARTIALLY_SETTLED" | "SETTLED";
  created_at: Date;
  updated_at: Date;
  version: number;
}

const POSITIVE_INT_RE = /^[1-9]\d{0,17}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function parsePositiveVnd(value: string, field = "amount_vnd"): bigint {
  if (typeof value !== "string" || !POSITIVE_INT_RE.test(value)) {
    throw new ProblemException("INVALID_AMOUNT", 400, `${field} phải là chuỗi số nguyên dương VND`);
  }
  return BigInt(value);
}

function parseFeeVnd(value: string | undefined): bigint {
  if (value === undefined || value === null) return 0n;
  if (typeof value !== "string" || !/^(0|[1-9]\d{0,17})$/.test(value)) {
    throw new ProblemException(
      "INVALID_AMOUNT",
      400,
      "fee_amount_vnd phải là chuỗi số nguyên không âm VND",
    );
  }
  return BigInt(value);
}

function toSettlementView(row: ProviderSettlementRow) {
  return {
    id: row.id,
    provider: row.provider,
    platform_account_id: row.platform_account_id,
    platform_account_snapshot: row.platform_account_snapshot,
    amount_vnd: row.amount_vnd,
    fee_amount_vnd: row.fee_amount_vnd,
    bank_reference: row.bank_reference,
    period_start: row.period_start ? row.period_start.toISOString() : null,
    period_end: row.period_end.toISOString(),
    note: row.note,
    recorded_by: row.recorded_by,
    created_at: row.created_at.toISOString(),
  };
}

export function toClawbackView(row: ClawbackRow) {
  const amount = BigInt(row.amount_vnd);
  const settled = BigInt(row.settled_vnd);
  const reserved = BigInt(row.reserved_vnd);
  const outstanding = amount - settled;
  const available = amount - settled - reserved;
  return {
    id: row.id,
    organizer_id: row.organizer_id,
    event_id: row.event_id,
    order_id: row.order_id,
    payout_id: row.payout_id,
    refund_id: row.refund_id,
    amount_vnd: row.amount_vnd,
    settled_vnd: row.settled_vnd,
    reserved_vnd: row.reserved_vnd,
    outstanding_vnd: outstanding.toString(),
    available_to_settle_vnd: available.toString(),
    platform_fee_reversed_vnd: row.platform_fee_reversed_vnd,
    status: row.status,
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
    version: row.version,
  };
}

@Injectable()
export class TreasuryService {
  private readonly outbox = new OutboxService();

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly repo: FinanceRepository,
    private readonly idempotency: FinanceIdempotencyService,
    private readonly crypto: BankAccountCrypto,
  ) {}

  async getAdminOverview() {
    return this.repo.db.transaction(async (exec) => {
      await exec.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const balances = await getLedgerBalances(exec);
      const receivables = await getProviderReceivables(exec);
      const [platformRow] = await exec.query<PlatformBankAccountRow>(
        "SELECT * FROM platform_settlement_accounts WHERE is_active=true LIMIT 1",
      );
      const [unsettled] = await exec.query<{
        event_count: number;
        record_count: number;
        gross_vnd: string;
        vat_vnd: string;
        net_vnd: string;
      }>(
        `SELECT count(DISTINCT event_id)::int AS event_count,
          count(*)::int AS record_count,
          COALESCE(sum(gross_vnd), 0)::text AS gross_vnd,
          COALESCE(sum(vat_vnd), 0)::text AS vat_vnd,
          COALESCE(sum(net_vnd), 0)::text AS net_vnd
        FROM revenue_records
        WHERE payout_id IS NULL AND reversed_at IS NULL`,
      );
      const estimatedFee = splitPlatformFee(BigInt(unsettled.net_vnd), this.env.PLATFORM_FEE_RATE);

      const payoutBuckets = await exec.query<{
        status: string;
        count: number;
        gross_vnd: string;
        net_vnd: string;
        platform_fee_vnd: string;
        organizer_share_vnd: string;
        clawback_deducted_vnd: string;
        payout_amount_vnd: string;
      }>(
        `SELECT status,
          count(*)::int AS count,
          COALESCE(sum(gross_vnd), 0)::text AS gross_vnd,
          COALESCE(sum(net_vnd), 0)::text AS net_vnd,
          COALESCE(sum(platform_fee_vnd), 0)::text AS platform_fee_vnd,
          COALESCE(sum(organizer_share_vnd), 0)::text AS organizer_share_vnd,
          COALESCE(sum(clawback_deducted_vnd), 0)::text AS clawback_deducted_vnd,
          COALESCE(sum(payout_amount_vnd), 0)::text AS payout_amount_vnd
        FROM payouts
        GROUP BY status
        ORDER BY status`,
      );

      const [clawbacks] = await exec.query<{
        open_count: number;
        outstanding_vnd: string;
        reserved_vnd: string;
        available_vnd: string;
      }>(
        `SELECT count(*)::int AS open_count,
          COALESCE(sum(amount_vnd - settled_vnd), 0)::text AS outstanding_vnd,
          COALESCE(sum(reserved_vnd), 0)::text AS reserved_vnd,
          COALESCE(sum(amount_vnd - settled_vnd - reserved_vnd), 0)::text AS available_vnd
        FROM organizer_clawbacks
        WHERE status <> 'SETTLED'`,
      );

      return {
        config: {
          platform_fee_rate: this.env.PLATFORM_FEE_RATE,
          payout_hold_hours: this.env.PAYOUT_HOLD_HOURS,
          vat_rate_ticket: this.env.VAT_RATE_TICKET,
          vat_rate_merch: this.env.VAT_RATE_MERCH,
          bank_encryption_configured: this.crypto.isConfigured(),
        },
        platform_account: platformRow ? toPlatformBankView(platformRow) : null,
        ledger: {
          provider_receivable_vnd: balances.providerReceivable.toString(),
          provider_receivable_by_provider: PAYMENT_PROVIDERS.map((provider) => ({
            provider,
            balance_vnd: (receivables.get(provider) ?? 0n).toString(),
          })),
          provider_receivable_unallocated_vnd: (receivables.get(null) ?? 0n).toString(),
          payment_gateway_fee_expense_vnd: balances.gatewayFeeExpense.toString(),
          platform_cash_vnd: balances.platformCash.toString(),
          unallocated_revenue_ticket_vnd: balances.unallocatedRevenueTicket.toString(),
          unallocated_revenue_merch_vnd: balances.unallocatedRevenueMerch.toString(),
          unallocated_net_revenue_vnd: (
            balances.unallocatedRevenueTicket + balances.unallocatedRevenueMerch
          ).toString(),
          vat_payable_ticket_vnd: balances.vatPayableTicket.toString(),
          vat_payable_merch_vnd: balances.vatPayableMerch.toString(),
          vat_payable_total_vnd: (balances.vatPayableTicket + balances.vatPayableMerch).toString(),
          platform_fee_revenue_vnd: balances.platformFeeRevenue.toString(),
          organizer_payable_vnd: balances.organizerPayable.toString(),
          organizer_clawback_vnd: balances.organizerClawback.toString(),
          seller_payable_vnd: balances.sellerPayable.toString(),
          unclaimed_seller_funds_vnd: balances.unclaimedSellerFunds.toString(),
          platform_other_income_vnd: balances.platformOtherIncome.toString(),
        },
        unsettled_revenue: {
          event_count: unsettled.event_count,
          record_count: unsettled.record_count,
          gross_vnd: unsettled.gross_vnd,
          vat_vnd: unsettled.vat_vnd,
          net_vnd: unsettled.net_vnd,
          estimated_platform_fee_vnd: estimatedFee.platformFee.toString(),
          estimated_organizer_share_vnd: estimatedFee.organizerShare.toString(),
        },
        payouts_by_status: payoutBuckets,
        open_clawbacks: clawbacks,
      };
    });
  }

  async listAdminEvents(filters: {
    organizerId?: string;
    status?: string;
    cursor?: string;
    limit: number;
  }) {
    if (filters.organizerId && !UUID_RE.test(filters.organizerId)) {
      throw new ProblemException("INVALID_ORGANIZER_ID", 400, "organizer_id không phải UUID");
    }
    if (filters.status && !["APPROVED", "CANCELLED"].includes(filters.status)) {
      throw new ProblemException("INVALID_STATUS", 400, "status phải là APPROVED hoặc CANCELLED");
    }
    if (filters.cursor && !UUID_RE.test(filters.cursor)) {
      throw new ProblemException("INVALID_CURSOR", 400, "Cursor phải là UUID hợp lệ");
    }

    return this.repo.db.transaction(async (exec) => {
      await exec.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const rows = await exec.query<{
        event_id: string;
        organizer_id: string;
        title: string;
        status: string;
        start_at: Date | null;
        end_at: Date | null;
        cancelled_at: Date | null;
        bank_account_source: "EVENT_OVERRIDE" | "ORGANIZER_DEFAULT" | null;
        bank_account_masked: string | null;
        gross_vnd: string;
        vat_vnd: string;
        net_vnd: string;
        unsettled_net_vnd: string;
        unsettled_record_count: number;
        paid_payout_vnd: string;
        active_payout_id: string | null;
        active_payout_status: string | null;
      }>(
        `SELECT e.event_id, e.organizer_id, e.title, e.status, e.start_at, e.end_at, e.cancelled_at,
          CASE
            WHEN eo.id IS NOT NULL THEN 'EVENT_OVERRIDE'
            WHEN od.id IS NOT NULL THEN 'ORGANIZER_DEFAULT'
            ELSE NULL
          END AS bank_account_source,
          COALESCE(eo.account_number_masked, od.account_number_masked) AS bank_account_masked,
          COALESCE(rev.gross_vnd, 0)::text AS gross_vnd,
          COALESCE(rev.vat_vnd, 0)::text AS vat_vnd,
          COALESCE(rev.net_vnd, 0)::text AS net_vnd,
          COALESCE(rev.unsettled_net_vnd, 0)::text AS unsettled_net_vnd,
          COALESCE(rev.unsettled_record_count, 0)::int AS unsettled_record_count,
          COALESCE(paid.paid_vnd, 0)::text AS paid_payout_vnd,
          ap.id AS active_payout_id,
          ap.status AS active_payout_status
        FROM events_ref e
        LEFT JOIN organizer_payout_accounts eo
          ON eo.organizer_id = e.organizer_id AND eo.event_id = e.event_id
        LEFT JOIN organizer_payout_accounts od
          ON od.organizer_id = e.organizer_id AND od.event_id IS NULL
        LEFT JOIN (
          SELECT event_id,
            sum(gross_vnd) AS gross_vnd,
            sum(vat_vnd) AS vat_vnd,
            sum(net_vnd) AS net_vnd,
            sum(net_vnd) FILTER (WHERE payout_id IS NULL) AS unsettled_net_vnd,
            count(*) FILTER (WHERE payout_id IS NULL) AS unsettled_record_count
          FROM revenue_records
          WHERE reversed_at IS NULL
          GROUP BY event_id
        ) rev ON rev.event_id = e.event_id
        LEFT JOIN (
          SELECT event_id, sum(payout_amount_vnd) AS paid_vnd
          FROM payouts
          WHERE status = 'PAID'
          GROUP BY event_id
        ) paid ON paid.event_id = e.event_id
        LEFT JOIN payouts ap
          ON ap.event_id = e.event_id AND ap.status IN ('PENDING_APPROVAL', 'APPROVED', 'ON_HOLD')
        WHERE ($1::uuid IS NULL OR e.organizer_id = $1::uuid)
          AND ($2::text IS NULL OR e.status = $2)
          AND ($3::uuid IS NULL OR e.event_id > $3::uuid)
        ORDER BY e.event_id ASC
        LIMIT $4::int`,
        [
          filters.organizerId ?? null,
          filters.status ?? null,
          filters.cursor ?? null,
          filters.limit + 1,
        ],
      );

      const pageRows = rows.slice(0, filters.limit);
      return {
        items: pageRows.map((r) => ({
          event_id: r.event_id,
          organizer_id: r.organizer_id,
          title: r.title,
          status: r.status,
          start_at: r.start_at ? r.start_at.toISOString() : null,
          end_at: r.end_at ? r.end_at.toISOString() : null,
          cancelled_at: r.cancelled_at ? r.cancelled_at.toISOString() : null,
          has_bank_account: r.bank_account_source !== null,
          bank_account_source: r.bank_account_source,
          bank_account_masked: r.bank_account_masked,
          gross_vnd: r.gross_vnd,
          vat_vnd: r.vat_vnd,
          net_vnd: r.net_vnd,
          unsettled_net_vnd: r.unsettled_net_vnd,
          unsettled_record_count: r.unsettled_record_count,
          paid_payout_vnd: r.paid_payout_vnd,
          active_payout_id: r.active_payout_id,
          active_payout_status: r.active_payout_status,
        })),
        next_cursor: rows.length > filters.limit ? pageRows[pageRows.length - 1].event_id : null,
      };
    });
  }

  /** Bảng cân đối thử: tổng Nợ/Có theo tài khoản (và cổng với PROVIDER_RECEIVABLE). Đọc thuần. */
  async getTrialBalance() {
    return this.repo.db.transaction(async (exec) => {
      await exec.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const accounts = await exec.query<{
        account: string;
        provider: string | null;
        debit_vnd: string;
        credit_vnd: string;
        net_vnd: string;
      }>(
        `SELECT account, provider,
           COALESCE(sum(debit_vnd),0)::text AS debit_vnd,
           COALESCE(sum(credit_vnd),0)::text AS credit_vnd,
           COALESCE(sum(debit_vnd - credit_vnd),0)::text AS net_vnd
         FROM ledger_entries GROUP BY account, provider ORDER BY account, provider NULLS FIRST`,
      );
      const [totals] = await exec.query<{
        total_debit_vnd: string;
        total_credit_vnd: string;
        entry_count: number;
        unbalanced_transactions: number;
      }>(
        `SELECT COALESCE(sum(debit_vnd),0)::text AS total_debit_vnd,
           COALESCE(sum(credit_vnd),0)::text AS total_credit_vnd,
           count(*)::int AS entry_count,
           (SELECT count(*)::int FROM (
              SELECT txn_id FROM ledger_entries GROUP BY txn_id HAVING sum(debit_vnd) <> sum(credit_vnd)) u) AS unbalanced_transactions
         FROM ledger_entries`,
      );
      return {
        accounts,
        ...totals,
        balanced: totals.total_debit_vnd === totals.total_credit_vnd,
      };
    });
  }

  /** Dòng sổ cái theo ref_id (đơn, payout, đợt đối soát...) hoặc toàn sổ, mới nhất trước. Đọc thuần. */
  async listLedgerEntries(filters: {
    refId?: string;
    kind?: string;
    cursor?: string;
    limit: number;
  }) {
    if (filters.refId && !UUID_RE.test(filters.refId))
      throw new ProblemException("INVALID_REF_ID", 400, "ref_id phải là UUID hợp lệ");
    if (filters.cursor && !UUID_RE.test(filters.cursor))
      throw new ProblemException("INVALID_CURSOR", 400, "Cursor phải là UUID hợp lệ");
    if (filters.kind && !/^[A-Z_]{1,40}$/.test(filters.kind))
      throw new ProblemException("INVALID_KIND", 400, "kind không hợp lệ");
    const { rows } = await this.repo.pool.query<{
      id: string;
      txn_id: string;
      kind: string;
      account: string;
      provider: string | null;
      debit_vnd: string;
      credit_vnd: string;
      ref_type: string;
      ref_id: string;
      created_at: Date;
    }>(
      `SELECT e.id, e.txn_id, t.kind, e.account, e.provider, e.debit_vnd::text, e.credit_vnd::text, e.ref_type, e.ref_id, e.created_at
       FROM ledger_entries e JOIN ledger_transactions t ON t.id = e.txn_id
       WHERE ($1::uuid IS NULL OR e.ref_id = $1::uuid)
         AND ($2::text IS NULL OR t.kind = $2)
         AND ($3::uuid IS NULL OR (e.created_at, e.id) < (SELECT created_at, id FROM ledger_entries WHERE id = $3::uuid))
       ORDER BY e.created_at DESC, e.id DESC
       LIMIT $4::int`,
      [filters.refId ?? null, filters.kind ?? null, filters.cursor ?? null, filters.limit + 1],
    );
    const page = rows.slice(0, filters.limit);
    return {
      items: page.map((r) => ({ ...r, created_at: r.created_at.toISOString() })),
      next_cursor: rows.length > filters.limit ? page[page.length - 1].id : null,
      page_net_vnd: page
        .reduce((sum, r) => sum + BigInt(r.debit_vnd) - BigInt(r.credit_vnd), 0n)
        .toString(),
    };
  }

  async listDiscrepancies(cursor: string | undefined, limit: number, kind?: string) {
    if (cursor && !UUID_RE.test(cursor)) {
      throw new ProblemException("INVALID_CURSOR", 400, "Cursor phải là UUID hợp lệ");
    }
    if (kind && kind !== "REFUND_AMOUNT_MISMATCH") {
      throw new ProblemException("INVALID_KIND", 400, "kind không hợp lệ");
    }
    const { rows } = await this.repo.pool.query<{
      id: string;
      kind: string;
      resource_type: string;
      resource_id: string;
      expected_vnd: string | null;
      received_vnd: string | null;
      details: Record<string, unknown>;
      created_at: Date;
    }>(
      `SELECT id, kind, resource_type, resource_id, expected_vnd::text, received_vnd::text, details, created_at
      FROM finance_discrepancies
      WHERE ($1::text IS NULL OR kind=$1)
        AND ($2::uuid IS NULL OR (created_at, id) < (
          SELECT created_at, id FROM finance_discrepancies WHERE id=$2::uuid
        ))
      ORDER BY created_at DESC, id DESC
      LIMIT $3::int`,
      [kind ?? null, cursor ?? null, limit + 1],
    );
    const items = rows.slice(0, limit).map((r) => ({
      id: r.id,
      kind: r.kind,
      resource_type: r.resource_type,
      resource_id: r.resource_id,
      expected_vnd: r.expected_vnd,
      received_vnd: r.received_vnd,
      details: r.details,
      created_at: r.created_at.toISOString(),
    }));
    return { items, next_cursor: rows.length > limit ? items[items.length - 1].id : null };
  }

  async listProviderSettlements(cursor: string | undefined, limit: number) {
    if (cursor && !UUID_RE.test(cursor)) {
      throw new ProblemException("INVALID_CURSOR", 400, "Cursor phải là UUID hợp lệ");
    }
    const { rows } = await this.repo.pool.query<ProviderSettlementRow>(
      `SELECT id, provider, platform_account_id, platform_account_snapshot,
        amount_vnd::text, fee_amount_vnd::text, bank_reference, period_start, period_end, note, recorded_by, created_at
      FROM provider_settlements
      WHERE ($1::uuid IS NULL OR (created_at, id) < (
        SELECT created_at, id FROM provider_settlements WHERE id=$1::uuid
      ))
      ORDER BY created_at DESC, id DESC
      LIMIT $2::int`,
      [cursor ?? null, limit + 1],
    );
    const items = rows.slice(0, limit).map(toSettlementView);
    return {
      items,
      next_cursor: rows.length > limit ? items[items.length - 1].id : null,
    };
  }

  async recordProviderSettlement(
    user: AuthUser,
    idempotencyKey: string | undefined,
    input: RecordProviderSettlementInput,
    traceId?: string,
  ) {
    const amount = parsePositiveVnd(input.amount_vnd);
    const fee = parseFeeVnd(input.fee_amount_vnd);
    const bankRef = input.bank_reference.trim();
    const periodEnd = new Date(input.period_end);
    if (Number.isNaN(periodEnd.getTime())) {
      throw new ProblemException("INVALID_PERIOD", 400, "period_end không hợp lệ");
    }
    if (periodEnd.getTime() > Date.now()) {
      throw new ProblemException("INVALID_PERIOD", 400, "period_end không được ở tương lai");
    }
    const periodStart = input.period_start ? new Date(input.period_start) : null;
    if (periodStart && Number.isNaN(periodStart.getTime())) {
      throw new ProblemException("INVALID_PERIOD", 400, "period_start không hợp lệ");
    }
    if (periodStart && periodStart > periodEnd) {
      throw new ProblemException(
        "INVALID_PERIOD",
        400,
        "period_start phải nhỏ hơn hoặc bằng period_end",
      );
    }

    return this.idempotency.execute(
      "settlement.create",
      idempotencyKey,
      user,
      {
        provider: input.provider,
        amount_vnd: amount.toString(),
        fee_amount_vnd: fee.toString(),
        bank_reference: bankRef,
        period_start: periodStart?.toISOString() ?? null,
        period_end: periodEnd.toISOString(),
        note: input.note?.trim() ?? null,
      },
      async (exec) => {
        await exec.query("SELECT pg_advisory_xact_lock(406, 1)");
        const [platform] = await exec.query<PlatformBankAccountRow>(
          "SELECT * FROM platform_settlement_accounts WHERE is_active=true FOR SHARE",
        );
        if (!platform) {
          throw new ProblemException(
            "PLATFORM_ACCOUNT_NOT_CONFIGURED",
            409,
            "Admin phải cấu hình tài khoản ngân hàng quyết toán của sàn trước khi ghi nhận đối soát",
          );
        }

        const dup = await exec.query(
          "SELECT id FROM provider_settlements WHERE provider=$1 AND bank_reference=$2",
          [input.provider, bankRef],
        );
        if (dup.length) {
          throw new ProblemException(
            "DUPLICATE_BANK_REFERENCE",
            409,
            "Mã tham chiếu ngân hàng của đợt đối soát này đã tồn tại",
          );
        }

        // ADR-0030: receivable theo từng cổng. Phần cũ chưa gán cổng (null) chỉ dùng bù khi cổng này không đủ.
        const receivables = await getProviderReceivables(exec);
        const positive = (v: bigint | undefined) => (v !== undefined && v > 0n ? v : 0n);
        const own = positive(receivables.get(input.provider));
        const legacy = positive(receivables.get(null));
        const cleared = amount + fee;
        const fromProvider = cleared < own ? cleared : own;
        const fromLegacy = cleared - fromProvider;
        if (fromLegacy > legacy) {
          throw new ProblemException(
            "EXCEEDS_PROVIDER_RECEIVABLE",
            409,
            `Số tiền đối soát cộng phí (${cleared.toString()} VND) vượt quá số dư phải thu của cổng ${input.provider} (${(own + legacy).toString()} VND)`,
          );
        }

        const id = randomUUID();
        const snapshot = {
          bank_code: platform.bank_code,
          bank_name: platform.bank_name,
          branch_name: platform.branch_name,
          account_holder_name: platform.account_holder_name,
          account_number_masked: platform.account_number_masked,
          account_number_last4: platform.account_number_last4,
          gateway_provider: platform.gateway_provider,
          gateway_merchant_label: platform.gateway_merchant_label,
        };
        const [saved] = await exec.query<ProviderSettlementRow>(
          `INSERT INTO provider_settlements (
            id, provider, platform_account_id, platform_account_snapshot,
            amount_vnd, fee_amount_vnd, bank_reference, period_start, period_end, note, recorded_by
          ) VALUES (
            $1::uuid, $2, $3::uuid, $4::jsonb,
            $5::bigint, $11::bigint, $6, $7::timestamptz, $8::timestamptz, $9, $10::uuid
          ) RETURNING id, provider, platform_account_id, platform_account_snapshot,
            amount_vnd::text, fee_amount_vnd::text, bank_reference, period_start, period_end, note, recorded_by, created_at`,
          [
            id,
            input.provider,
            platform.id,
            JSON.stringify(snapshot),
            amount.toString(),
            bankRef,
            periodStart ? periodStart.toISOString() : null,
            periodEnd.toISOString(),
            input.note?.trim() || null,
            user.userId,
            fee.toString(),
          ],
        );

        await postLedgerTransaction(exec, {
          referenceId: id,
          kind: "PROVIDER_SETTLEMENT",
          refType: "SETTLEMENT",
          entries: [
            { account: "PLATFORM_CASH", debitVnd: amount },
            { account: "PAYMENT_GATEWAY_FEE_EXPENSE", debitVnd: fee },
            { account: "PROVIDER_RECEIVABLE", creditVnd: fromProvider, provider: input.provider },
            { account: "PROVIDER_RECEIVABLE", creditVnd: fromLegacy, provider: null },
          ],
        });

        await this.outbox.add(
          exec,
          newMessage(
            "AuditRecorded",
            {
              actor_id: user.userId,
              action: "PROVIDER_SETTLEMENT_RECORDED",
              resource_type: "provider_settlement",
              resource_id: id,
              after_state: {
                provider: saved.provider,
                amount_vnd: saved.amount_vnd,
                fee_amount_vnd: saved.fee_amount_vnd,
                bank_reference: saved.bank_reference,
                platform_account_id: saved.platform_account_id,
              },
            },
            { trace_id: traceId },
          ),
          id,
        );
        return toSettlementView(saved);
      },
    );
  }

  async listClawbacks(
    user: AuthUser,
    filters: { organizerId?: string; status?: string; cursor?: string; limit: number },
  ) {
    let organizerId = filters.organizerId;
    if (!user.roles.includes("ADMIN")) {
      if (!user.organizerId || !UUID_RE.test(user.organizerId)) {
        throw new ProblemException("FORBIDDEN", 403, "JWT không có organizer_id hợp lệ");
      }
      if (organizerId && organizerId.toLowerCase() !== user.organizerId.toLowerCase()) {
        throw new ProblemException("FORBIDDEN", 403, "Không được xem công nợ tổ chức khác");
      }
      organizerId = user.organizerId;
    } else if (organizerId && !UUID_RE.test(organizerId)) {
      throw new ProblemException("INVALID_ORGANIZER_ID", 400, "organizer_id không hợp lệ");
    }
    if (filters.status && !["OPEN", "PARTIALLY_SETTLED", "SETTLED"].includes(filters.status)) {
      throw new ProblemException("INVALID_STATUS", 400, "status clawback không hợp lệ");
    }
    if (filters.cursor && !UUID_RE.test(filters.cursor)) {
      throw new ProblemException("INVALID_CURSOR", 400, "Cursor phải là UUID hợp lệ");
    }

    const { rows } = await this.repo.pool.query<ClawbackRow>(
      `SELECT id, organizer_id, event_id, order_id, payout_id, refund_id,
        amount_vnd::text, settled_vnd::text, reserved_vnd::text,
        platform_fee_reversed_vnd::text, status, created_at, updated_at, version
      FROM organizer_clawbacks
      WHERE ($1::uuid IS NULL OR organizer_id = $1::uuid)
        AND ($2::text IS NULL OR status = $2)
        AND ($3::uuid IS NULL OR (created_at, id) < (
          SELECT created_at, id FROM organizer_clawbacks WHERE id=$3::uuid
        ))
      ORDER BY created_at DESC, id DESC
      LIMIT $4::int`,
      [organizerId ?? null, filters.status ?? null, filters.cursor ?? null, filters.limit + 1],
    );
    const items = rows.slice(0, filters.limit).map(toClawbackView);
    return {
      items,
      next_cursor: rows.length > filters.limit ? items[items.length - 1].id : null,
    };
  }

  async settleClawbackManual(
    user: AuthUser,
    idempotencyKey: string | undefined,
    clawbackId: string,
    input: SettleClawbackInput,
    traceId?: string,
  ) {
    const amount = parsePositiveVnd(input.amount_vnd);
    const bankRef = input.bank_reference.trim();
    return this.idempotency.execute(
      "clawback.settle",
      idempotencyKey,
      user,
      {
        clawbackId,
        amount_vnd: amount.toString(),
        bank_reference: bankRef,
        note: input.note?.trim() ?? null,
      },
      async (exec) => {
        // Thứ tự khóa chuẩn ADR-0022: idempotency -> treasury -> organizer
        await exec.query("SELECT pg_advisory_xact_lock(406, 1)");
        const [peek] = await exec.query<{ organizer_id: string }>(
          "SELECT organizer_id FROM organizer_clawbacks WHERE id=$1::uuid",
          [clawbackId],
        );
        if (!peek) {
          throw new ProblemException("CLAWBACK_NOT_FOUND", 404, "Không tìm thấy công nợ thu hồi");
        }
        await exec.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 406))", [
          `finance:org:${peek.organizer_id.toLowerCase()}`,
        ]);
        const [cb] = await exec.query<ClawbackRow>(
          `SELECT id, organizer_id, event_id, order_id, payout_id, refund_id,
            amount_vnd::text, settled_vnd::text, reserved_vnd::text,
            platform_fee_reversed_vnd::text, status, created_at, updated_at, version
          FROM organizer_clawbacks WHERE id=$1::uuid FOR UPDATE`,
          [clawbackId],
        );
        if (!cb) {
          throw new ProblemException("CLAWBACK_NOT_FOUND", 404, "Không tìm thấy công nợ thu hồi");
        }

        const total = BigInt(cb.amount_vnd);
        const settled = BigInt(cb.settled_vnd);
        const reserved = BigInt(cb.reserved_vnd);
        const available = total - settled - reserved;
        if (amount > available) {
          throw new ProblemException(
            "CLAWBACK_AMOUNT_EXCEEDS_AVAILABLE",
            409,
            `Số tiền thu hồi (${amount.toString()} VND) vượt quá phần khả dụng chưa giữ chỗ (${available.toString()} VND)`,
          );
        }

        const dup = await exec.query(
          "SELECT id FROM clawback_settlements WHERE source='MANUAL_TRANSFER' AND bank_reference=$1",
          [bankRef],
        );
        if (dup.length) {
          throw new ProblemException(
            "DUPLICATE_BANK_REFERENCE",
            409,
            "Mã tham chiếu ngân hàng đã được dùng cho đợt thu hồi khác",
          );
        }

        const nextSettled = settled + amount;
        const nextStatus =
          nextSettled === total && reserved === 0n ? "SETTLED" : "PARTIALLY_SETTLED";
        const [updated] = await exec.query<ClawbackRow>(
          `UPDATE organizer_clawbacks
          SET settled_vnd=$2::bigint, status=$3, updated_at=now(), version=version+1
          WHERE id=$1::uuid AND version=$4
          RETURNING id, organizer_id, event_id, order_id, payout_id, refund_id,
            amount_vnd::text, settled_vnd::text, reserved_vnd::text,
            platform_fee_reversed_vnd::text, status, created_at, updated_at, version`,
          [cb.id, nextSettled.toString(), nextStatus, cb.version],
        );
        if (!updated) {
          throw new ProblemException("CLAWBACK_CONFLICT", 409, "Công nợ vừa thay đổi đồng thời");
        }

        const settlementId = randomUUID();
        await exec.query(
          `INSERT INTO clawback_settlements (
            id, clawback_id, source, status, payout_id, amount_vnd, bank_reference, note, recorded_by
          ) VALUES (
            $1::uuid, $2::uuid, 'MANUAL_TRANSFER', 'APPLIED', NULL, $3::bigint, $4, $5, $6::uuid
          ) RETURNING id`,
          [
            settlementId,
            cb.id,
            amount.toString(),
            bankRef,
            input.note?.trim() || null,
            user.userId,
          ],
        );

        await postLedgerTransaction(exec, {
          referenceId: settlementId,
          kind: "CLAWBACK_SETTLED",
          refType: "CLAWBACK",
          entries: [
            { account: "PLATFORM_CASH", debitVnd: amount },
            { account: "ORGANIZER_CLAWBACK", creditVnd: amount },
          ],
        });

        await this.outbox.add(
          exec,
          newMessage(
            "AuditRecorded",
            {
              actor_id: user.userId,
              action: "CLAWBACK_MANUALLY_SETTLED",
              resource_type: "organizer_clawback",
              resource_id: cb.id,
              before_state: { status: cb.status, settled_vnd: cb.settled_vnd },
              after_state: {
                status: updated.status,
                settled_vnd: updated.settled_vnd,
                amount_vnd: amount.toString(),
                bank_reference: bankRef,
              },
            },
            { trace_id: traceId, tenant_id: cb.organizer_id },
          ),
          cb.id,
        );

        return toClawbackView(updated);
      },
    );
  }
}
