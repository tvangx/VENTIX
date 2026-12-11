-- ADR-0033: snapshot đơn resale -> sự kiện (từ ResaleOrderAwaitingPayment) để payout resale hiển thị event_id/event_title.
-- Không có dữ liệu cũ để backfill: payout tạo trước migration trả event_id/event_title = null.
CREATE TABLE "resale_order_events" (
  "resale_order_id" UUID NOT NULL,
  "listing_id" UUID NOT NULL,
  "event_id" UUID NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "resale_order_events_pkey" PRIMARY KEY ("resale_order_id")
);
CREATE INDEX "ix_resale_order_events_event" ON "resale_order_events"("event_id");
COMMENT ON COLUMN resale_order_events.resale_order_id IS 'ref:resale_db';
COMMENT ON COLUMN resale_order_events.event_id IS 'ref:event_db';
