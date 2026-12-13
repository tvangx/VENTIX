-- ADR-0037: adapter AMOY, đồng bộ chuyển/thu hồi và sổ giao dịch đã ký.
ALTER TABLE "nft_mints"
  ADD COLUMN "chain_id" INTEGER,
  ADD COLUMN "contract_address" TEXT,
  ADD COLUMN "holder_address" TEXT;

ALTER TABLE nft_mints
  DROP CONSTRAINT ck_nft_provider,
  DROP CONSTRAINT ck_nft_result;
ALTER TABLE nft_mints
  ADD CONSTRAINT ck_nft_provider CHECK (provider IN ('MOCK','AMOY') AND (provider<>'MOCK' OR tx_hash IS NULL)),
  ADD CONSTRAINT ck_nft_result CHECK (
    (status='MINTED' AND token_id IS NOT NULL AND metadata_uri IS NOT NULL AND (
      (provider='MOCK' AND mock_reference IS NOT NULL)
      OR (provider='AMOY' AND mock_reference IS NULL AND chain_id IS NOT NULL AND contract_address IS NOT NULL)
    ))
    OR (status<>'MINTED' AND token_id IS NULL AND metadata_uri IS NULL AND mock_reference IS NULL)
  );

-- CreateTable
CREATE TABLE "nft_sync" (
    "ticket_id" UUID NOT NULL,
    "trace_id" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "synced_revision" INTEGER NOT NULL DEFAULT 0,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lease_until" TIMESTAMPTZ,
    "last_error" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "nft_sync_pkey" PRIMARY KEY ("ticket_id")
);

-- CreateTable
CREATE TABLE "nft_chain_txs" (
    "id" UUID NOT NULL,
    "ticket_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "chain_id" INTEGER NOT NULL,
    "wallet_address" TEXT NOT NULL,
    "nonce" INTEGER NOT NULL,
    "tx_hash" TEXT NOT NULL,
    "raw_tx" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SUBMITTED',
    "block_number" INTEGER,
    "submitted_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "nft_chain_txs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "uq_nft_tx_hash" ON "nft_chain_txs"("tx_hash");
CREATE INDEX "ix_nft_tx_ticket" ON "nft_chain_txs"("ticket_id");

ALTER TABLE "nft_sync" ADD CONSTRAINT "nft_sync_ticket_id_fkey" FOREIGN KEY ("ticket_id") REFERENCES "tickets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "nft_chain_txs" ADD CONSTRAINT "nft_chain_txs_ticket_id_fkey" FOREIGN KEY ("ticket_id") REFERENCES "tickets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE nft_sync
  ADD CONSTRAINT ck_nft_sync_counters CHECK (attempts >= 0 AND version > 0 AND synced_revision <= revision);
CREATE INDEX ix_nft_sync_dirty ON nft_sync(next_attempt_at,ticket_id) WHERE revision > synced_revision;

ALTER TABLE nft_chain_txs
  ADD CONSTRAINT ck_nft_tx_kind CHECK (kind IN ('MINT','TRANSFER','REVOKE')),
  ADD CONSTRAINT ck_nft_tx_status CHECK (status IN ('SUBMITTED','CONFIRMED','REVERTED','REPLACED'));
-- Một ví chỉ có một giao dịch đang bay: các replica không đụng nonce.
CREATE UNIQUE INDEX uq_nft_tx_inflight ON nft_chain_txs(chain_id,wallet_address) WHERE status='SUBMITTED';
