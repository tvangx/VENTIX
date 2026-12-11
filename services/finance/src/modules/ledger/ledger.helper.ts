import { randomUUID } from "node:crypto";
import { SqlExecutor } from "@ticketing/outbox-inbox";

export type LedgerKind =
  | "SALE"
  | "REFUND"
  | "PROVIDER_SETTLEMENT"
  | "PAYOUT_ACCRUAL"
  | "PAYOUT_REVERSAL"
  | "PAYOUT_DISBURSED"
  | "CLAWBACK"
  | "CLAWBACK_SETTLED"
  | "RESALE_ACCRUAL"
  | "RESALE_PAYOUT_DISBURSED"
  | "RESALE_PAYOUT_REJECTED"
  | "RESALE_UNCLAIMED_RETURNED"
  | "RESALE_UNCLAIMED_FORFEITED";

export type LedgerAccount =
  | "PROVIDER_RECEIVABLE"
  | "PLATFORM_CASH"
  | "REVENUE_TICKET"
  | "REVENUE_MERCH"
  | "VAT_PAYABLE_TICKET"
  | "VAT_PAYABLE_MERCH"
  | "PLATFORM_FEE_REVENUE"
  | "ORGANIZER_PAYABLE"
  | "ORGANIZER_CLAWBACK"
  | "SELLER_PAYABLE"
  | "UNCLAIMED_SELLER_FUNDS"
  | "PLATFORM_OTHER_INCOME"
  | "PAYMENT_GATEWAY_FEE_EXPENSE";

export type PaymentProvider = "VNPAY" | "MOMO" | "MOCK";
export const PAYMENT_PROVIDERS: readonly PaymentProvider[] = ["VNPAY", "MOMO", "MOCK"];

export type LedgerRefType = "ORDER" | "SETTLEMENT" | "PAYOUT" | "CLAWBACK" | "RESALE_PAYOUT";

export interface LedgerEntryInput {
  account: LedgerAccount;
  debitVnd?: bigint;
  creditVnd?: bigint;
  /** Chỉ dùng cho PROVIDER_RECEIVABLE; bỏ trống = chưa phân bổ cổng (số dư cũ). */
  provider?: PaymentProvider | null;
}

export interface LedgerBalances {
  providerReceivable: bigint;
  platformCash: bigint;
  unallocatedRevenueTicket: bigint;
  unallocatedRevenueMerch: bigint;
  vatPayableTicket: bigint;
  vatPayableMerch: bigint;
  platformFeeRevenue: bigint;
  organizerPayable: bigint;
  organizerClawback: bigint;
  sellerPayable: bigint;
  unclaimedSellerFunds: bigint;
  platformOtherIncome: bigint;
  gatewayFeeExpense: bigint;
}

/**
 * Ghi một nhóm bút toán cân đối vào ledger_transactions + ledger_entries trong cùng DB transaction.
 * Bỏ qua các dòng 0 đồng; trigger PostgreSQL vẫn kiểm tra cân đối và niêm phong created_xid tại COMMIT.
 */
export async function postLedgerTransaction(
  exec: SqlExecutor,
  params: {
    referenceId: string;
    kind: LedgerKind;
    refType: LedgerRefType;
    entries: readonly LedgerEntryInput[];
  },
): Promise<string> {
  const nonZero = params.entries.filter((e) => (e.debitVnd ?? 0n) > 0n || (e.creditVnd ?? 0n) > 0n);
  if (nonZero.length === 0) {
    throw new Error(`Ledger transaction ${params.kind} has no non-zero entries`);
  }
  let totalDebit = 0n;
  let totalCredit = 0n;
  for (const e of nonZero) {
    const debit = e.debitVnd ?? 0n;
    const credit = e.creditVnd ?? 0n;
    if (debit < 0n || credit < 0n || (debit > 0n && credit > 0n)) {
      throw new Error(`Invalid ledger entry on account ${e.account}`);
    }
    totalDebit += debit;
    totalCredit += credit;
  }
  if (totalDebit !== totalCredit) {
    throw new Error(
      `Unbalanced ledger transaction ${params.kind}: debit=${totalDebit} credit=${totalCredit}`,
    );
  }

  const txnId = randomUUID();
  await exec.query(
    "INSERT INTO ledger_transactions (id, order_id, kind) VALUES ($1::uuid, $2::uuid, $3) RETURNING id",
    [txnId, params.referenceId, params.kind],
  );
  for (const e of nonZero) {
    await exec.query(
      `INSERT INTO ledger_entries (id, txn_id, account, debit_vnd, credit_vnd, ref_type, ref_id, provider)
      VALUES ($1::uuid, $2::uuid, $3, $4::bigint, $5::bigint, $6, $7::uuid, $8) RETURNING id`,
      [
        randomUUID(),
        txnId,
        e.account,
        (e.debitVnd ?? 0n).toString(),
        (e.creditVnd ?? 0n).toString(),
        params.refType,
        params.referenceId,
        e.provider ?? null,
      ],
    );
  }
  return txnId;
}

