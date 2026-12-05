-- S-405: ghi nhận chuyển quyền thất bại (chỉ INSERT). Đơn đã báo thất bại không bao giờ được chuyển quyền sau đó.
CREATE TABLE "ticket_transfer_failures" (
    "id" UUID NOT NULL,
    "resale_order_id" UUID NOT NULL,
    "listing_id" UUID NOT NULL,
    "ticket_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ticket_transfer_failures_pkey" PRIMARY KEY ("id")
);
ALTER TABLE ticket_transfer_failures ADD CONSTRAINT ck_ticket_transfer_failure CHECK (
  reason IN ('TICKET_NOT_FOUND','BINDING_MISMATCH','FREEZE_NOT_ACTIVE','NOT_OWNER','TICKET_NOT_TRANSFERABLE')
);
CREATE UNIQUE INDEX uq_ticket_transfer_failure_order ON ticket_transfer_failures(resale_order_id);
CREATE FUNCTION reject_ticket_transfer_failure_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'ticket_transfer_failures is append-only' USING ERRCODE='55000';
END;
$$;
CREATE TRIGGER ticket_transfer_failures_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON ticket_transfer_failures FOR EACH STATEMENT EXECUTE FUNCTION reject_ticket_transfer_failure_mutation();
REVOKE UPDATE, DELETE, TRUNCATE ON ticket_transfer_failures FROM ticket_user;
COMMENT ON COLUMN ticket_transfer_failures.resale_order_id IS 'ref:resale_db:resale_orders.id';
COMMENT ON COLUMN ticket_transfer_failures.ticket_id IS 'không FK: vé có thể không tồn tại (TICKET_NOT_FOUND)';
