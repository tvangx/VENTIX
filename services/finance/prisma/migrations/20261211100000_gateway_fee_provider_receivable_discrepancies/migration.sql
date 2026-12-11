-- ADR-0030: đối soát quỹ sàn theo từng cổng, phí cổng (MDR), bản ghi chênh lệch, snapshot tên sự kiện của payout.

-- 1. Sổ cái: tài khoản chi phí cổng thanh toán + cột provider cho dòng PROVIDER_RECEIVABLE (NULL = số dư cũ chưa phân bổ).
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
    'PLATFORM_OTHER_INCOME',
    'PAYMENT_GATEWAY_FEE_EXPENSE'
  ));

ALTER TABLE "ledger_entries" ADD COLUMN "provider" TEXT;
ALTER TABLE "ledger_entries"
  ADD CONSTRAINT "ledger_entries_provider_ck" CHECK (
    "provider" IS NULL OR ("account" = 'PROVIDER_RECEIVABLE' AND "provider" IN ('VNPAY', 'MOMO', 'MOCK'))
  );
CREATE INDEX "ledger_entries_receivable_provider_idx" ON "ledger_entries"("provider") WHERE "account" = 'PROVIDER_RECEIVABLE';

-- 2. Cổng thanh toán của từng payment (từ PaymentSucceeded) để gán PROVIDER_RECEIVABLE đúng cổng.
CREATE TABLE "payment_providers" (
  "payment_id" UUID NOT NULL,
  "provider" TEXT NOT NULL,
  "amount_vnd" BIGINT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "payment_providers_pkey" PRIMARY KEY ("payment_id"),
  CONSTRAINT "payment_providers_provider_ck" CHECK ("provider" IN ('VNPAY', 'MOMO', 'MOCK'))
);

-- 3. Phí cổng của đợt đối soát.
ALTER TABLE "provider_settlements" ADD COLUMN "fee_amount_vnd" BIGINT NOT NULL DEFAULT 0;
ALTER TABLE "provider_settlements"
  ADD CONSTRAINT "provider_settlements_fee_ck" CHECK ("fee_amount_vnd" >= 0);

-- 4. Chênh lệch cần người xử lý (không tự đảo bút toán).
CREATE TABLE "finance_discrepancies" (
  "id" UUID NOT NULL,
  "kind" TEXT NOT NULL,
  "dedupe_key" TEXT NOT NULL,
  "resource_type" TEXT NOT NULL,
  "resource_id" UUID NOT NULL,
  "expected_vnd" BIGINT,
  "received_vnd" BIGINT,
  "details" JSONB NOT NULL DEFAULT '{}',
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "finance_discrepancies_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "finance_discrepancies_kind_ck" CHECK ("kind" IN ('REFUND_AMOUNT_MISMATCH'))
);
CREATE UNIQUE INDEX "finance_discrepancies_dedupe_key_key" ON "finance_discrepancies"("dedupe_key");
CREATE INDEX "finance_discrepancies_created_idx" ON "finance_discrepancies"("created_at" DESC, "id" DESC);

-- 5. Snapshot tên sự kiện cho payout organizer (danh sách admin không phải gọi event-service).
ALTER TABLE "payouts" ADD COLUMN "event_title" TEXT;
UPDATE "payouts" p SET "event_title" = e."title" FROM "events_ref" e WHERE e."event_id" = p."event_id" AND p."event_title" IS NULL;

-- 6. Cursor ổn định cho danh sách payout resale.
CREATE INDEX "resale_payouts_created_id_idx" ON "resale_payouts"("created_at" DESC, "id" DESC);
