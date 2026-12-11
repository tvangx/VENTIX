-- Mock payment gateway (ADR-0035). Dev/demo only: the tables hold the *gateway's* own books, not the merchant's.
-- Additive; nothing existing is rewritten. Safe to leave empty in production (mode=vnpay never touches them).

CREATE SEQUENCE "mock_gateway_txn_no_seq" START 14000000;

CREATE TABLE "mock_gateway_transactions" (
    "txn_ref" VARCHAR(100) NOT NULL,
    "payment_id" UUID NOT NULL,
    "amount_vnd" BIGINT NOT NULL,
    "paid_amount_vnd" BIGINT,
    "order_info" VARCHAR(255) NOT NULL,
    "create_date" VARCHAR(14) NOT NULL,
    "expire_at" TIMESTAMPTZ(6) NOT NULL,
    "return_url" VARCHAR(255) NOT NULL,
    "status" VARCHAR NOT NULL DEFAULT 'CREATED',
    "scenario" VARCHAR,
    "response_code" VARCHAR(2),
    "transaction_status" VARCHAR(2),
    "transaction_no" BIGINT,
    "bank_code" VARCHAR(20),
    "pay_date" TIMESTAMPTZ(6),
    "ipn_mode" VARCHAR NOT NULL DEFAULT 'NONE',
    "ipn_due_at" TIMESTAMPTZ(6),
    "ipn_attempts" INTEGER NOT NULL DEFAULT 0,
    "ipn_last_rsp" VARCHAR,
    "ipn_last_at" TIMESTAMPTZ(6),
    "ipn_delivered_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mock_gateway_transactions_pkey" PRIMARY KEY ("txn_ref"),
    CONSTRAINT "mock_gateway_transactions_status_check" CHECK ("status" IN ('CREATED','PAID','FAILED','REVERSED')),
    CONSTRAINT "mock_gateway_transactions_ipn_mode_check" CHECK ("ipn_mode" IN ('NONE','IMMEDIATE','DELAYED','DUPLICATE'))
);
CREATE UNIQUE INDEX "mock_gateway_transactions_payment_key" ON "mock_gateway_transactions" ("payment_id");
-- IPN delivery worker: undelivered IPNs that are due.
CREATE INDEX "mock_gateway_transactions_ipn_due_idx" ON "mock_gateway_transactions" ("ipn_due_at") WHERE "ipn_delivered_at" IS NULL AND "ipn_mode" <> 'NONE';

CREATE TABLE "mock_gateway_ipn_log" (
    "id" UUID NOT NULL,
    "txn_ref" VARCHAR(100) NOT NULL,
    "attempt" INTEGER NOT NULL,
    "rsp_code" VARCHAR NOT NULL,
    "message" VARCHAR NOT NULL,
    "at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mock_gateway_ipn_log_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "mock_gateway_ipn_log_txn_fkey" FOREIGN KEY ("txn_ref") REFERENCES "mock_gateway_transactions"("txn_ref") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "mock_gateway_ipn_log_txn_idx" ON "mock_gateway_ipn_log" ("txn_ref", "at");

CREATE TABLE "mock_gateway_refunds" (
    "request_id" VARCHAR(32) NOT NULL,
    "txn_ref" VARCHAR(100) NOT NULL,
    "amount_vnd" BIGINT NOT NULL,
    "refund_txn_no" BIGINT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mock_gateway_refunds_pkey" PRIMARY KEY ("request_id"),
    CONSTRAINT "mock_gateway_refunds_txn_fkey" FOREIGN KEY ("txn_ref") REFERENCES "mock_gateway_transactions"("txn_ref") ON DELETE RESTRICT ON UPDATE CASCADE
);
-- Only refunds the gateway performed are stored. At most one per transaction (full refund, type 02).
CREATE UNIQUE INDEX "mock_gateway_refunds_txn_key" ON "mock_gateway_refunds" ("txn_ref");

CREATE TABLE "mock_gateway_settings" (
    "key" VARCHAR NOT NULL,
    "value" VARCHAR NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mock_gateway_settings_pkey" PRIMARY KEY ("key")
);
