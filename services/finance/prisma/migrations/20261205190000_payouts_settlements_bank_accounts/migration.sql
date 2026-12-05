-- T-406: Bank accounts (PII encrypted), platform settlements, payouts, and organizer clawbacks.
-- Additive migration only; preserves all T-402 ledger/audit append-only triggers and permissions.

-- 1. Extend events_ref with schedule and cancellation status from event.lifecycle
ALTER TABLE "events_ref"
  ADD COLUMN "start_at" TIMESTAMPTZ(6),
  ADD COLUMN "end_at" TIMESTAMPTZ(6),
  ADD COLUMN "status" TEXT NOT NULL DEFAULT 'APPROVED',
  ADD COLUMN "cancelled_at" TIMESTAMPTZ(6);

ALTER TABLE "events_ref"
  ADD CONSTRAINT "events_ref_status_ck" CHECK ("status" IN ('APPROVED', 'CANCELLED'));

CREATE INDEX "events_ref_organizer_id_event_id_idx" ON "events_ref"("organizer_id", "event_id");

-- 2. Extend ledger CHECK constraints with settlement, payout, and clawback kinds/accounts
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
    'CLAWBACK_SETTLED'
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
    'ORGANIZER_CLAWBACK'
  )),
  ADD CONSTRAINT "ledger_ref_type" CHECK ("ref_type" IN ('ORDER', 'SETTLEMENT', 'PAYOUT', 'CLAWBACK'));

CREATE INDEX "ledger_entries_account_idx" ON "ledger_entries"("account");

