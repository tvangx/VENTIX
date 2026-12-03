# ADR-0022: Ngoại lệ theo ghế trong sơ đồ và ghế khóa không bán

- **Trạng thái:** Đã chấp nhận (người giao việc chọn "bản đầy đủ" ngày 2026-12-02)
- **Ngày:** 2026-12-02
- **Liên quan:** issue #115, ADR-0019, S-107, S-202, S-206

## Bối cảnh

Hàng ghế chỉ khai `label`, `seats`, `ticket_class_id`; ghế luôn là 1..n. Địa điểm thật cần bỏ ghế, chừa lối đi, đánh số riêng, đổi hạng và khóa từng ghế. Ngoài ra publish chỉ so tập hạng vé, không so số ghế với `capacity`.

## Quyết định

- Thêm trường tùy chọn cho hàng: `numbering`, `gaps`, `removed`, `overrides`. Mọi chỉ số là **vị trí** trong hàng (1..`seats`), không phải số ghế. Vị trí bị bỏ vẫn chiếm một số; muốn nhảy số thì dùng `numbering.skip`.
- `removed` không tạo dòng `seats`. `blocked` (`RESERVED`, `WHEELCHAIR`, `OBSTRUCTED`, `OTHER`) vẫn tạo dòng, lưu `seats.blocked_reason`; nhãn riêng lưu `seats.seat_label`.
- Ghế khóa bị lọc **tại event-service**: `GET /v1/internal/events/{id}/seat-classes` và `GET /v1/events/{id}/seats` chỉ trả ghế bán được. Booking không đổi code: ghế không có trong `seat_pricing` thì không checkout được.
- `capacity` của hạng SEATED là số vé bán: publish yêu cầu số ghế **không khóa** mỗi hạng bằng `capacity`, sai trả `409 SEAT_MAP_CLASS_MISMATCH`.
- Mã lỗi mới `INVALID_SEAT_OVERRIDE`; nhãn ghế trùng trong hàng trả `DUPLICATE_SEAT_MAP_LABEL`.

## Phương án đã cân nhắc

- Không tạo dòng cho ghế khóa (không migration): loại vì người giao việc chọn bản đầy đủ, có lưu lý do khóa.
- Liệt kê từng ghế thay cho `seats`: loại vì layout rất nặng và phải sửa nhiều nơi.
- Trả cả ghế khóa ở API công khai kèm cờ: loại vì client cũ sẽ cho chọn ghế không bán; viewer đã có `layout` để vẽ ghế khóa.

## Hệ quả

- Migration additive `event_seat_overrides` (hai cột nullable, CHECK, unique index một phần). Rollback ở `prisma/rollback/event-seat-overrides.sql` làm ghế khóa thành ghế bán được.
- Mã ghế giữ chỗ là UUID `seats.id`; sơ đồ chỉ sửa được ở `DRAFT`/`REJECTED` và mỗi lần lưu tạo phiên bản mới, nên không có chuyện lệch mã sau mở bán.
- Chưa có API nhả ghế khóa để bán sau: sơ đồ đã publish là bất biến (trigger S-107), cần quyết định riêng gồm cả đồng bộ `seat_pricing` của Booking.
- Booking vẫn nhận giữ chỗ cho UUID không có trong `seat_pricing` (hành vi sẵn có); ghế khóa chỉ bị chặn ở checkout và không lộ UUID qua API công khai.
- Web: viewer không vẽ ghế khóa/bỏ; biểu tượng ghế xe lăn, thao tác sửa ghế trong wizard và vẽ `offset` còn lại cho Vũ.
- Request JSON của event-service giới hạn mặc định 100 KB: khoảng vài nghìn `overrides`. Cần nâng nếu sơ đồ thật vượt.
