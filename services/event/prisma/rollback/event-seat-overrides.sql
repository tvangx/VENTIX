-- Chỉ dùng trên bản sao kiểm thử đã xác nhận. Nhãn riêng và trạng thái khóa ghế sẽ bị xóa,
-- ghế đang khóa sẽ trở thành ghế bán được.
BEGIN;

DROP INDEX "ux_seats_custom_label";
ALTER TABLE "seats" DROP CONSTRAINT "ck_seat_override";
ALTER TABLE "seats" DROP COLUMN "seat_label", DROP COLUMN "blocked_reason";

COMMIT;
