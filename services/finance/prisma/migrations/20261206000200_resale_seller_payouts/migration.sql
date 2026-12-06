-- S-501: chi trả cho người bán resale (Admin duyệt + chuyển khoản thủ công, phí nền tảng cấu hình, mặc định 5%).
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
    'RESALE_PAYOUT_DISBURSED'
  ));

ALTER TABLE "ledger_entries" DROP CONSTRAINT "ledger_account";
ALTER TABLE "ledger_entries" DROP CONSTRAINT "ledger_ref_type";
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
    'SELLER_PAYABLE'
  )),
  ADD CONSTRAINT "ledger_ref_type" CHECK ("ref_type" IN ('ORDER', 'SETTLEMENT', 'PAYOUT', 'CLAWBACK', 'RESALE_PAYOUT'));

-- Tài khoản nhận tiền của người dùng (người bán): số tài khoản mã hóa AES-GCM như organizer_payout_accounts.
CREATE TABLE "seller_payout_accounts" (
  "id" UUID NOT NULL,
  "user_id" UUID NOT NULL,
  "bank_code" TEXT NOT NULL,
  "bank_name" TEXT NOT NULL,
  "account_holder_name" TEXT NOT NULL,
  "account_number_enc" BYTEA NOT NULL,
  "account_number_last4" TEXT NOT NULL,
  "account_number_masked" TEXT NOT NULL,
  "key_id" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "seller_payout_accounts_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "uq_seller_payout_account_user" ON "seller_payout_accounts"("user_id");
COMMENT ON COLUMN seller_payout_accounts.user_id IS 'ref:identity_db';

CREATE TABLE "resale_payouts" (
  "id" UUID NOT NULL,
  "escrow_id" UUID NOT NULL,
  "resale_order_id" UUID NOT NULL,
  "listing_id" UUID NOT NULL,
  "payment_id" UUID NOT NULL,
  "seller_id" UUID NOT NULL,
  "organizer_id" UUID,
  "reason" TEXT NOT NULL,
  "gross_amount_vnd" BIGINT NOT NULL,
  "platform_fee_rate" NUMERIC(5,4) NOT NULL,
  "platform_fee_vnd" BIGINT NOT NULL,
  "payout_amount_vnd" BIGINT NOT NULL,
  "status" TEXT NOT NULL,
  "bank_code" TEXT,
  "bank_name" TEXT,
  "account_holder_name" TEXT,
  "account_number_enc" BYTEA,
  "account_number_last4" TEXT,
  "key_id" TEXT,
  "approved_by" UUID,
  "approved_at" TIMESTAMPTZ,
  "paid_by" UUID,
  "paid_at" TIMESTAMPTZ,
  "bank_reference" TEXT,
  "note" TEXT,
  "version" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "resale_payouts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "resale_payouts_status_ck" CHECK ("status" IN ('PENDING_APPROVAL', 'APPROVED', 'PAID')),
  CONSTRAINT "resale_payouts_reason_ck" CHECK ("reason" IN ('BUYER_CHECKED_IN', 'EVENT_ENDED', 'ADMIN')),
  CONSTRAINT "resale_payouts_amounts_ck" CHECK (
    "gross_amount_vnd" > 0 AND "platform_fee_vnd" >= 0 AND "platform_fee_vnd" <= "gross_amount_vnd"
    AND "payout_amount_vnd" = "gross_amount_vnd" - "platform_fee_vnd"
    AND "platform_fee_rate" >= 0 AND "platform_fee_rate" <= 1 AND "version" > 0
  ),
  CONSTRAINT "resale_payouts_approved_ck" CHECK (
    "status" = 'PENDING_APPROVAL'
    OR ("account_number_enc" IS NOT NULL AND "key_id" IS NOT NULL AND "bank_code" IS NOT NULL
        AND "account_holder_name" IS NOT NULL AND "approved_by" IS NOT NULL AND "approved_at" IS NOT NULL)
  ),
  CONSTRAINT "resale_payouts_paid_ck" CHECK (
    "status" <> 'PAID' OR ("paid_by" IS NOT NULL AND "paid_at" IS NOT NULL AND "bank_reference" IS NOT NULL)
  )
);
-- Khóa nghiệp vụ idempotent: mỗi escrow chỉ một payout; mã giao dịch ngân hàng không dùng lại.
CREATE UNIQUE INDEX "uq_resale_payout_escrow" ON "resale_payouts"("escrow_id");
CREATE UNIQUE INDEX "uq_resale_payout_order" ON "resale_payouts"("resale_order_id");
CREATE UNIQUE INDEX "uq_resale_payout_bank_reference" ON "resale_payouts"("bank_reference") WHERE "bank_reference" IS NOT NULL;
CREATE INDEX "ix_resale_payout_status" ON "resale_payouts"("status", "id");
CREATE INDEX "ix_resale_payout_seller" ON "resale_payouts"("seller_id", "id");
COMMENT ON COLUMN resale_payouts.escrow_id IS 'ref:resale_db:escrow_holds.id';
COMMENT ON COLUMN resale_payouts.seller_id IS 'ref:identity_db';
COMMENT ON COLUMN resale_payouts.payment_id IS 'ref:payment_db';