-- 3. Idempotency table for finance mutating POST commands
CREATE TABLE "finance_idempotency_keys" (
  "id" UUID NOT NULL,
  "scope" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "request_hash" TEXT NOT NULL,
  "response" JSONB NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "finance_idempotency_keys_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "finance_idempotency_keys_scope_key_key"
  ON "finance_idempotency_keys"("scope", "key");

-- 4. Organizer payout bank accounts (default per organizer + optional per-event override)
CREATE TABLE "organizer_payout_accounts" (
  "id" UUID NOT NULL,
  "organizer_id" UUID NOT NULL,
  "event_id" UUID,
  "bank_code" TEXT NOT NULL,
  "bank_name" TEXT NOT NULL,
  "branch_name" TEXT,
  "account_holder_name" TEXT NOT NULL,
  "account_number_enc" BYTEA NOT NULL,
  "account_number_last4" TEXT NOT NULL,
  "account_number_masked" TEXT NOT NULL,
  "key_id" TEXT NOT NULL,
  "tax_code" TEXT,
  "note" TEXT,
  "updated_by" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "version" INTEGER NOT NULL DEFAULT 0,

  CONSTRAINT "organizer_payout_accounts_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "organizer_payout_accounts_organizer_id_idx"
  ON "organizer_payout_accounts"("organizer_id");

CREATE UNIQUE INDEX "uq_org_payout_account_default"
  ON "organizer_payout_accounts"("organizer_id")
  WHERE "event_id" IS NULL;

CREATE UNIQUE INDEX "uq_org_payout_account_event"
  ON "organizer_payout_accounts"("organizer_id", "event_id")
  WHERE "event_id" IS NOT NULL;

-- 5. Platform settlement bank accounts (Admin destination for gateway settlements)
CREATE TABLE "platform_settlement_accounts" (
  "id" UUID NOT NULL,
  "is_active" BOOLEAN NOT NULL DEFAULT true,
  "bank_code" TEXT NOT NULL,
  "bank_name" TEXT NOT NULL,
  "branch_name" TEXT,
  "account_holder_name" TEXT NOT NULL,
  "account_number_enc" BYTEA NOT NULL,
  "account_number_last4" TEXT NOT NULL,
  "account_number_masked" TEXT NOT NULL,
  "key_id" TEXT NOT NULL,
  "gateway_provider" TEXT NOT NULL DEFAULT 'VNPAY',
  "gateway_merchant_label" TEXT,
  "note" TEXT,
  "updated_by" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "version" INTEGER NOT NULL DEFAULT 0,

  CONSTRAINT "platform_settlement_accounts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "platform_settlement_provider_ck" CHECK ("gateway_provider" IN ('VNPAY', 'MOMO', 'MOCK'))
);

CREATE UNIQUE INDEX "uq_platform_settlement_active"
  ON "platform_settlement_accounts"("is_active")
  WHERE "is_active" = true;

-- 6. Payment provider settlements into platform cash account
CREATE TABLE "provider_settlements" (
  "id" UUID NOT NULL,
  "provider" TEXT NOT NULL,
  "platform_account_id" UUID NOT NULL,
  "platform_account_snapshot" JSONB NOT NULL,
  "amount_vnd" BIGINT NOT NULL,
  "bank_reference" TEXT NOT NULL,
  "period_start" TIMESTAMPTZ(6),
  "period_end" TIMESTAMPTZ(6) NOT NULL,
  "note" TEXT,
  "recorded_by" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "provider_settlements_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "provider_settlements_platform_account_id_fkey"
    FOREIGN KEY ("platform_account_id") REFERENCES "platform_settlement_accounts"("id") ON DELETE RESTRICT,
  CONSTRAINT "provider_settlements_provider_ck" CHECK ("provider" IN ('VNPAY', 'MOMO', 'MOCK')),
  CONSTRAINT "provider_settlements_amount_ck" CHECK ("amount_vnd" > 0)
);

CREATE UNIQUE INDEX "provider_settlements_provider_bank_reference_key"
  ON "provider_settlements"("provider", "bank_reference");

CREATE INDEX "provider_settlements_created_at_id_idx"
  ON "provider_settlements"("created_at" DESC, "id" DESC);

-- 7. Organizer payouts
CREATE TABLE "payouts" (
  "id" UUID NOT NULL,
  "organizer_id" UUID NOT NULL,
  "event_id" UUID NOT NULL,
  "status" TEXT NOT NULL,
  "ledger_accrued" BOOLEAN NOT NULL DEFAULT false,
  "gross_vnd" BIGINT NOT NULL,
  "vat_vnd" BIGINT NOT NULL,
  "net_vnd" BIGINT NOT NULL,
  "ticket_net_vnd" BIGINT NOT NULL,
  "merch_net_vnd" BIGINT NOT NULL,
  "platform_fee_rate" DECIMAL(5,4) NOT NULL,
  "platform_fee_vnd" BIGINT NOT NULL,
  "organizer_share_vnd" BIGINT NOT NULL,
  "clawback_deducted_vnd" BIGINT NOT NULL DEFAULT 0,
  "payout_amount_vnd" BIGINT NOT NULL,
  "record_count" INTEGER NOT NULL,
  "period_start" TIMESTAMPTZ(6) NOT NULL,
  "period_end" TIMESTAMPTZ(6) NOT NULL,
  "bank_account_source" TEXT NOT NULL,
  "bank_account_id" UUID,
  "bank_snapshot" JSONB NOT NULL,
  "bank_account_number_enc" BYTEA NOT NULL,
  "bank_account_key_id" TEXT NOT NULL,
  "requested_by" UUID NOT NULL,
  "approved_by" UUID,
  "approved_at" TIMESTAMPTZ(6),
  "paid_by" UUID,
  "paid_at" TIMESTAMPTZ(6),
  "bank_reference" TEXT,
  "transfer_mode" TEXT,
  "hold_reason" TEXT,
  "rejection_reason" TEXT,
  "cancellation_reason" TEXT,
  "note" TEXT,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "version" INTEGER NOT NULL DEFAULT 0,

  CONSTRAINT "payouts_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "payouts_bank_account_id_fkey"
    FOREIGN KEY ("bank_account_id") REFERENCES "organizer_payout_accounts"("id") ON DELETE SET NULL,
  CONSTRAINT "payouts_status_ck"
    CHECK ("status" IN ('PENDING_APPROVAL', 'APPROVED', 'ON_HOLD', 'PAID', 'REJECTED', 'CANCELLED')),
  CONSTRAINT "payouts_bank_source_ck"
    CHECK ("bank_account_source" IN ('EVENT_OVERRIDE', 'ORGANIZER_DEFAULT')),
  CONSTRAINT "payouts_transfer_mode_ck"
    CHECK ("transfer_mode" IS NULL OR "transfer_mode" IN ('MANUAL_BANK', 'DEMO_SIMULATED')),
  CONSTRAINT "payouts_amounts_ck" CHECK (
    "gross_vnd" >= 0
    AND "vat_vnd" >= 0
    AND "net_vnd" > 0
    AND "gross_vnd" = "net_vnd" + "vat_vnd"
    AND "ticket_net_vnd" >= 0
    AND "merch_net_vnd" >= 0
    AND "ticket_net_vnd" + "merch_net_vnd" = "net_vnd"
    AND "platform_fee_rate" >= 0
    AND "platform_fee_rate" <= 1
    AND "platform_fee_vnd" >= 0
    AND "organizer_share_vnd" >= 0
    AND "platform_fee_vnd" + "organizer_share_vnd" = "net_vnd"
    AND "clawback_deducted_vnd" >= 0
    AND "payout_amount_vnd" >= 0
    AND "clawback_deducted_vnd" + "payout_amount_vnd" = "organizer_share_vnd"
    AND "record_count" > 0
  ),
  CONSTRAINT "payouts_accrual_ck"
    CHECK (("status" NOT IN ('APPROVED', 'PAID')) OR "ledger_accrued" = true),
  CONSTRAINT "payouts_paid_fields_ck"
    CHECK (("status" <> 'PAID') OR ("paid_at" IS NOT NULL AND "bank_reference" IS NOT NULL AND "transfer_mode" IS NOT NULL))
);

CREATE UNIQUE INDEX "uq_payouts_active_event"
  ON "payouts"("event_id")
  WHERE "status" IN ('PENDING_APPROVAL', 'APPROVED', 'ON_HOLD');

CREATE UNIQUE INDEX "uq_payouts_bank_ref"
  ON "payouts"("bank_reference")
  WHERE "bank_reference" IS NOT NULL;

CREATE INDEX "payouts_organizer_id_created_at_id_idx"
  ON "payouts"("organizer_id", "created_at" DESC, "id" DESC);

CREATE INDEX "payouts_status_created_at_id_idx"
  ON "payouts"("status", "created_at" DESC, "id" DESC);

CREATE INDEX "payouts_event_id_created_at_idx"
  ON "payouts"("event_id", "created_at" DESC);

-- 8. Link revenue_records to payouts and record exact per-item fee allocation
ALTER TABLE "revenue_records"
  ADD COLUMN "payout_id" UUID;

ALTER TABLE "revenue_records"
  ADD CONSTRAINT "revenue_records_payout_id_fkey"
    FOREIGN KEY ("payout_id") REFERENCES "payouts"("id") ON DELETE RESTRICT;

CREATE INDEX "ix_revenue_records_unsettled"
  ON "revenue_records"("event_id")
  WHERE "payout_id" IS NULL AND "reversed_at" IS NULL;

CREATE INDEX "ix_revenue_records_payout"
  ON "revenue_records"("payout_id")
  WHERE "payout_id" IS NOT NULL;

CREATE TABLE "payout_items" (
  "id" UUID NOT NULL,
  "payout_id" UUID NOT NULL,
  "revenue_record_id" UUID NOT NULL,
  "order_id" UUID NOT NULL,
  "category" TEXT NOT NULL,
  "gross_vnd" BIGINT NOT NULL,
  "net_vnd" BIGINT NOT NULL,
  "vat_vnd" BIGINT NOT NULL,
  "platform_fee_vnd" BIGINT NOT NULL,
  "organizer_share_vnd" BIGINT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "payout_items_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "payout_items_payout_id_fkey"
    FOREIGN KEY ("payout_id") REFERENCES "payouts"("id") ON DELETE RESTRICT,
  CONSTRAINT "payout_items_revenue_record_id_fkey"
    FOREIGN KEY ("revenue_record_id") REFERENCES "revenue_records"("id") ON DELETE RESTRICT,
  CONSTRAINT "payout_items_category_ck" CHECK ("category" IN ('TICKET', 'MERCH')),
  CONSTRAINT "payout_items_amounts_ck" CHECK (
    "gross_vnd" >= 0
    AND "net_vnd" >= 0
    AND "vat_vnd" >= 0
    AND "gross_vnd" = "net_vnd" + "vat_vnd"
    AND "platform_fee_vnd" >= 0
    AND "organizer_share_vnd" >= 0
    AND "platform_fee_vnd" + "organizer_share_vnd" = "net_vnd"
  )
);

CREATE UNIQUE INDEX "payout_items_payout_id_revenue_record_id_key"
  ON "payout_items"("payout_id", "revenue_record_id");

CREATE INDEX "payout_items_order_id_idx" ON "payout_items"("order_id");

-- 9. Organizer clawbacks (for late refunds arriving after a payout was already PAID)
CREATE TABLE "organizer_clawbacks" (
  "id" UUID NOT NULL,
  "organizer_id" UUID NOT NULL,
  "event_id" UUID NOT NULL,
  "order_id" UUID NOT NULL,
  "payout_id" UUID NOT NULL,
  "refund_id" UUID NOT NULL,
  "amount_vnd" BIGINT NOT NULL,
  "settled_vnd" BIGINT NOT NULL DEFAULT 0,
  "reserved_vnd" BIGINT NOT NULL DEFAULT 0,
  "platform_fee_reversed_vnd" BIGINT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'OPEN',
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "version" INTEGER NOT NULL DEFAULT 0,

  CONSTRAINT "organizer_clawbacks_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "organizer_clawbacks_payout_id_fkey"
    FOREIGN KEY ("payout_id") REFERENCES "payouts"("id") ON DELETE RESTRICT,
  CONSTRAINT "organizer_clawbacks_status_ck"
    CHECK ("status" IN ('OPEN', 'PARTIALLY_SETTLED', 'SETTLED')),
  CONSTRAINT "organizer_clawbacks_amounts_ck" CHECK (
    "amount_vnd" > 0
    AND "settled_vnd" >= 0
    AND "reserved_vnd" >= 0
    AND "settled_vnd" + "reserved_vnd" <= "amount_vnd"
    AND "platform_fee_reversed_vnd" >= 0
    AND (
      ("status" = 'OPEN' AND "settled_vnd" = 0)
      OR ("status" = 'PARTIALLY_SETTLED' AND "settled_vnd" > 0 AND "settled_vnd" < "amount_vnd")
      OR ("status" = 'SETTLED' AND "settled_vnd" = "amount_vnd" AND "reserved_vnd" = 0)
    )
  )
);

CREATE UNIQUE INDEX "organizer_clawbacks_order_id_key" ON "organizer_clawbacks"("order_id");

CREATE INDEX "organizer_clawbacks_organizer_id_status_created_at_id_idx"
  ON "organizer_clawbacks"("organizer_id", "status", "created_at", "id");

CREATE TABLE "clawback_settlements" (
  "id" UUID NOT NULL,
  "clawback_id" UUID NOT NULL,
  "source" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'APPLIED',
  "payout_id" UUID,
  "amount_vnd" BIGINT NOT NULL,
  "bank_reference" TEXT,
  "note" TEXT,
  "recorded_by" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "version" INTEGER NOT NULL DEFAULT 0,

  CONSTRAINT "clawback_settlements_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "clawback_settlements_clawback_id_fkey"
    FOREIGN KEY ("clawback_id") REFERENCES "organizer_clawbacks"("id") ON DELETE RESTRICT,
  CONSTRAINT "clawback_settlements_payout_id_fkey"
    FOREIGN KEY ("payout_id") REFERENCES "payouts"("id") ON DELETE RESTRICT,
  CONSTRAINT "clawback_settlements_source_ck" CHECK ("source" IN ('PAYOUT_OFFSET', 'MANUAL_TRANSFER')),
  CONSTRAINT "clawback_settlements_status_ck" CHECK ("status" IN ('RESERVED', 'APPLIED', 'RELEASED')),
  CONSTRAINT "clawback_settlements_amount_ck" CHECK ("amount_vnd" > 0),
  CONSTRAINT "clawback_settlements_ref_ck" CHECK (
    ("source" = 'PAYOUT_OFFSET' AND "payout_id" IS NOT NULL)
    OR ("source" = 'MANUAL_TRANSFER' AND "bank_reference" IS NOT NULL AND "status" = 'APPLIED')
  )
);

CREATE INDEX "clawback_settlements_payout_id_idx" ON "clawback_settlements"("payout_id");
CREATE INDEX "clawback_settlements_clawback_id_created_at_idx" ON "clawback_settlements"("clawback_id", "created_at");
CREATE UNIQUE INDEX "uq_clawback_manual_bank_ref"
  ON "clawback_settlements"("bank_reference")
  WHERE "source" = 'MANUAL_TRANSFER' AND "bank_reference" IS NOT NULL;
