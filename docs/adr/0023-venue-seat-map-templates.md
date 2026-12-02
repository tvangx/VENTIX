# ADR-0023: Mẫu sơ đồ ghế theo địa điểm

- **Trạng thái:** Đã chấp nhận (người giao việc chọn "bảng mẫu riêng theo Organizer, thêm from-template" ngày 2026-12-02)
- **Ngày:** 2026-12-02
- **Liên quan:** issue #118, ADR-0019, ADR-0022, S-202

## Bối cảnh

Sơ đồ ghế gắn với từng sự kiện; địa điểm không có cấu hình sẵn nên mỗi sự kiện phải dựng lại. Web chỉ chép được sơ đồ của một sự kiện cũ.

## Quyết định

- Bảng mới `venue_seat_map_templates` trong `event_db`, nhiều mẫu mỗi địa điểm, tên duy nhất trong địa điểm, khóa lạc quan bằng `version`. FK ghép `(venue_id, organizer_id)` tới `venues`, `ON DELETE CASCADE`.
- Địa điểm vẫn riêng của từng Organizer; không có danh mục sân dùng chung, nên quyền và tenant không đổi.
- Layout mẫu dùng cùng khung và cùng luật với sơ đồ sự kiện (một hàm dựng schema), thay `ticket_class_id` bằng `tier` là chuỗi tự do 1..64.
- `POST .../seat-maps/from-template` ghép `tier` sang hạng vé **ở server**, rồi đi qua đúng đường ghi của `POST seat-maps`.
- Không có API riêng "lưu thành mẫu": client gửi layout đã đổi sang `tier`.

## Phương án đã cân nhắc

- Cột `venues.default_layout`: loại vì chỉ được một cấu hình mỗi địa điểm.
- Địa điểm dùng chung do Admin quản lý: loại ở đợt này vì đổi mô hình quyền và tenant.
- Để web tự ghép rồi gọi `POST seat-maps`: không chọn; người giao việc muốn server ghép.

## Hệ quả

- Migration additive `event_venue_seat_map_templates`. Rollback `prisma/rollback/event-venue-seat-map-templates.sql` xóa mọi mẫu và phải chạy trước `event-init.sql`.
- Sửa mẫu không cập nhật sơ đồ của sự kiện đã tạo.
- Sửa mẫu không bị chặn bởi trạng thái sự kiện của địa điểm (khác sửa địa điểm).
- Mã lỗi mới: `TIER_KIND_CONFLICT`, `INVALID_TIER_MAPPING`, `TIER_MAPPING_INCOMPLETE`, `UNKNOWN_TIER`, `TEMPLATE_VENUE_MISMATCH`.
- Tên tier `__proto__` và `constructor` bị từ chối vì không ghép được qua body JSON.
- Danh sách mẫu trả cả layout; body request vẫn giới hạn 100 KB.
- Giao diện (trang địa điểm, "Dùng mẫu", "Lưu thành mẫu", thông báo cho mã lỗi mới) còn lại cho Vũ.
