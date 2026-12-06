-- S-501: Admin từ chối vĩnh viễn payout người bán (ADR-0025, quyết định: chuyển sang quỹ chờ xử lý, không đổi tiền cho ai).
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
    'RESALE_PAYOUT_REJECTED'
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
    'UNCLAIMED_SELLER_FUNDS'
  ));

ALTER TABLE "resale_payouts"
  ADD COLUMN "reject_reason" TEXT,
  ADD COLUMN "rejected_by" UUID,
  ADD COLUMN "rejected_at" TIMESTAMPTZ;

ALTER TABLE "resale_payouts" DROP CONSTRAINT "resale_payouts_status_ck";
ALTER TABLE "resale_payouts" DROP CONSTRAINT "resale_payouts_approved_ck";
ALTER TABLE "resale_payouts"
  ADD CONSTRAINT "resale_payouts_status_ck" CHECK ("status" IN ('PENDING_APPROVAL', 'APPROVED', 'ON_HOLD', 'PAID', 'REJECTED')),
  ADD CONSTRAINT "resale_payouts_rejected_ck" CHECK (
    ("status" = 'REJECTED') = ("reject_reason" IS NOT NULL AND "rejected_by" IS NOT NULL AND "rejected_at" IS NOT NULL)
    AND ("status" = 'REJECTED' OR ("reject_reason" IS NULL AND "rejected_by" IS NULL AND "rejected_at" IS NULL))
  ),
  -- Từ chối xóa snapshot tài khoản (giảm dữ liệu cá nhân phải giữ); các trạng thái đã duyệt/đã trả vẫn bắt buộc có snapshot.
  ADD CONSTRAINT "resale_payouts_approved_ck" CHECK (
    "status" IN ('PENDING_APPROVAL', 'REJECTED')
    OR ("status" = 'ON_HOLD' AND "held_from" = 'PENDING_APPROVAL')
    OR ("account_number_enc" IS NOT NULL AND "key_id" IS NOT NULL AND "bank_code" IS NOT NULL
        AND "account_holder_name" IS NOT NULL AND "approved_by" IS NOT NULL AND "approved_at" IS NOT NULL)
  );
