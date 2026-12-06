-- S-501: xử lý quỹ chờ xử lý UNCLAIMED_SELLER_FUNDS của payout bị từ chối: trả lại người bán hoặc sung công (ADR-0025).
ALTER TABLE "ledger_transactions" DROP CONSTRAINT "ledger_kind";
ALTER TABLE "ledger_transactions"
  ADD CONSTRAINT "ledger_kind" CHECK ("kind" IN (
    'SALE',
    'REFUND',
    'PROVIDER_SETTLEMENT',
    'PAYOUT_ACCRUAL',
    'PAYOUT_REVERSAL',
    'PAYOUT_DISBURSED',
    'CLAWBACK',
    'CLAWBACK_SETTLED',
    'RESALE_ACCRUAL',
    'RESALE_PAYOUT_DISBURSED',
    'RESALE_PAYOUT_REJECTED',
    'RESALE_UNCLAIMED_RETURNED',
    'RESALE_UNCLAIMED_FORFEITED'
  ));

ALTER TABLE "ledger_entries" DROP CONSTRAINT "ledger_account";
ALTER TABLE "ledger_entries"
  ADD CONSTRAINT "ledger_account" CHECK ("account" IN (
    'PROVIDER_RECEIVABLE',
    'PLATFORM_CASH',
    'REVENUE_TICKET',
    'REVENUE_MERCH',
    'VAT_PAYABLE_TICKET',
    'VAT_PAYABLE_MERCH',
    'PLATFORM_FEE_REVENUE',
    'ORGANIZER_PAYABLE',
    'ORGANIZER_CLAWBACK',
    'SELLER_PAYABLE',
    'UNCLAIMED_SELLER_FUNDS',
    'PLATFORM_OTHER_INCOME'
  ));

ALTER TABLE "resale_payouts"
  ADD COLUMN "unclaimed_resolution" TEXT,
  ADD COLUMN "resolved_by" UUID,
  ADD COLUMN "resolved_at" TIMESTAMPTZ,
  ADD COLUMN "resolution_note" TEXT;

ALTER TABLE "resale_payouts"
  ADD CONSTRAINT "resale_payouts_resolution_ck" CHECK (
    "unclaimed_resolution" IS NULL
    OR ("status" = 'REJECTED' AND "unclaimed_resolution" IN ('RETURN_APPROVED', 'RETURNED', 'FORFEITED'))
  ),
  -- Trả lại cần snapshot tài khoản (đã chụp lại lúc duyệt trả); chỉ trạng thái cuối mới có người/thời gian xử lý.
  ADD CONSTRAINT "resale_payouts_resolution_return_ck" CHECK (
    "unclaimed_resolution" IS NULL OR "unclaimed_resolution" = 'FORFEITED'
    OR ("account_number_enc" IS NOT NULL AND "key_id" IS NOT NULL AND "bank_code" IS NOT NULL
        AND "account_holder_name" IS NOT NULL)
  ),
  ADD CONSTRAINT "resale_payouts_resolution_final_ck" CHECK (
    ("unclaimed_resolution" IN ('RETURNED', 'FORFEITED')) = ("resolved_by" IS NOT NULL AND "resolved_at" IS NOT NULL)
  ),
  ADD CONSTRAINT "resale_payouts_resolution_paid_ck" CHECK (
    "unclaimed_resolution" IS DISTINCT FROM 'RETURNED'
    OR ("paid_by" IS NOT NULL AND "paid_at" IS NOT NULL AND "bank_reference" IS NOT NULL)
  ),
  ADD CONSTRAINT "resale_payouts_resolution_note_ck" CHECK (
    "unclaimed_resolution" IS DISTINCT FROM 'FORFEITED' OR "resolution_note" IS NOT NULL
  );
