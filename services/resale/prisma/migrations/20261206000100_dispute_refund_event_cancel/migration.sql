-- S-501: sự kiện hủy có thể đến trước khi biết end_at; khiếu nại có thể kết thúc bằng hoàn tiền.
ALTER TABLE resale_events ALTER COLUMN end_at DROP NOT NULL;
ALTER TABLE resale_disputes DROP CONSTRAINT ck_resale_dispute;
ALTER TABLE resale_disputes ADD CONSTRAINT ck_resale_dispute CHECK (
  status IN ('OPEN','RESOLVED') AND version > 0 AND char_length(reason) BETWEEN 1 AND 1000
  AND (status = 'OPEN' AND decision IS NULL AND resolved_by IS NULL
       OR status = 'RESOLVED' AND decision IN ('RELEASE','REFUND') AND resolved_by IS NOT NULL AND resolution IS NOT NULL)
);
