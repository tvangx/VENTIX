# ADR-0024: Khung API bản nháp sơ đồ từ ảnh

- **Trạng thái:** Đã chấp nhận cho phần khung (người giao việc chọn "chỉ làm khung API, bộ nhận dạng giả" ngày 2026-12-02). Nhà cung cấp, ngân sách, chính sách dữ liệu ảnh **chưa quyết**.
- **Ngày:** 2026-12-02
- **Liên quan:** issue #116, ADR-0023, S-605

## Bối cảnh

Issue #116 muốn dựng bản nháp sơ đồ từ ảnh địa điểm, bất đồng bộ, Organizer bắt buộc soát trước khi lưu. Phương án nhận dạng (LLM thị giác ngoài, OpenCV nội bộ, kết hợp), ngân sách và việc gửi ảnh ra ngoài do Tuấn quyết, chưa có.

## Quyết định

- Làm riêng khung hợp đồng: `POST .../seat-map-drafts` → `202`, `GET .../{id}`, trạng thái `PENDING | READY | FAILED`, `confidence`, `error_code`. Bảng `seat_map_drafts` trong `event_db`.
- Điểm nối `SeatMapRecognizer`. Chỉ có `StubSeatMapRecognizer` trả bản nháp cố định, không gọi dịch vụ ngoài.
- `SEAT_MAP_DRAFT_RECOGNIZER=disabled` là mặc định: production không bao giờ trả dữ liệu giả, và env schema cấm `stub` khi `NODE_ENV=production`.
- Layout nháp dùng schema mẫu sơ đồ của ADR-0023 (`tier`, chưa gắn hạng vé). Kết quả của bộ nhận dạng không đáng tin nên phải qua `parseTemplateLayout`; sai thì `FAILED`.
- Bản nháp không bao giờ ghi vào `seat_maps`; lưu luôn là hành động riêng của Organizer qua `POST seat-maps`.
- Giới hạn tần suất mỗi Organizer theo số bản nháp trong 1 giờ (khóa advisory theo Organizer để yêu cầu song song không vượt hạn mức); `429`.
- Xử lý chạy trong tiến trình sau khi commit, chỉ ở lần ghi đầu (gửi lại cùng `Idempotency-Key` không gọi lại). Tiến trình chết giữa chừng thì `PENDING` quá `SEAT_MAP_DRAFT_TIMEOUT_SECONDS` chuyển `FAILED` khi được đọc.

## Phương án đã cân nhắc

- Không làm gì cho tới khi chọn nhà cung cấp: loại vì người giao việc muốn chốt hợp đồng và dựng giao diện trước.
- Hàng đợi Kafka/worker riêng: chưa cần cho bộ giả; quyết định cùng nhà cung cấp.
- Nhận ảnh ngay trong request: chưa làm vì phụ thuộc chính sách dữ liệu ảnh và luồng S-605.

## Hệ quả

- **Hợp đồng sẽ đổi** khi chọn nhà cung cấp: ít nhất request cần tham chiếu ảnh nguồn; `confidence` và `error_code` có thể thêm giá trị.
- Migration additive `event_seat_map_drafts`; rollback `prisma/rollback/event-seat-map-drafts.sql` xóa mọi bản nháp và phải chạy trước `event-init.sql`.
- Bản nháp chưa có dọn dẹp định kỳ; xóa theo sự kiện (`ON DELETE CASCADE`). Cần chính sách lưu trữ khi có ảnh thật.
- Cần Tuấn quyết: có làm trong 6 tuần không, nhà cung cấp và ngân sách, khóa API vào secret, chính sách ảnh gửi ra ngoài và thời gian lưu.
- Giao diện ("Tạo từ ảnh", màn chờ, tô phần độ tin cậy thấp, cảnh báo phải soát) còn lại cho Vũ.
