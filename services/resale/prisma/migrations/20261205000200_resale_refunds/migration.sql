-- S-405: yêu cầu hoàn tiền resale (ADR-0023). Khóa nghiệp vụ: một yêu cầu cho mỗi payment_id.
CREATE TABLE "resale_refunds" (
    "id" UUID NOT NULL,
    "resale_order_id" UUID NOT NULL,
    "listing_id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "amount_vnd" BIGINT NOT NULL,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "refund_id" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "resale_refunds_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "resale_refunds" ADD CONSTRAINT "resale_refunds_resale_order_id_fkey" FOREIGN KEY ("resale_order_id") REFERENCES "resale_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE resale_refunds ADD CONSTRAINT ck_resale_refund CHECK (
  reason IN ('LATE_PAYMENT','LISTING_UNAVAILABLE','EVENT_CANCELLED','TRANSFER_FAILED','ADMIN_DISPUTE')
  AND status IN ('REQUESTED','COMPLETED') AND amount_vnd >= 0 AND version > 0
  AND (status = 'REQUESTED' OR refund_id IS NOT NULL)
);
CREATE UNIQUE INDEX uq_resale_refund_payment ON resale_refunds(payment_id);
CREATE INDEX ix_resale_refund_order ON resale_refunds(resale_order_id);
COMMENT ON COLUMN resale_refunds.payment_id IS 'ref:payment_db';
COMMENT ON COLUMN resale_refunds.refund_id IS 'ref:payment_db, từ ResaleRefundCompleted';

ALTER TABLE resale_orders DROP CONSTRAINT ck_resale_order;
ALTER TABLE resale_orders ADD CONSTRAINT ck_resale_order CHECK (
  status IN ('AWAITING_PAYMENT','PAID','COMPLETED','EXPIRED','REFUND_REQUIRED','REFUNDED')
  AND amount_vnd >= 0 AND buyer_id <> seller_id AND version > 0
  AND (status IN ('AWAITING_PAYMENT','EXPIRED') OR payment_id IS NOT NULL)
);
