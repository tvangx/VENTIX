-- S-405: snapshot loại vé/ghế, đơn mua resale và escrow.
ALTER TABLE "listings" ADD COLUMN "item_type" TEXT, ADD COLUMN "ref_id" UUID, ADD COLUMN "seat_id" UUID;
ALTER TABLE "listing_operations" ADD COLUMN "item_type" TEXT, ADD COLUMN "ref_id" UUID, ADD COLUMN "seat_id" UUID;
ALTER TABLE listings ADD CONSTRAINT ck_listing_item CHECK (item_type IS NULL OR item_type IN ('TICKET_SEAT','TICKET_GA'));
COMMENT ON COLUMN listings.ref_id IS 'ref:ticket_db, seat_id (TICKET_SEAT) hoặc ticket_class_id (TICKET_GA) lúc niêm yết';
COMMENT ON COLUMN listings.seat_id IS 'ref:ticket_db, snapshot lúc niêm yết; nhãn hiển thị nằm ở event_db';

CREATE TABLE "resale_orders" (
    "id" UUID NOT NULL,
    "listing_id" UUID NOT NULL,
    "ticket_id" UUID NOT NULL,
    "seller_id" UUID NOT NULL,
    "buyer_id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "organizer_id" UUID,
    "amount_vnd" BIGINT NOT NULL,
    "status" TEXT NOT NULL,
    "request_key" UUID NOT NULL,
    "fingerprint" VARCHAR(64) NOT NULL,
    "payment_id" UUID,
    "failure_code" TEXT,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "resale_orders_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "escrow_holds" (
    "id" UUID NOT NULL,
    "resale_order_id" UUID NOT NULL,
    "listing_id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "seller_id" UUID NOT NULL,
    "buyer_id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "organizer_id" UUID,
    "amount_vnd" BIGINT NOT NULL,
    "status" TEXT NOT NULL,
    "held_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "escrow_holds_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "resale_orders" ADD CONSTRAINT "resale_orders_listing_id_fkey" FOREIGN KEY ("listing_id") REFERENCES "listings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "escrow_holds" ADD CONSTRAINT "escrow_holds_resale_order_id_fkey" FOREIGN KEY ("resale_order_id") REFERENCES "resale_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE resale_orders ADD CONSTRAINT ck_resale_order CHECK (
  status IN ('AWAITING_PAYMENT','PAID','COMPLETED','EXPIRED','REFUND_REQUIRED')
  AND amount_vnd >= 0 AND buyer_id <> seller_id AND version > 0
  AND (status IN ('AWAITING_PAYMENT','EXPIRED') OR payment_id IS NOT NULL)
);
ALTER TABLE escrow_holds ADD CONSTRAINT ck_escrow_hold CHECK (
  status IN ('HELD','RELEASED','REFUNDED') AND amount_vnd >= 0 AND version > 0
);
-- Idempotency theo người mua; một đơn còn hiệu lực mỗi listing; một thanh toán chỉ gắn một đơn/escrow.
CREATE UNIQUE INDEX uq_resale_order_request ON resale_orders(buyer_id, request_key);
CREATE UNIQUE INDEX uq_resale_order_live_listing ON resale_orders(listing_id) WHERE status IN ('AWAITING_PAYMENT','PAID','COMPLETED');
CREATE UNIQUE INDEX uq_resale_order_payment ON resale_orders(payment_id) WHERE payment_id IS NOT NULL;
CREATE INDEX ix_resale_order_expiry ON resale_orders(expires_at) WHERE status='AWAITING_PAYMENT';
CREATE INDEX ix_resale_order_buyer ON resale_orders(buyer_id, id);
CREATE UNIQUE INDEX uq_escrow_order ON escrow_holds(resale_order_id);
CREATE UNIQUE INDEX uq_escrow_payment ON escrow_holds(payment_id);

COMMENT ON COLUMN resale_orders.ticket_id IS 'ref:ticket_db';
COMMENT ON COLUMN resale_orders.seller_id IS 'ref:identity_db';
COMMENT ON COLUMN resale_orders.buyer_id IS 'ref:identity_db';
COMMENT ON COLUMN resale_orders.event_id IS 'ref:event_db';
COMMENT ON COLUMN resale_orders.payment_id IS 'ref:payment_db';
COMMENT ON COLUMN escrow_holds.payment_id IS 'ref:payment_db';
