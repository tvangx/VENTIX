-- AlterTable
ALTER TABLE "seats" ADD COLUMN     "blocked_reason" VARCHAR(16),
ADD COLUMN     "seat_label" VARCHAR(16);

-- #115: thêm sau Prisma vì không mô hình hóa được CHECK và partial unique index.
-- Cột nullable, không viết lại bảng; bảng seats cũ giữ nguyên (không nhãn riêng, không khóa).
ALTER TABLE seats ADD CONSTRAINT ck_seat_override CHECK (
  (blocked_reason IS NULL OR blocked_reason IN ('RESERVED','WHEELCHAIR','OBSTRUCTED','OTHER'))
  AND (seat_label IS NULL OR length(btrim(seat_label)) > 0)
);
CREATE UNIQUE INDEX ux_seats_custom_label ON seats (block_id, row_label, seat_label)
  WHERE seat_label IS NOT NULL;
