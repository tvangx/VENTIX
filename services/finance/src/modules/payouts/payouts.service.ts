import { Inject, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { AuthUser, assertSameOrganizer } from "@ticketing/auth-guard";
import { ProblemException } from "@ticketing/common";
import { newMessage, ORGANIZER_PAYOUT_TRANSITIONS } from "@ticketing/event-contracts";
import { OutboxService, SqlExecutor } from "@ticketing/outbox-inbox";
import { ENV } from "../../app.tokens";
import { Env } from "../../config/env.schema";
import {
  BankAccountsService,
  OrganizerBankAccountRow,
  toOrganizerBankView,
} from "../bank-accounts/bank-accounts.service";
import { BankAccountCrypto } from "../crypto/bank-account.crypto";
import { FinanceRepository } from "../finance.repository";
import { FinanceIdempotencyService } from "../idempotency/idempotency.service";
import { allocatePlatformFee, splitPlatformFee } from "../ledger/fee";
import { getLedgerBalances, postLedgerTransaction } from "../ledger/ledger.helper";
import {
  PAYOUT_STATUSES,
  PayoutStatus,
  canTransitionPayout,
  resolveReleaseHoldTarget,
} from "./payout-state";

interface EventRefRow {
  event_id: string;
  organizer_id: string;
  title: string;
  status: "APPROVED" | "CANCELLED";
  start_at: Date | null;
  end_at: Date | null;
  cancelled_at: Date | null;
}

interface UnsettledRecordRow {
  id: string;
  order_id: string;
  category: "TICKET" | "MERCH";
  gross_vnd: string;
  net_vnd: string;
  vat_vnd: string;
  created_at: Date;
}

interface PayoutRow {
  id: string;
  organizer_id: string;
  event_id: string;
  event_title: string | null;
  status: PayoutStatus;
  ledger_accrued: boolean;
  gross_vnd: string;
  vat_vnd: string;
  net_vnd: string;
  ticket_net_vnd: string;
  merch_net_vnd: string;
  platform_fee_rate: string;
  platform_fee_vnd: string;
  organizer_share_vnd: string;
  clawback_deducted_vnd: string;
  payout_amount_vnd: string;
  record_count: number;
  period_start: Date;
  period_end: Date;
  bank_account_source: "EVENT_OVERRIDE" | "ORGANIZER_DEFAULT";
  bank_account_id: string | null;
  bank_snapshot: Record<string, unknown>;
  bank_account_number_enc: Buffer;
  bank_account_key_id: string;
  requested_by: string;
  approved_by: string | null;
  approved_at: Date | null;
  paid_by: string | null;
  paid_at: Date | null;
  bank_reference: string | null;
  transfer_mode: "MANUAL_BANK" | "DEMO_SIMULATED" | null;
  hold_reason: string | null;
  rejection_reason: string | null;
  cancellation_reason: string | null;
  note: string | null;
  created_at: Date;
  updated_at: Date;
  version: number;
}

interface PayoutItemRow {
  id: string;
  revenue_record_id: string;
  order_id: string;
  category: "TICKET" | "MERCH";
  gross_vnd: string;
  net_vnd: string;
  vat_vnd: string;
  platform_fee_vnd: string;
  organizer_share_vnd: string;
  created_at: Date;
}

interface OpenClawbackRow {
  id: string;
  amount_vnd: string;
  settled_vnd: string;
  reserved_vnd: string;
  version: number;
}

const PAYOUT_COLUMNS = `id, organizer_id, event_id, event_title, status, ledger_accrued,
  gross_vnd::text, vat_vnd::text, net_vnd::text, ticket_net_vnd::text, merch_net_vnd::text,
  platform_fee_rate::text, platform_fee_vnd::text, organizer_share_vnd::text,
  clawback_deducted_vnd::text, payout_amount_vnd::text, record_count,
  period_start, period_end, bank_account_source, bank_account_id,
  bank_snapshot, bank_account_number_enc, bank_account_key_id,
  requested_by, approved_by, approved_at, paid_by, paid_at,
  bank_reference, transfer_mode, hold_reason, rejection_reason,
  cancellation_reason, note, created_at, updated_at, version`;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function toPayoutView(row: PayoutRow) {
  return {
    id: row.id,
    organizer_id: row.organizer_id,
    event_id: row.event_id,
    event_title: row.event_title,
    status: row.status,
    ledger_accrued: row.ledger_accrued,
    gross_vnd: row.gross_vnd,
    vat_vnd: row.vat_vnd,
    net_vnd: row.net_vnd,
    ticket_net_vnd: row.ticket_net_vnd,
    merch_net_vnd: row.merch_net_vnd,
    platform_fee_rate: Number(row.platform_fee_rate),
    platform_fee_vnd: row.platform_fee_vnd,
    organizer_share_vnd: row.organizer_share_vnd,
    clawback_deducted_vnd: row.clawback_deducted_vnd,
    payout_amount_vnd: row.payout_amount_vnd,
    record_count: row.record_count,
    period_start: row.period_start.toISOString(),
    period_end: row.period_end.toISOString(),
    bank_account_source: row.bank_account_source,
    bank_account_id: row.bank_account_id,
    bank_snapshot: row.bank_snapshot,
    requested_by: row.requested_by,
    approved_by: row.approved_by,
    approved_at: row.approved_at ? row.approved_at.toISOString() : null,
    paid_by: row.paid_by,
    paid_at: row.paid_at ? row.paid_at.toISOString() : null,
    bank_reference: row.bank_reference,
    transfer_mode: row.transfer_mode,
    hold_reason: row.hold_reason,
    rejection_reason: row.rejection_reason,
    cancellation_reason: row.cancellation_reason,
    note: row.note,
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
    version: row.version,
  };
}

function toPayoutItemView(row: PayoutItemRow) {
  return {
    id: row.id,
    revenue_record_id: row.revenue_record_id,
    order_id: row.order_id,
    category: row.category,
    gross_vnd: row.gross_vnd,
    net_vnd: row.net_vnd,
    vat_vnd: row.vat_vnd,
    platform_fee_vnd: row.platform_fee_vnd,
    organizer_share_vnd: row.organizer_share_vnd,
    created_at: row.created_at.toISOString(),
  };
}

export interface CreatePayoutOptions {
  asAdmin: boolean;
  force_before_hold_end?: boolean;
  note?: string;
}

export interface PayPayoutInput {
  transfer_mode: "MANUAL_BANK" | "DEMO_SIMULATED";
  bank_reference?: string;
  note?: string;
}

@Injectable()
export class PayoutsService {
  private readonly outbox = new OutboxService();

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly repo: FinanceRepository,
    private readonly idempotency: FinanceIdempotencyService,
    private readonly bankAccounts: BankAccountsService,
    private readonly crypto: BankAccountCrypto,
  ) {}

  private async lockOrgAndEvent(
    exec: SqlExecutor,
    organizerId: string,
    eventId: string,
  ): Promise<void> {
    await exec.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 406))", [
      `finance:org:${organizerId.toLowerCase()}`,
    ]);
    await exec.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 406))", [
      `finance:evt:${eventId.toLowerCase()}`,
    ]);
  }

  /** ADR-0030: báo cho người yêu cầu payout qua Outbox, cùng transaction với lần chuyển trạng thái. */
  async emitStatusChanged(
    exec: SqlExecutor,
    payout: Pick<
      PayoutRow,
      "id" | "organizer_id" | "event_id" | "event_title" | "requested_by" | "payout_amount_vnd"
    >,
    transition: (typeof ORGANIZER_PAYOUT_TRANSITIONS)[number],
    traceId?: string,
  ): Promise<void> {
    await this.outbox.add(
      exec,
      newMessage(
        "OrganizerPayoutStatusChanged",
        {
          transition_id: randomUUID(),
          transition,
          payout_id: payout.id,
          organizer_id: payout.organizer_id,
          event_id: payout.event_id,
          event_title: payout.event_title,
          recipient_user_id: payout.requested_by,
          payout_amount_vnd: Number(payout.payout_amount_vnd),
        },
        { trace_id: traceId, tenant_id: payout.organizer_id },
      ),
      payout.id,
    );
  }

  private async releaseClawbackReservations(exec: SqlExecutor, payoutId: string): Promise<void> {
    const reservations = await exec.query<{
      id: string;
      clawback_id: string;
      amount_vnd: string;
    }>(
      `SELECT id, clawback_id, amount_vnd::text
      FROM clawback_settlements
      WHERE payout_id=$1::uuid AND source='PAYOUT_OFFSET' AND status='RESERVED'
      ORDER BY id
      FOR UPDATE`,
      [payoutId],
    );
    for (const r of reservations) {
      await exec.query(
        "UPDATE clawback_settlements SET status='RELEASED', updated_at=now(), version=version+1 WHERE id=$1::uuid AND status='RESERVED' RETURNING id",
        [r.id],
      );
      await exec.query(
        `UPDATE organizer_clawbacks
        SET reserved_vnd = reserved_vnd - $2::bigint, updated_at=now(), version=version+1
        WHERE id=$1::uuid RETURNING id`,
        [r.clawback_id, r.amount_vnd],
      );
    }
  }

  private async applyClawbackReservations(exec: SqlExecutor, payoutId: string): Promise<void> {
    const reservations = await exec.query<{
      id: string;
      clawback_id: string;
      amount_vnd: string;
    }>(
      `SELECT id, clawback_id, amount_vnd::text
      FROM clawback_settlements
      WHERE payout_id=$1::uuid AND source='PAYOUT_OFFSET' AND status='RESERVED'
      ORDER BY id
      FOR UPDATE`,
      [payoutId],
    );
    for (const r of reservations) {
      await exec.query(
        "UPDATE clawback_settlements SET status='APPLIED', updated_at=now(), version=version+1 WHERE id=$1::uuid AND status='RESERVED' RETURNING id",
        [r.id],
      );
      const [cb] = await exec.query<OpenClawbackRow>(
        `SELECT id, amount_vnd::text, settled_vnd::text, reserved_vnd::text, version
        FROM organizer_clawbacks WHERE id=$1::uuid FOR UPDATE`,
        [r.clawback_id],
      );
      const amt = BigInt(r.amount_vnd);
      const nextSettled = BigInt(cb.settled_vnd) + amt;
      const nextReserved = BigInt(cb.reserved_vnd) - amt;
      const total = BigInt(cb.amount_vnd);
      const nextStatus =
        nextSettled === total && nextReserved === 0n ? "SETTLED" : "PARTIALLY_SETTLED";
      await exec.query(
        `UPDATE organizer_clawbacks
        SET settled_vnd=$2::bigint, reserved_vnd=$3::bigint, status=$4, updated_at=now(), version=version+1
        WHERE id=$1::uuid AND version=$5 RETURNING id`,
        [cb.id, nextSettled.toString(), nextReserved.toString(), nextStatus, cb.version],
      );
    }
  }

  async getEventPayoutSummary(eventId: string, user: AuthUser) {
    return this.repo.db.transaction(async (exec) => {
      await exec.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const [event] = await exec.query<EventRefRow>(
        "SELECT event_id, organizer_id, title, status, start_at, end_at, cancelled_at FROM events_ref WHERE event_id=$1::uuid",
        [eventId],
      );
      if (!event) {
        throw new ProblemException("EVENT_NOT_FOUND", 404, "Sự kiện chưa có trong finance");
      }
      if (!user.roles.includes("ADMIN")) assertSameOrganizer(user, event.organizer_id);

      const [{ db_now }] = await exec.query<{ db_now: Date }>("SELECT now() AS db_now");

      const accountRows = await exec.query<OrganizerBankAccountRow>(
        `SELECT * FROM organizer_payout_accounts
        WHERE organizer_id=$1::uuid AND (event_id=$2::uuid OR event_id IS NULL)`,
        [event.organizer_id, eventId],
      );
      const override = accountRows.find((r) => r.event_id === eventId) ?? null;
      const orgDefault = accountRows.find((r) => r.event_id === null) ?? null;
      const effectiveRow = override ?? orgDefault;

      const [unsettled] = await exec.query<{
        record_count: number;
        gross_vnd: string;
        vat_vnd: string;
        net_vnd: string;
        ticket_net_vnd: string;
        merch_net_vnd: string;
      }>(
        `SELECT count(*)::int AS record_count,
          COALESCE(sum(gross_vnd), 0)::text AS gross_vnd,
          COALESCE(sum(vat_vnd), 0)::text AS vat_vnd,
          COALESCE(sum(net_vnd), 0)::text AS net_vnd,
          COALESCE(sum(net_vnd) FILTER (WHERE category='TICKET'), 0)::text AS ticket_net_vnd,
          COALESCE(sum(net_vnd) FILTER (WHERE category='MERCH'), 0)::text AS merch_net_vnd
        FROM revenue_records
        WHERE event_id=$1::uuid AND payout_id IS NULL AND reversed_at IS NULL`,
        [eventId],
      );

      const [activePayout] = await exec.query<{ id: string; status: PayoutStatus }>(
        `SELECT id, status FROM payouts
        WHERE event_id=$1::uuid AND status IN ('PENDING_APPROVAL','APPROVED','ON_HOLD')
        LIMIT 1`,
        [eventId],
      );

      const [payoutTotals] = await exec.query<{
        total_paid_vnd: string;
        total_pending_vnd: string;
      }>(
        `SELECT
          COALESCE(sum(payout_amount_vnd) FILTER (WHERE status='PAID'), 0)::text AS total_paid_vnd,
          COALESCE(sum(payout_amount_vnd) FILTER (WHERE status IN ('PENDING_APPROVAL','APPROVED','ON_HOLD')), 0)::text AS total_pending_vnd
        FROM payouts
        WHERE event_id=$1::uuid`,
        [eventId],
      );

      const [clawbackSummary] = await exec.query<{ available_vnd: string }>(
        `SELECT COALESCE(sum(amount_vnd - settled_vnd - reserved_vnd), 0)::text AS available_vnd
        FROM organizer_clawbacks
        WHERE organizer_id=$1::uuid AND status <> 'SETTLED'`,
        [event.organizer_id],
      );

      const netVnd = BigInt(unsettled.net_vnd);
      const feeSplit = splitPlatformFee(netVnd, this.env.PLATFORM_FEE_RATE);
      const payoutEligibleAt = event.end_at
        ? new Date(event.end_at.getTime() + this.env.PAYOUT_HOLD_HOURS * 3600_000)
        : null;

      let ineligibleReason: string | null = null;
      if (event.status === "CANCELLED") ineligibleReason = "EVENT_CANCELLED";
      else if (activePayout) ineligibleReason = "ACTIVE_PAYOUT_EXISTS";
      else if (!effectiveRow) ineligibleReason = "NO_BANK_ACCOUNT";
      else if (netVnd <= 0n || unsettled.record_count === 0) {
        ineligibleReason = "NO_UNSETTLED_REVENUE";
      } else if (!event.end_at || db_now < event.end_at) ineligibleReason = "EVENT_NOT_ENDED";
      else if (payoutEligibleAt && db_now < payoutEligibleAt) {
        ineligibleReason = "HOLD_PERIOD_ACTIVE";
      }

      return {
        event_id: event.event_id,
        organizer_id: event.organizer_id,
        title: event.title,
        event_status: event.status,
        end_at: event.end_at ? event.end_at.toISOString() : null,
        payout_eligible_at: payoutEligibleAt ? payoutEligibleAt.toISOString() : null,
        eligible_now: ineligibleReason === null,
        ineligible_reason: ineligibleReason,
        active_payout_id: activePayout?.id ?? null,
        active_payout_status: activePayout?.status ?? null,
        effective_bank_source: override
          ? "EVENT_OVERRIDE"
          : orgDefault
            ? "ORGANIZER_DEFAULT"
            : null,
        effective_bank_account: effectiveRow ? toOrganizerBankView(effectiveRow) : null,
        unsettled: {
          record_count: unsettled.record_count,
          gross_vnd: unsettled.gross_vnd,
          vat_vnd: unsettled.vat_vnd,
          net_vnd: unsettled.net_vnd,
          ticket_net_vnd: unsettled.ticket_net_vnd,
          merch_net_vnd: unsettled.merch_net_vnd,
          platform_fee_rate: this.env.PLATFORM_FEE_RATE,
          estimated_platform_fee_vnd: feeSplit.platformFee.toString(),
          estimated_organizer_share_vnd: feeSplit.organizerShare.toString(),
        },
        open_clawback_available_vnd: clawbackSummary.available_vnd,
        total_paid_vnd: payoutTotals.total_paid_vnd,
        total_pending_vnd: payoutTotals.total_pending_vnd,
      };
    });
  }

  async createPayout(
    eventId: string,
    user: AuthUser,
    idempotencyKey: string | undefined,
    options: CreatePayoutOptions,
    traceId?: string,
  ) {
    if (options.force_before_hold_end) {
      if (!options.asAdmin) {
        throw new ProblemException("FORBIDDEN", 403, "Chỉ ADMIN được phép bỏ qua thời gian giữ");
      }
      if (!options.note || options.note.trim().length < 3) {
        throw new ProblemException(
          "NOTE_REQUIRED_FOR_OVERRIDE",
          400,
          "Cần ghi rõ lý do (tối thiểu 3 ký tự) khi đối soát trước hạn kết thúc",
        );
      }
    }

    return this.idempotency.execute(
      "payout.create",
      idempotencyKey,
      user,
      {
        eventId,
        asAdmin: options.asAdmin,
        force_before_hold_end: Boolean(options.force_before_hold_end),
        note: options.note?.trim() ?? null,
      },
      async (exec) => {
        const [peek] = await exec.query<{ organizer_id: string }>(
          "SELECT organizer_id FROM events_ref WHERE event_id=$1::uuid",
          [eventId],
        );
        if (!peek) {
          throw new ProblemException("EVENT_NOT_FOUND", 404, "Sự kiện chưa có trong finance");
        }
        if (!options.asAdmin) assertSameOrganizer(user, peek.organizer_id);

        // Thứ tự khóa chuẩn ADR-0022: idempotency -> organizer -> event
        await this.lockOrgAndEvent(exec, peek.organizer_id, eventId);

        const [event] = await exec.query<EventRefRow>(
          "SELECT event_id, organizer_id, title, status, start_at, end_at, cancelled_at FROM events_ref WHERE event_id=$1::uuid FOR SHARE",
          [eventId],
        );
        if (!event) {
          throw new ProblemException("EVENT_NOT_FOUND", 404, "Sự kiện chưa có trong finance");
        }
        if (event.status === "CANCELLED") {
          throw new ProblemException(
            "EVENT_CANCELLED",
            409,
            "Không thể lập lệnh payout cho sự kiện đã hủy",
          );
        }

        const active = await exec.query<{ id: string }>(
          `SELECT id FROM payouts
          WHERE event_id=$1::uuid AND status IN ('PENDING_APPROVAL','APPROVED','ON_HOLD')
          LIMIT 1`,
          [eventId],
        );
        if (active.length) {
          throw new ProblemException(
            "ACTIVE_PAYOUT_EXISTS",
            409,
            "Sự kiện đang có một lệnh payout chờ xử lý",
          );
        }

        if (!options.force_before_hold_end) {
          const [{ db_now }] = await exec.query<{ db_now: Date }>("SELECT now() AS db_now");
          if (!event.end_at || db_now < event.end_at) {
            throw new ProblemException(
              "EVENT_NOT_ENDED",
              409,
              "Chỉ có thể lập lệnh payout sau khi sự kiện kết thúc",
            );
          }
          const eligibleAt = new Date(
            event.end_at.getTime() + this.env.PAYOUT_HOLD_HOURS * 3600_000,
          );
          if (db_now < eligibleAt) {
            throw new ProblemException(
              "PAYOUT_HOLD_ACTIVE",
              409,
              `Sự kiện đang trong thời gian giữ đối soát tới ${eligibleAt.toISOString()}`,
            );
          }
        }

        const bankResolved = await this.bankAccounts.resolveEffectiveForEvent(
          exec,
          event.organizer_id,
          eventId,
        );
        if (!bankResolved) {
          throw new ProblemException(
            "BANK_ACCOUNT_REQUIRED",
            409,
            "Ban tổ chức chưa cấu hình tài khoản ngân hàng nhận tiền cho sự kiện này",
          );
        }

        const records = await exec.query<UnsettledRecordRow>(
          `SELECT id, order_id, category, gross_vnd::text, net_vnd::text, vat_vnd::text, created_at
          FROM revenue_records
          WHERE event_id=$1::uuid AND payout_id IS NULL AND reversed_at IS NULL
          ORDER BY created_at ASC, id ASC
          FOR UPDATE`,
          [eventId],
        );

        let grossTotal = 0n;
        let vatTotal = 0n;
        let netTotal = 0n;
        let ticketNetTotal = 0n;
        let merchNetTotal = 0n;
        for (const r of records) {
          const g = BigInt(r.gross_vnd);
          const v = BigInt(r.vat_vnd);
          const n = BigInt(r.net_vnd);
          grossTotal += g;
          vatTotal += v;
          netTotal += n;
          if (r.category === "TICKET") ticketNetTotal += n;
          else merchNetTotal += n;
        }
        if (records.length === 0 || netTotal <= 0n) {
          throw new ProblemException(
            "NO_UNSETTLED_REVENUE",
            409,
            "Sự kiện chưa có doanh thu khả dụng để lập lệnh payout",
          );
        }

        const feeAllocation = allocatePlatformFee(
          records.map((r) => ({ id: r.id, netVnd: BigInt(r.net_vnd) })),
          this.env.PLATFORM_FEE_RATE,
        );

        // Giữ chỗ cấn trừ công nợ clawback theo FIFO cho Organizer.
        const openClawbacks = await exec.query<OpenClawbackRow>(
          `SELECT id, amount_vnd::text, settled_vnd::text, reserved_vnd::text, version
          FROM organizer_clawbacks
          WHERE organizer_id=$1::uuid AND status <> 'SETTLED'
            AND (amount_vnd - settled_vnd - reserved_vnd) > 0
          ORDER BY created_at ASC, id ASC
          FOR UPDATE`,
          [event.organizer_id],
        );
        let remainingShare = feeAllocation.totalOrganizerShareVnd;
        let totalClawbackDeducted = 0n;
        const clawbackReservations: Array<{
          clawbackId: string;
          amount: bigint;
          version: number;
        }> = [];
        for (const cb of openClawbacks) {
          if (remainingShare <= 0n) break;
          const avail = BigInt(cb.amount_vnd) - BigInt(cb.settled_vnd) - BigInt(cb.reserved_vnd);
          if (avail <= 0n) continue;
          const take = avail < remainingShare ? avail : remainingShare;
          clawbackReservations.push({ clawbackId: cb.id, amount: take, version: cb.version });
          totalClawbackDeducted += take;
          remainingShare -= take;
        }
        const payoutAmount = feeAllocation.totalOrganizerShareVnd - totalClawbackDeducted;

        const payoutId = randomUUID();
        const reEncrypted = this.crypto.encrypt(
          ["payout", payoutId.toLowerCase()],
          bankResolved.plaintextAccountNumber,
        );
        const bankSnapshot = {
          bank_code: bankResolved.row.bank_code,
          bank_name: bankResolved.row.bank_name,
          branch_name: bankResolved.row.branch_name,
          account_holder_name: bankResolved.row.account_holder_name,
          account_number_masked: bankResolved.row.account_number_masked,
          account_number_last4: bankResolved.row.account_number_last4,
          tax_code: bankResolved.row.tax_code,
        };
        const periodStart = records[0].created_at;
        const periodEnd = records[records.length - 1].created_at;

        const [created] = await exec.query<PayoutRow>(
          `INSERT INTO payouts (
            id, organizer_id, event_id, status, ledger_accrued,
            gross_vnd, vat_vnd, net_vnd, ticket_net_vnd, merch_net_vnd,
            platform_fee_rate, platform_fee_vnd, organizer_share_vnd,
            clawback_deducted_vnd, payout_amount_vnd, record_count,
            period_start, period_end, bank_account_source, bank_account_id,
            bank_snapshot, bank_account_number_enc, bank_account_key_id,
            requested_by, note, event_title
          ) VALUES (
            $1::uuid, $2::uuid, $3::uuid, 'PENDING_APPROVAL', false,
            $4::bigint, $5::bigint, $6::bigint, $7::bigint, $8::bigint,
            $9, $10::bigint, $11::bigint,
            $12::bigint, $13::bigint, $14,
            $15::timestamptz, $16::timestamptz, $17, $18::uuid,
            $19::jsonb, $20, $21,
            $22::uuid, $23, $24
          ) RETURNING ${PAYOUT_COLUMNS}`,
          [
            payoutId,
            event.organizer_id,
            eventId,
            grossTotal.toString(),
            vatTotal.toString(),
            netTotal.toString(),
            ticketNetTotal.toString(),
            merchNetTotal.toString(),
            this.env.PLATFORM_FEE_RATE,
            feeAllocation.totalPlatformFeeVnd.toString(),
            feeAllocation.totalOrganizerShareVnd.toString(),
            totalClawbackDeducted.toString(),
            payoutAmount.toString(),
            records.length,
            periodStart.toISOString(),
            periodEnd.toISOString(),
            bankResolved.source,
            bankResolved.row.id,
            JSON.stringify(bankSnapshot),
            reEncrypted.ciphertext,
            reEncrypted.keyId,
            user.userId,
            options.note?.trim() || null,
            event.title,
          ],
        );

        const recordIds = records.map((r) => r.id);
        const claimed = await exec.query<{ id: string }>(
          `UPDATE revenue_records
          SET payout_id=$1::uuid, updated_at=now(), version=version+1
          WHERE id = ANY($2::uuid[]) AND payout_id IS NULL AND reversed_at IS NULL
          RETURNING id`,
          [payoutId, recordIds],
        );
        if (claimed.length !== records.length) {
          throw new ProblemException(
            "PAYOUT_REVENUE_CONFLICT",
            409,
            "Một phần doanh thu vừa thay đổi trạng thái đồng thời, vui lòng thử lại",
          );
        }

        const allocById = new Map(feeAllocation.allocations.map((a) => [a.id, a]));
        for (const r of records) {
          const alloc = allocById.get(r.id)!;
          await exec.query(
            `INSERT INTO payout_items (
              id, payout_id, revenue_record_id, order_id, category,
              gross_vnd, net_vnd, vat_vnd, platform_fee_vnd, organizer_share_vnd
            ) VALUES (
              $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5,
              $6::bigint, $7::bigint, $8::bigint, $9::bigint, $10::bigint
            ) RETURNING id`,
            [
              randomUUID(),
              payoutId,
              r.id,
              r.order_id,
              r.category,
              r.gross_vnd,
              r.net_vnd,
              r.vat_vnd,
              alloc.platformFeeVnd.toString(),
              alloc.organizerShareVnd.toString(),
            ],
          );
        }

        for (const res of clawbackReservations) {
          const updatedCb = await exec.query(
            `UPDATE organizer_clawbacks
            SET reserved_vnd = reserved_vnd + $2::bigint, updated_at=now(), version=version+1
            WHERE id=$1::uuid AND version=$3 RETURNING id`,
            [res.clawbackId, res.amount.toString(), res.version],
          );
          if (updatedCb.length !== 1) {
            throw new ProblemException("CLAWBACK_CONFLICT", 409, "Công nợ vừa thay đổi đồng thời");
          }
          await exec.query(
            `INSERT INTO clawback_settlements (
              id, clawback_id, source, status, payout_id, amount_vnd, recorded_by
            ) VALUES (
              $1::uuid, $2::uuid, 'PAYOUT_OFFSET', 'RESERVED', $3::uuid, $4::bigint, $5::uuid
            ) RETURNING id`,
            [randomUUID(), res.clawbackId, payoutId, res.amount.toString(), user.userId],
          );
        }

        await this.outbox.add(
          exec,
          newMessage(
            "AuditRecorded",
            {
              actor_id: user.userId,
              action: "PAYOUT_CREATED",
              resource_type: "payout",
              resource_id: payoutId,
              after_state: {
                event_id: eventId,
                organizer_id: event.organizer_id,
                status: created.status,
                net_vnd: created.net_vnd,
                platform_fee_vnd: created.platform_fee_vnd,
                organizer_share_vnd: created.organizer_share_vnd,
                clawback_deducted_vnd: created.clawback_deducted_vnd,
                payout_amount_vnd: created.payout_amount_vnd,
                bank_account_source: created.bank_account_source,
                bank_account_masked: bankResolved.row.account_number_masked,
                forced_before_hold_end: Boolean(options.force_before_hold_end),
              },
            },
            { trace_id: traceId, tenant_id: event.organizer_id },
          ),
          payoutId,
        );

        return toPayoutView(created);
      },
    );
  }

  async listPayouts(
    user: AuthUser,
    filters: {
      organizerId?: string;
      eventId?: string;
      status?: string;
      cursor?: string;
      limit: number;
    },
  ) {
    let organizerId = filters.organizerId;
    if (!user.roles.includes("ADMIN")) {
      if (!user.organizerId || !UUID_RE.test(user.organizerId)) {
        throw new ProblemException("FORBIDDEN", 403, "JWT không có organizer_id hợp lệ");
      }
      if (organizerId && organizerId.toLowerCase() !== user.organizerId.toLowerCase()) {
        throw new ProblemException("FORBIDDEN", 403, "Không được xem payout tổ chức khác");
      }
      organizerId = user.organizerId;
    } else if (organizerId && !UUID_RE.test(organizerId)) {
      throw new ProblemException("INVALID_ORGANIZER_ID", 400, "organizer_id không phải UUID");
    }
    if (filters.eventId && !UUID_RE.test(filters.eventId)) {
      throw new ProblemException("INVALID_EVENT_ID", 400, "event_id không phải UUID");
    }
    if (filters.status && !(PAYOUT_STATUSES as readonly string[]).includes(filters.status)) {
      throw new ProblemException("INVALID_STATUS", 400, "Trạng thái payout không hợp lệ");
    }
    if (filters.cursor && !UUID_RE.test(filters.cursor)) {
      throw new ProblemException("INVALID_CURSOR", 400, "Cursor phải là UUID hợp lệ");
    }

    const { rows } = await this.repo.pool.query<PayoutRow>(
      `SELECT ${PAYOUT_COLUMNS}
      FROM payouts
      WHERE ($1::uuid IS NULL OR organizer_id=$1::uuid)
        AND ($2::uuid IS NULL OR event_id=$2::uuid)
        AND ($3::text IS NULL OR status=$3)
        AND ($4::uuid IS NULL OR (created_at, id) < (
          SELECT created_at, id FROM payouts WHERE id=$4::uuid
        ))
      ORDER BY created_at DESC, id DESC
      LIMIT $5::int`,
      [
        organizerId ?? null,
        filters.eventId ?? null,
        filters.status ?? null,
        filters.cursor ?? null,
        filters.limit + 1,
      ],
    );
    const items = rows.slice(0, filters.limit).map(toPayoutView);
    return {
      items,
      next_cursor: rows.length > filters.limit ? items[items.length - 1].id : null,
    };
  }

  async getPayoutDetail(payoutId: string, user: AuthUser) {
    return this.repo.db.transaction(async (exec) => {
      await exec.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const [payout] = await exec.query<PayoutRow>(
        `SELECT ${PAYOUT_COLUMNS} FROM payouts WHERE id=$1::uuid`,
        [payoutId],
      );
      if (!payout) {
        throw new ProblemException("PAYOUT_NOT_FOUND", 404, "Không tìm thấy đợt payout");
      }
      if (!user.roles.includes("ADMIN")) assertSameOrganizer(user, payout.organizer_id);

      const items = await exec.query<PayoutItemRow>(
        `SELECT id, revenue_record_id, order_id, category,
          gross_vnd::text, net_vnd::text, vat_vnd::text,
          platform_fee_vnd::text, organizer_share_vnd::text, created_at
        FROM payout_items
        WHERE payout_id=$1::uuid
        ORDER BY created_at ASC, id ASC`,
        [payoutId],
      );

      const clawbackOffsets = await exec.query<{
        id: string;
        clawback_id: string;
        status: string;
        amount_vnd: string;
        created_at: Date;
      }>(
        `SELECT id, clawback_id, status, amount_vnd::text, created_at
        FROM clawback_settlements
        WHERE payout_id=$1::uuid AND source='PAYOUT_OFFSET'
        ORDER BY created_at ASC, id ASC`,
        [payoutId],
      );

      return {
        ...toPayoutView(payout),
        items: items.map(toPayoutItemView),
        clawback_offsets: clawbackOffsets.map((c) => ({
          id: c.id,
          clawback_id: c.clawback_id,
          status: c.status,
          amount_vnd: c.amount_vnd,
          created_at: c.created_at.toISOString(),
        })),
      };
    });
  }

  async getPayoutBankDetails(payoutId: string, user: AuthUser, traceId?: string) {
    return this.repo.db.transaction(async (exec) => {
      const [payout] = await exec.query<PayoutRow>(
        `SELECT ${PAYOUT_COLUMNS} FROM payouts WHERE id=$1::uuid`,
        [payoutId],
      );
      if (!payout) {
        throw new ProblemException("PAYOUT_NOT_FOUND", 404, "Không tìm thấy đợt payout");
      }

      const accountNumber = this.crypto.decrypt(
        ["payout", payout.id.toLowerCase()],
        payout.bank_account_key_id,
        payout.bank_account_number_enc,
      );
      const snap = payout.bank_snapshot as {
        bank_code: string;
        bank_name: string;
        branch_name: string | null;
        account_holder_name: string;
        account_number_masked: string;
        account_number_last4: string;
        tax_code: string | null;
      };

      // Mọi lần xem số tài khoản giải mã đầy đủ đều phải được ghi nhận trong chuỗi Audit.
      await this.outbox.add(
        exec,
        newMessage(
          "AuditRecorded",
          {
            actor_id: user.userId,
            action: "PAYOUT_BANK_DETAILS_VIEWED",
            resource_type: "payout",
            resource_id: payout.id,
            after_state: {
              organizer_id: payout.organizer_id,
              event_id: payout.event_id,
              status: payout.status,
              account_number_masked: snap.account_number_masked,
            },
          },
          { trace_id: traceId, tenant_id: payout.organizer_id },
        ),
        payout.id,
      );

      return {
        payout_id: payout.id,
        organizer_id: payout.organizer_id,
        event_id: payout.event_id,
        status: payout.status,
        payout_amount_vnd: payout.payout_amount_vnd,
        bank_code: snap.bank_code,
        bank_name: snap.bank_name,
        branch_name: snap.branch_name,
        account_holder_name: snap.account_holder_name,
        account_number: accountNumber,
        account_number_masked: snap.account_number_masked,
        tax_code: snap.tax_code,
      };
    });
  }

  async approvePayout(
    payoutId: string,
    user: AuthUser,
    idempotencyKey: string | undefined,
    note?: string,
    traceId?: string,
  ) {
    return this.idempotency.execute(
      "payout.approve",
      idempotencyKey,
      user,
      { payoutId, note: note?.trim() ?? null },
      async (exec) => {
        const [peek] = await exec.query<{ organizer_id: string; event_id: string }>(
          "SELECT organizer_id, event_id FROM payouts WHERE id=$1::uuid",
          [payoutId],
        );
        if (!peek) {
          throw new ProblemException("PAYOUT_NOT_FOUND", 404, "Không tìm thấy đợt payout");
        }
        await this.lockOrgAndEvent(exec, peek.organizer_id, peek.event_id);

        const [payout] = await exec.query<PayoutRow>(
          `SELECT ${PAYOUT_COLUMNS} FROM payouts WHERE id=$1::uuid FOR UPDATE`,
          [payoutId],
        );
        if (!payout) {
          throw new ProblemException("PAYOUT_NOT_FOUND", 404, "Không tìm thấy đợt payout");
        }
        if (!canTransitionPayout(payout.status, "APPROVED", payout.ledger_accrued)) {
          throw new ProblemException(
            "INVALID_PAYOUT_STATE",
            409,
            `Không thể duyệt payout từ trạng thái ${payout.status}`,
          );
        }

        const [event] = await exec.query<{ status: string }>(
          "SELECT status FROM events_ref WHERE event_id=$1::uuid",
          [payout.event_id],
        );
        if (event?.status === "CANCELLED") {
          throw new ProblemException("EVENT_CANCELLED", 409, "Sự kiện đã hủy, không thể duyệt");
        }
        const refunded = await exec.query(
          "SELECT id FROM revenue_records WHERE payout_id=$1::uuid AND reversed_at IS NOT NULL LIMIT 1",
          [payout.id],
        );
        if (refunded.length) {
          throw new ProblemException(
            "PAYOUT_CONTAINS_REFUNDED_ORDERS",
            409,
            "Payout chứa đơn đã hoàn tiền; hãy hủy và lập lại đợt mới",
          );
        }

        const [updated] = await exec.query<PayoutRow>(
          `UPDATE payouts
          SET status='APPROVED', ledger_accrued=true, approved_by=$2::uuid, approved_at=now(),
              note=COALESCE($3, note), updated_at=now(), version=version+1
          WHERE id=$1::uuid AND status='PENDING_APPROVAL' AND version=$4
          RETURNING ${PAYOUT_COLUMNS}`,
          [payout.id, user.userId, note?.trim() || null, payout.version],
        );
        if (!updated) {
          throw new ProblemException("PAYOUT_CONFLICT", 409, "Payout vừa thay đổi đồng thời");
        }

        await postLedgerTransaction(exec, {
          referenceId: payout.id,
          kind: "PAYOUT_ACCRUAL",
          refType: "PAYOUT",
          entries: [
            { account: "REVENUE_TICKET", debitVnd: BigInt(payout.ticket_net_vnd) },
            { account: "REVENUE_MERCH", debitVnd: BigInt(payout.merch_net_vnd) },
            { account: "PLATFORM_FEE_REVENUE", creditVnd: BigInt(payout.platform_fee_vnd) },
            { account: "ORGANIZER_PAYABLE", creditVnd: BigInt(payout.organizer_share_vnd) },
          ],
        });

        await this.outbox.add(
          exec,
          newMessage(
            "AuditRecorded",
            {
              actor_id: user.userId,
              action: "PAYOUT_APPROVED",
              resource_type: "payout",
              resource_id: payout.id,
              before_state: { status: payout.status, version: payout.version },
              after_state: {
                status: updated.status,
                version: updated.version,
                platform_fee_vnd: updated.platform_fee_vnd,
                organizer_share_vnd: updated.organizer_share_vnd,
                payout_amount_vnd: updated.payout_amount_vnd,
              },
            },
            { trace_id: traceId, tenant_id: payout.organizer_id },
          ),
          payout.id,
        );

        await this.emitStatusChanged(exec, updated, "APPROVED", traceId);

        return toPayoutView(updated);
      },
    );
  }

  async rejectPayout(
    payoutId: string,
    user: AuthUser,
    idempotencyKey: string | undefined,
    reason: string,
    traceId?: string,
  ) {
    const cleanReason = reason.trim();
    return this.idempotency.execute(
      "payout.reject",
      idempotencyKey,
      user,
      { payoutId, reason: cleanReason },
      async (exec) => {
        const [peek] = await exec.query<{ organizer_id: string; event_id: string }>(
          "SELECT organizer_id, event_id FROM payouts WHERE id=$1::uuid",
          [payoutId],
        );
        if (!peek) {
          throw new ProblemException("PAYOUT_NOT_FOUND", 404, "Không tìm thấy đợt payout");
        }
        await this.lockOrgAndEvent(exec, peek.organizer_id, peek.event_id);

        const [payout] = await exec.query<PayoutRow>(
          `SELECT ${PAYOUT_COLUMNS} FROM payouts WHERE id=$1::uuid FOR UPDATE`,
          [payoutId],
        );
        if (!payout) {
          throw new ProblemException("PAYOUT_NOT_FOUND", 404, "Không tìm thấy đợt payout");
        }
        if (!canTransitionPayout(payout.status, "REJECTED", payout.ledger_accrued)) {
          throw new ProblemException(
            "INVALID_PAYOUT_STATE",
            409,
            `Chỉ có thể từ chối payout ở trạng thái PENDING_APPROVAL (hiện tại: ${payout.status})`,
          );
        }

        const [updated] = await exec.query<PayoutRow>(
          `UPDATE payouts
          SET status='REJECTED', rejection_reason=$2, updated_at=now(), version=version+1
          WHERE id=$1::uuid AND status='PENDING_APPROVAL' AND version=$3
          RETURNING ${PAYOUT_COLUMNS}`,
          [payout.id, cleanReason, payout.version],
        );
        if (!updated) {
          throw new ProblemException("PAYOUT_CONFLICT", 409, "Payout vừa thay đổi đồng thời");
        }

        await exec.query(
          "UPDATE revenue_records SET payout_id=NULL, updated_at=now(), version=version+1 WHERE payout_id=$1::uuid RETURNING id",
          [payout.id],
        );
        await this.releaseClawbackReservations(exec, payout.id);

        await this.outbox.add(
          exec,
          newMessage(
            "AuditRecorded",
            {
              actor_id: user.userId,
              action: "PAYOUT_REJECTED",
              resource_type: "payout",
              resource_id: payout.id,
              before_state: { status: payout.status },
              after_state: { status: updated.status, rejection_reason: cleanReason },
            },
            { trace_id: traceId, tenant_id: payout.organizer_id },
          ),
          payout.id,
        );

        await this.emitStatusChanged(exec, updated, "REJECTED", traceId);

        return toPayoutView(updated);
      },
    );
  }

  async holdPayout(
    payoutId: string,
    user: AuthUser,
    idempotencyKey: string | undefined,
    reason: string,
    traceId?: string,
  ) {
    const cleanReason = reason.trim();
    return this.idempotency.execute(
      "payout.hold",
      idempotencyKey,
      user,
      { payoutId, reason: cleanReason },
      async (exec) => {
        const [peek] = await exec.query<{ organizer_id: string; event_id: string }>(
          "SELECT organizer_id, event_id FROM payouts WHERE id=$1::uuid",
          [payoutId],
        );
        if (!peek) {
          throw new ProblemException("PAYOUT_NOT_FOUND", 404, "Không tìm thấy đợt payout");
        }
        await this.lockOrgAndEvent(exec, peek.organizer_id, peek.event_id);

        const [payout] = await exec.query<PayoutRow>(
          `SELECT ${PAYOUT_COLUMNS} FROM payouts WHERE id=$1::uuid FOR UPDATE`,
          [payoutId],
        );
        if (!payout) {
          throw new ProblemException("PAYOUT_NOT_FOUND", 404, "Không tìm thấy đợt payout");
        }
        if (!canTransitionPayout(payout.status, "ON_HOLD", payout.ledger_accrued)) {
          throw new ProblemException(
            "INVALID_PAYOUT_STATE",
            409,
            `Không thể tạm giữ payout từ trạng thái ${payout.status}`,
          );
        }

        const [updated] = await exec.query<PayoutRow>(
          `UPDATE payouts
          SET status='ON_HOLD', hold_reason=$2, updated_at=now(), version=version+1
          WHERE id=$1::uuid AND status=$3 AND version=$4
          RETURNING ${PAYOUT_COLUMNS}`,
          [payout.id, cleanReason, payout.status, payout.version],
        );
        if (!updated) {
          throw new ProblemException("PAYOUT_CONFLICT", 409, "Payout vừa thay đổi đồng thời");
        }

        await this.outbox.add(
          exec,
          newMessage(
            "AuditRecorded",
            {
              actor_id: user.userId,
              action: "PAYOUT_HELD",
              resource_type: "payout",
              resource_id: payout.id,
              before_state: { status: payout.status },
              after_state: { status: updated.status, hold_reason: cleanReason },
            },
            { trace_id: traceId, tenant_id: payout.organizer_id },
          ),
          payout.id,
        );

        await this.emitStatusChanged(exec, updated, "HELD", traceId);

        return toPayoutView(updated);
      },
    );
  }

  async releaseHoldPayout(
    payoutId: string,
    user: AuthUser,
    idempotencyKey: string | undefined,
    note?: string,
    traceId?: string,
  ) {
    return this.idempotency.execute(
      "payout.release_hold",
      idempotencyKey,
      user,
      { payoutId, note: note?.trim() ?? null },
      async (exec) => {
        const [peek] = await exec.query<{ organizer_id: string; event_id: string }>(
          "SELECT organizer_id, event_id FROM payouts WHERE id=$1::uuid",
          [payoutId],
        );
        if (!peek) {
          throw new ProblemException("PAYOUT_NOT_FOUND", 404, "Không tìm thấy đợt payout");
        }
        await this.lockOrgAndEvent(exec, peek.organizer_id, peek.event_id);

        const [payout] = await exec.query<PayoutRow>(
          `SELECT ${PAYOUT_COLUMNS} FROM payouts WHERE id=$1::uuid FOR UPDATE`,
          [payoutId],
        );
        if (!payout) {
          throw new ProblemException("PAYOUT_NOT_FOUND", 404, "Không tìm thấy đợt payout");
        }
        if (payout.status !== "ON_HOLD") {
          throw new ProblemException(
            "INVALID_PAYOUT_STATE",
            409,
            `Chỉ có thể gỡ tạm giữ từ trạng thái ON_HOLD (hiện tại: ${payout.status})`,
          );
        }

        const [event] = await exec.query<{ status: string }>(
          "SELECT status FROM events_ref WHERE event_id=$1::uuid",
          [payout.event_id],
        );
        if (event?.status === "CANCELLED") {
          throw new ProblemException(
            "EVENT_CANCELLED",
            409,
            "Sự kiện đã hủy; hãy hủy payout thay vì gỡ tạm giữ",
          );
        }

        const refunded = await exec.query(
          "SELECT id FROM revenue_records WHERE payout_id=$1::uuid AND reversed_at IS NOT NULL LIMIT 1",
          [payout.id],
        );
        if (refunded.length) {
          throw new ProblemException(
            "PAYOUT_CONTAINS_REFUNDED_ORDERS",
            409,
            "Payout chứa đơn đã hoàn tiền; bắt buộc phải hủy để lập lại với số tiền đúng",
          );
        }

        const target = resolveReleaseHoldTarget(payout.ledger_accrued);
        const [updated] = await exec.query<PayoutRow>(
          `UPDATE payouts
          SET status=$2, hold_reason=NULL, note=COALESCE($3, note), updated_at=now(), version=version+1
          WHERE id=$1::uuid AND status='ON_HOLD' AND version=$4
          RETURNING ${PAYOUT_COLUMNS}`,
          [payout.id, target, note?.trim() || null, payout.version],
        );
        if (!updated) {
          throw new ProblemException("PAYOUT_CONFLICT", 409, "Payout vừa thay đổi đồng thời");
        }

        await this.outbox.add(
          exec,
          newMessage(
            "AuditRecorded",
            {
              actor_id: user.userId,
              action: "PAYOUT_HOLD_RELEASED",
              resource_type: "payout",
              resource_id: payout.id,
              before_state: { status: payout.status, hold_reason: payout.hold_reason },
              after_state: { status: updated.status },
            },
            { trace_id: traceId, tenant_id: payout.organizer_id },
          ),
          payout.id,
        );

        await this.emitStatusChanged(exec, updated, "HOLD_RELEASED", traceId);

        return toPayoutView(updated);
      },
    );
  }

  async cancelPayout(
    payoutId: string,
    user: AuthUser,
    idempotencyKey: string | undefined,
    reason: string,
    traceId?: string,
  ) {
    const cleanReason = reason.trim();
    return this.idempotency.execute(
      "payout.cancel",
      idempotencyKey,
      user,
      { payoutId, reason: cleanReason },
      async (exec) => {
        const [peek] = await exec.query<{ organizer_id: string; event_id: string }>(
          "SELECT organizer_id, event_id FROM payouts WHERE id=$1::uuid",
          [payoutId],
        );
        if (!peek) {
          throw new ProblemException("PAYOUT_NOT_FOUND", 404, "Không tìm thấy đợt payout");
        }
        await this.lockOrgAndEvent(exec, peek.organizer_id, peek.event_id);

        const [payout] = await exec.query<PayoutRow>(
          `SELECT ${PAYOUT_COLUMNS} FROM payouts WHERE id=$1::uuid FOR UPDATE`,
          [payoutId],
        );
        if (!payout) {
          throw new ProblemException("PAYOUT_NOT_FOUND", 404, "Không tìm thấy đợt payout");
        }
        if (!canTransitionPayout(payout.status, "CANCELLED", payout.ledger_accrued)) {
          throw new ProblemException(
            "INVALID_PAYOUT_STATE",
            409,
            `Không thể hủy payout từ trạng thái ${payout.status}`,
          );
        }

        const [updated] = await exec.query<PayoutRow>(
          `UPDATE payouts
          SET status='CANCELLED', cancellation_reason=$2, updated_at=now(), version=version+1
          WHERE id=$1::uuid AND status=$3 AND version=$4
          RETURNING ${PAYOUT_COLUMNS}`,
          [payout.id, cleanReason, payout.status, payout.version],
        );
        if (!updated) {
          throw new ProblemException("PAYOUT_CONFLICT", 409, "Payout vừa thay đổi đồng thời");
        }

        if (payout.ledger_accrued) {
          await postLedgerTransaction(exec, {
            referenceId: payout.id,
            kind: "PAYOUT_REVERSAL",
            refType: "PAYOUT",
            entries: [
              { account: "PLATFORM_FEE_REVENUE", debitVnd: BigInt(payout.platform_fee_vnd) },
              { account: "ORGANIZER_PAYABLE", debitVnd: BigInt(payout.organizer_share_vnd) },
              { account: "REVENUE_TICKET", creditVnd: BigInt(payout.ticket_net_vnd) },
              { account: "REVENUE_MERCH", creditVnd: BigInt(payout.merch_net_vnd) },
            ],
          });
        }

        await exec.query(
          "UPDATE revenue_records SET payout_id=NULL, updated_at=now(), version=version+1 WHERE payout_id=$1::uuid RETURNING id",
          [payout.id],
        );
        await this.releaseClawbackReservations(exec, payout.id);

        await this.outbox.add(
          exec,
          newMessage(
            "AuditRecorded",
            {
              actor_id: user.userId,
              action: "PAYOUT_CANCELLED",
              resource_type: "payout",
              resource_id: payout.id,
              before_state: { status: payout.status, ledger_accrued: payout.ledger_accrued },
              after_state: { status: updated.status, cancellation_reason: cleanReason },
            },
            { trace_id: traceId, tenant_id: payout.organizer_id },
          ),
          payout.id,
        );

        await this.emitStatusChanged(exec, updated, "CANCELLED", traceId);

        return toPayoutView(updated);
      },
    );
  }

  async payPayout(
    payoutId: string,
    user: AuthUser,
    idempotencyKey: string | undefined,
    input: PayPayoutInput,
    traceId?: string,
  ) {
    if (input.transfer_mode === "DEMO_SIMULATED" && this.env.NODE_ENV === "production") {
      throw new ProblemException(
        "DEMO_PAYOUT_FORBIDDEN",
        403,
        "Chế độ chi trả mô phỏng bị cấm ở môi trường production",
      );
    }
    const providedRef = input.bank_reference?.trim() || null;
    if (input.transfer_mode === "MANUAL_BANK" && (!providedRef || providedRef.length < 3)) {
      throw new ProblemException(
        "BANK_REFERENCE_REQUIRED",
        400,
        "Chuyển khoản thủ công bắt buộc có mã giao dịch ngân hàng (tối thiểu 3 ký tự)",
      );
    }

    return this.idempotency.execute(
      "payout.pay",
      idempotencyKey,
      user,
      {
        payoutId,
        transfer_mode: input.transfer_mode,
        bank_reference: providedRef,
        note: input.note?.trim() ?? null,
      },
      async (exec) => {
        // Thứ tự khóa chuẩn ADR-0022: idempotency -> treasury -> organizer -> event
        await exec.query("SELECT pg_advisory_xact_lock(406, 1)");
        const [peek] = await exec.query<{ organizer_id: string; event_id: string }>(
          "SELECT organizer_id, event_id FROM payouts WHERE id=$1::uuid",
          [payoutId],
        );
        if (!peek) {
          throw new ProblemException("PAYOUT_NOT_FOUND", 404, "Không tìm thấy đợt payout");
        }
        await this.lockOrgAndEvent(exec, peek.organizer_id, peek.event_id);

        const [payout] = await exec.query<PayoutRow>(
          `SELECT ${PAYOUT_COLUMNS} FROM payouts WHERE id=$1::uuid FOR UPDATE`,
          [payoutId],
        );
        if (!payout) {
          throw new ProblemException("PAYOUT_NOT_FOUND", 404, "Không tìm thấy đợt payout");
        }
        if (!canTransitionPayout(payout.status, "PAID", payout.ledger_accrued)) {
          throw new ProblemException(
            "INVALID_PAYOUT_STATE",
            409,
            `Chỉ có thể xác nhận chi trả khi payout đang ở APPROVED (hiện tại: ${payout.status})`,
          );
        }

        const [event] = await exec.query<{ status: string }>(
          "SELECT status FROM events_ref WHERE event_id=$1::uuid",
          [payout.event_id],
        );
        if (event?.status === "CANCELLED") {
          throw new ProblemException("EVENT_CANCELLED", 409, "Sự kiện đã hủy, không thể chi trả");
        }
        const refunded = await exec.query(
          "SELECT id FROM revenue_records WHERE payout_id=$1::uuid AND reversed_at IS NOT NULL LIMIT 1",
          [payout.id],
        );
        if (refunded.length) {
          throw new ProblemException(
            "PAYOUT_CONTAINS_REFUNDED_ORDERS",
            409,
            "Payout chứa đơn đã hoàn tiền; hãy hủy và lập lại",
          );
        }

        const bankReference =
          providedRef ?? `DEMO-${payout.id.replace(/-/g, "").slice(0, 12).toUpperCase()}`;
        const dup = await exec.query("SELECT id FROM payouts WHERE bank_reference=$1", [
          bankReference,
        ]);
        if (dup.length) {
          throw new ProblemException(
            "DUPLICATE_BANK_REFERENCE",
            409,
            "Mã giao dịch chuyển khoản đã được dùng cho đợt payout khác",
          );
        }

        const cashRequired = BigInt(payout.payout_amount_vnd);
        if (cashRequired > 0n) {
          const balances = await getLedgerBalances(exec);
          if (balances.platformCash < cashRequired) {
            throw new ProblemException(
              "INSUFFICIENT_PLATFORM_CASH",
              409,
              `Số dư quỹ sàn PLATFORM_CASH (${balances.platformCash.toString()} VND) không đủ để chi trả (${cashRequired.toString()} VND). Hãy ghi nhận đối soát tiền về từ cổng thanh toán trước.`,
            );
          }
        }

        const [updated] = await exec.query<PayoutRow>(
          `UPDATE payouts
          SET status='PAID', paid_by=$2::uuid, paid_at=now(), bank_reference=$3,
              transfer_mode=$4, note=COALESCE($5, note), updated_at=now(), version=version+1
          WHERE id=$1::uuid AND status='APPROVED' AND version=$6
          RETURNING ${PAYOUT_COLUMNS}`,
          [
            payout.id,
            user.userId,
            bankReference,
            input.transfer_mode,
            input.note?.trim() || null,
            payout.version,
          ],
        );
        if (!updated) {
          throw new ProblemException("PAYOUT_CONFLICT", 409, "Payout vừa thay đổi đồng thời");
        }

        await this.applyClawbackReservations(exec, payout.id);

        await postLedgerTransaction(exec, {
          referenceId: payout.id,
          kind: "PAYOUT_DISBURSED",
          refType: "PAYOUT",
          entries: [
            { account: "ORGANIZER_PAYABLE", debitVnd: BigInt(payout.organizer_share_vnd) },
            { account: "ORGANIZER_CLAWBACK", creditVnd: BigInt(payout.clawback_deducted_vnd) },
            { account: "PLATFORM_CASH", creditVnd: cashRequired },
          ],
        });

        await this.outbox.add(
          exec,
          newMessage(
            "AuditRecorded",
            {
              actor_id: user.userId,
              action: "PAYOUT_PAID",
              resource_type: "payout",
              resource_id: payout.id,
              before_state: { status: payout.status },
              after_state: {
                status: updated.status,
                transfer_mode: updated.transfer_mode,
                bank_reference: updated.bank_reference,
                organizer_share_vnd: updated.organizer_share_vnd,
                clawback_deducted_vnd: updated.clawback_deducted_vnd,
                payout_amount_vnd: updated.payout_amount_vnd,
              },
            },
            { trace_id: traceId, tenant_id: payout.organizer_id },
          ),
          payout.id,
        );

        await this.emitStatusChanged(exec, updated, "PAID", traceId);

        return toPayoutView(updated);
      },
    );
  }
}
