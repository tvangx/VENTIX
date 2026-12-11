-- Gateway reconciliation (ADR-0030). Additive only; no existing data is rewritten.

-- AlterTable
ALTER TABLE "payments" ADD COLUMN "last_reconciled_at" TIMESTAMPTZ(6);

-- Candidates: PENDING payments ordered by last check (NULLS FIRST), oldest first.
CREATE INDEX "payments_pending_reconcile_idx" ON "payments" ("last_reconciled_at" NULLS FIRST, "created_at") WHERE "status" = 'PENDING';

-- AlterTable
ALTER TABLE "reconciliation_runs"
  ADD COLUMN "trigger" VARCHAR NOT NULL DEFAULT 'SCHEDULED',
  ADD COLUMN "status" VARCHAR NOT NULL DEFAULT 'COMPLETED',
  ADD COLUMN "scanned" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "applied" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "errored" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "requested_by" UUID,
  ADD COLUMN "finished_at" TIMESTAMPTZ(6),
  ADD CONSTRAINT "reconciliation_runs_trigger_check" CHECK ("trigger" IN ('SCHEDULED','MANUAL')),
  ADD CONSTRAINT "reconciliation_runs_status_check" CHECK ("status" IN ('RUNNING','COMPLETED','ABORTED'));

-- UUIDv7 ids: newest-first cursor pagination.
CREATE INDEX "reconciliation_runs_id_desc_idx" ON "reconciliation_runs" ("id" DESC);

-- CreateTable
CREATE TABLE "payment_reconciliation_discrepancies" (
    "id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "kind" VARCHAR NOT NULL,
    "resolution" VARCHAR NOT NULL,
    "local_status" VARCHAR NOT NULL,
    "gateway_status" VARCHAR NOT NULL,
    "local_amount_vnd" BIGINT NOT NULL,
    "gateway_amount_vnd" BIGINT,
    "detail" JSONB NOT NULL DEFAULT '{}',
    "seen_count" INTEGER NOT NULL DEFAULT 1,
    "last_seen_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_reconciliation_discrepancies_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "payment_reconciliation_discrepancies_run_fkey" FOREIGN KEY ("run_id") REFERENCES "reconciliation_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "payment_reconciliation_discrepancies_payment_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "payment_reconciliation_discrepancies_kind_check" CHECK ("kind" IN ('STATUS_MISMATCH','AMOUNT_MISMATCH','NOT_FOUND_AT_GATEWAY','GATEWAY_ATTENTION')),
    CONSTRAINT "payment_reconciliation_discrepancies_resolution_check" CHECK ("resolution" IN ('APPLIED','OPEN'))
);

-- One row per (payment, kind): repeated detection bumps seen_count instead of duplicating.
CREATE UNIQUE INDEX "payment_reconciliation_discrepancies_payment_kind_key" ON "payment_reconciliation_discrepancies" ("payment_id", "kind");
CREATE INDEX "payment_reconciliation_discrepancies_run_idx" ON "payment_reconciliation_discrepancies" ("run_id", "id");

-- CreateTable: Idempotency-Key replay for the manual trigger.
CREATE TABLE "reconciliation_requests" (
    "id" UUID NOT NULL,
    "key" VARCHAR(200) NOT NULL,
    "request_hash" VARCHAR(64) NOT NULL,
    "response" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reconciliation_requests_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "reconciliation_requests_key_key" ON "reconciliation_requests" ("key");
