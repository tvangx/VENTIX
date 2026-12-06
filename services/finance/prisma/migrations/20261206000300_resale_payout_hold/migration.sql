-- S-501: tạm giữ/tiếp tục payout người bán (ví dụ nghi ngờ gian lận, tài khoản cần xác minh).
ALTER TABLE "resale_payouts"
  ADD COLUMN "hold_reason" TEXT,
  ADD COLUMN "held_by" UUID,
  ADD COLUMN "held_at" TIMESTAMPTZ,
  ADD COLUMN "held_from" TEXT;

ALTER TABLE "resale_payouts" DROP CONSTRAINT "resale_payouts_status_ck";
ALTER TABLE "resale_payouts" DROP CONSTRAINT "resale_payouts_approved_ck";
ALTER TABLE "resale_payouts"
  ADD CONSTRAINT "resale_payouts_status_ck" CHECK ("status" IN ('PENDING_APPROVAL', 'APPROVED', 'ON_HOLD', 'PAID')),
  ADD CONSTRAINT "resale_payouts_held_ck" CHECK (
    ("status" = 'ON_HOLD') = ("held_from" IS NOT NULL)
    AND ("held_from" IS NULL OR "held_from" IN ('PENDING_APPROVAL', 'APPROVED'))
    AND ("status" <> 'ON_HOLD' OR ("hold_reason" IS NOT NULL AND "held_by" IS NOT NULL AND "held_at" IS NOT NULL))
  ),
  -- Đã duyệt (kể cả đang tạm giữ sau khi duyệt) phải có snapshot tài khoản.
  ADD CONSTRAINT "resale_payouts_approved_ck" CHECK (
    "status" = 'PENDING_APPROVAL'
    OR ("status" = 'ON_HOLD' AND "held_from" = 'PENDING_APPROVAL')
    OR ("account_number_enc" IS NOT NULL AND "key_id" IS NOT NULL AND "bank_code" IS NOT NULL
        AND "account_holder_name" IS NOT NULL AND "approved_by" IS NOT NULL AND "approved_at" IS NOT NULL)
  );