export async function getLedgerBalances(exec: SqlExecutor): Promise<LedgerBalances> {
  const rows = await exec.query<{ account: LedgerAccount; debit: string; credit: string }>(
    `SELECT account,
      COALESCE(sum(debit_vnd), 0)::text AS debit,
      COALESCE(sum(credit_vnd), 0)::text AS credit
    FROM ledger_entries
    GROUP BY account`,
  );
  const byAccount = new Map<LedgerAccount, { debit: bigint; credit: bigint }>();
  for (const row of rows) {
    byAccount.set(row.account, { debit: BigInt(row.debit), credit: BigInt(row.credit) });
  }
  const dr = (acc: LedgerAccount) => {
    const v = byAccount.get(acc);
    return v ? v.debit - v.credit : 0n;
  };
  const cr = (acc: LedgerAccount) => {
    const v = byAccount.get(acc);
    return v ? v.credit - v.debit : 0n;
  };
  return {
    providerReceivable: dr("PROVIDER_RECEIVABLE"),
    platformCash: dr("PLATFORM_CASH"),
    unallocatedRevenueTicket: cr("REVENUE_TICKET"),
    unallocatedRevenueMerch: cr("REVENUE_MERCH"),
    vatPayableTicket: cr("VAT_PAYABLE_TICKET"),
    vatPayableMerch: cr("VAT_PAYABLE_MERCH"),
    platformFeeRevenue: cr("PLATFORM_FEE_REVENUE"),
    organizerPayable: cr("ORGANIZER_PAYABLE"),
    organizerClawback: dr("ORGANIZER_CLAWBACK"),
    sellerPayable: cr("SELLER_PAYABLE"),
    unclaimedSellerFunds: cr("UNCLAIMED_SELLER_FUNDS"),
    platformOtherIncome: cr("PLATFORM_OTHER_INCOME"),
    gatewayFeeExpense: dr("PAYMENT_GATEWAY_FEE_EXPENSE"),
  };
}

/**
 * Số dư phải thu theo từng cổng. Khóa `null` là phần cũ chưa gán cổng (trước ADR-0030).
 * Chỉ trả các khóa có dòng sổ cái; số có thể âm nếu hoàn tiền vượt quá phần đã ghi nhận cho cổng đó.
 */
export async function getProviderReceivables(
  exec: SqlExecutor,
): Promise<Map<PaymentProvider | null, bigint>> {
  const rows = await exec.query<{ provider: PaymentProvider | null; balance: string }>(
    `SELECT provider, (COALESCE(sum(debit_vnd),0) - COALESCE(sum(credit_vnd),0))::text AS balance
    FROM ledger_entries WHERE account='PROVIDER_RECEIVABLE' GROUP BY provider`,
  );
  return new Map(rows.map((r) => [r.provider, BigInt(r.balance)]));
}

/** Cổng đã thu một payment (từ PaymentSucceeded); null nếu chưa có bản ghi. */
export async function providerOfPayment(
  exec: SqlExecutor,
  paymentId: string,
): Promise<PaymentProvider | null> {
  const [row] = await exec.query<{ provider: PaymentProvider }>(
    "SELECT provider FROM payment_providers WHERE payment_id=$1::uuid",
    [paymentId],
  );
  return row?.provider ?? null;
}
