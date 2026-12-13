-- ADR-0037: adapter AMOY (mint on-chain). Chỉ thêm cột và nới CHECK; không sửa migration cũ.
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
