-- Issue #152: daily-sales và orders của ban tổ chức lọc theo event_id, sắp theo created_at.
-- Chỉ thêm index (additive), không đổi dữ liệu.
CREATE INDEX "revenue_records_event_id_created_at_idx" ON "revenue_records"("event_id", "created_at" DESC);
