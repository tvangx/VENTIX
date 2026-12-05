-- S-501: giải ngân escrow (ADR-0017) và khiếu nại cơ bản.
CREATE TABLE "resale_events" (
    "id" UUID NOT NULL,
    "end_at" TIMESTAMPTZ NOT NULL,
    "cancelled" BOOLEAN NOT NULL DEFAULT false,
    "event_version" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "resale_events_pkey" PRIMARY KEY ("id")
);
COMMENT ON TABLE resale_events IS 'Snapshot từ event.lifecycle: mốc kết thúc sự kiện dùng cho giải ngân (ref:event_db)';

ALTER TABLE "escrow_holds"
  ADD COLUMN "buyer_checked_in_at" TIMESTAMPTZ,
  ADD COLUMN "disputed" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "released_at" TIMESTAMPTZ,
  ADD COLUMN "release_reason" TEXT;
ALTER TABLE escrow_holds ADD CONSTRAINT ck_escrow_release CHECK (
  (status = 'RELEASED') = (released_at IS NOT NULL)
  AND (release_reason IS NULL OR release_reason IN ('BUYER_CHECKED_IN','EVENT_ENDED','ADMIN'))
  AND (status <> 'RELEASED' OR release_reason IS NOT NULL)
  AND NOT (status = 'RELEASED' AND disputed)
);
CREATE INDEX ix_escrow_held ON escrow_holds(created_at) WHERE status='HELD';

CREATE TABLE "resale_disputes" (
    "id" UUID NOT NULL,
    "resale_order_id" UUID NOT NULL,
    "opened_by" UUID NOT NULL,
    "request_key" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "decision" TEXT,
    "resolution" TEXT,
    "resolved_by" UUID,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "resale_disputes_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "resale_disputes" ADD CONSTRAINT "resale_disputes_resale_order_id_fkey" FOREIGN KEY ("resale_order_id") REFERENCES "resale_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE resale_disputes ADD CONSTRAINT ck_resale_dispute CHECK (
  status IN ('OPEN','RESOLVED') AND version > 0 AND char_length(reason) BETWEEN 1 AND 1000
  AND (status = 'OPEN' AND decision IS NULL AND resolved_by IS NULL
       OR status = 'RESOLVED' AND decision IN ('RELEASE') AND resolved_by IS NOT NULL AND resolution IS NOT NULL)
);
-- Một khiếu nại mở mỗi đơn; idempotency theo người mở.
CREATE UNIQUE INDEX uq_resale_dispute_open ON resale_disputes(resale_order_id) WHERE status='OPEN';
CREATE UNIQUE INDEX uq_resale_dispute_request ON resale_disputes(opened_by, request_key);
CREATE INDEX ix_resale_dispute_status ON resale_disputes(status, id);
COMMENT ON COLUMN resale_disputes.opened_by IS 'ref:identity_db';
COMMENT ON COLUMN resale_disputes.resolved_by IS 'ref:identity_db, ADMIN';
