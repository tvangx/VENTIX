-- S-405: chuyển quyền vé resale. Sổ cái chuyển quyền chỉ INSERT; binding freeze có trạng thái cuối TRANSFERRED.
CREATE TABLE "ticket_transfers" (
    "id" UUID NOT NULL,
    "resale_order_id" UUID NOT NULL,
    "listing_id" UUID NOT NULL,
    "ticket_id" UUID NOT NULL,
    "from_user_id" UUID NOT NULL,
    "to_user_id" UUID NOT NULL,
    "organizer_id" UUID,
    "previous_secret_version" INTEGER NOT NULL,
    "secret_version" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ticket_transfers_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "ticket_transfers" ADD CONSTRAINT "ticket_transfers_ticket_id_fkey" FOREIGN KEY ("ticket_id") REFERENCES "tickets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE ticket_transfers ADD CONSTRAINT ck_ticket_transfer CHECK (
  from_user_id <> to_user_id AND previous_secret_version > 0 AND secret_version = previous_secret_version + 1
);
-- Khóa nghiệp vụ: mỗi đơn resale và mỗi listing chỉ chuyển quyền một lần; mỗi phiên bản secret chỉ sinh một lần.
CREATE UNIQUE INDEX uq_ticket_transfer_order ON ticket_transfers(resale_order_id);
CREATE UNIQUE INDEX uq_ticket_transfer_listing ON ticket_transfers(listing_id);
CREATE UNIQUE INDEX uq_ticket_transfer_version ON ticket_transfers(ticket_id, secret_version);

CREATE FUNCTION reject_ticket_transfer_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'ticket_transfers is append-only' USING ERRCODE='55000';
END;
$$;
CREATE TRIGGER ticket_transfers_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON ticket_transfers FOR EACH STATEMENT EXECUTE FUNCTION reject_ticket_transfer_mutation();
REVOKE UPDATE, DELETE, TRUNCATE ON ticket_transfers FROM ticket_user;

ALTER TABLE ticket_freezes DROP CONSTRAINT ck_ticket_freeze;
ALTER TABLE ticket_freezes ADD CONSTRAINT ck_ticket_freeze CHECK (status IN ('FROZEN','RELEASED','TRANSFERRED') AND original_price_vnd>=0 AND version>0);

COMMENT ON COLUMN ticket_transfers.resale_order_id IS 'ref:resale_db:resale_orders.id';
COMMENT ON COLUMN ticket_transfers.listing_id IS 'ref:resale_db:listings.id';
COMMENT ON COLUMN ticket_transfers.from_user_id IS 'ref:identity_db';
COMMENT ON COLUMN ticket_transfers.to_user_id IS 'ref:identity_db';
COMMENT ON COLUMN ticket_transfers.organizer_id IS 'ref:identity_db, tenant snapshot';
