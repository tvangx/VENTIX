# Run report — Issue #116 bản nháp sơ đồ từ ảnh (khung API)

- **Ngày:** 2026-12-02 · **Agent/IDE:** Claude Code · **Nhánh:** `feat/event-issue116-seat-map-drafts` (chồng trên `feat/event-issue118-venue-templates`) · **PR:** chưa mở
- **Trạng thái:** Hoàn thành phần khung theo đúng phạm vi đã chọn; **chưa có nhận dạng ảnh thật**

## 1. Kiểm tra điều kiện

- Issue [#116](https://github.com/tvangx/VENTIX/issues/116) cần Tuấn quyết nhà cung cấp, ngân sách, chính sách ảnh, và Sơn chốt endpoint. Người giao việc chọn "chỉ làm khung API, bộ nhận dạng giả, không gọi dịch vụ ngoài" ngày 2026-12-02.
- Phụ thuộc: dùng schema mẫu sơ đồ của #118 (`tier`).

## 2. Kế hoạch

- Env + bảng `seat_map_drafts`; `SeatMapRecognizer` và bản giả; service/controller/repository; test; OpenAPI.

## 3. Quyết định và giả định

Xem [ADR-0024](../../adr/0024-seat-map-draft-skeleton.md). Giả định: request không có body vì chưa có ảnh; hạn mức mặc định 10 bản nháp/giờ/Organizer và thời gian chờ 120 giây (đổi được bằng env); `202` trả bản ghi `PENDING`.

## 4. Kiểm chứng (kết quả THẬT)

| Lệnh                                               | Kết quả                                      |
| -------------------------------------------------- | -------------------------------------------- |
| `pnpm --filter @ticketing/event lint`, `typecheck` | pass                                         |
| `pnpm --filter @ticketing/event test`              | 132 test pass, 11 suite                      |
| `pnpm --filter @ticketing/event test:int`          | 88 test pass, 15 suite                       |
| `pnpm --filter @ticketing/event test:conc`         | 4 test pass, 2 suite                         |
| `pnpm --filter @ticketing/web typecheck`, `test`   | typecheck, lint pass; 203 test pass, 19 file |

**Chưa kiểm chứng:** không có nhận dạng thật nên không đo tiêu chí "đúng số Khu ±1 ở 8/10 ảnh" của issue; chưa thử với giao diện; không kiểm tải việc tạo bản nháp song song ngoài test hạn mức tuần tự.

## 5. Tự review

- [x] Concurrency: khóa advisory theo Organizer trong transaction tạo; cập nhật trạng thái có điều kiện `status='PENDING'` nên kết quả đến muộn không ghi đè.
- [x] Idempotency: bộ nhận dạng chỉ chạy ở lần ghi đầu của một `Idempotency-Key`.
- [x] Bảo mật: mọi truy vấn kèm `organizer_id` và `event_id`; `stub` bị cấm ở production; kết quả nhận dạng được validate như dữ liệu không tin cậy; log không chứa layout.
- [x] Cấu hình: 3 biến mới đã vào `.env.example` và schema env (có test).
- [ ] Tiến trình xử lý nằm trong web process: chưa có worker/hàng đợi (xem ADR).

## 6. Thay đổi hợp đồng / thư viện

- **CONTRACT CHANGE:** OpenAPI event (2 endpoint, mã lỗi `SEAT_MAP_DRAFT_UNAVAILABLE`, `SEAT_MAP_DRAFT_RATE_LIMITED`), schema `event_db` (bảng `seat_map_drafts`). Kafka không đổi. Hợp đồng còn **tạm**, sẽ đổi khi chọn nhà cung cấp.
- Thư viện mới: không.

## 7. Việc theo sau

- Tuấn: có làm không, nhà cung cấp, ngân sách, secret, chính sách ảnh gửi ra ngoài và thời gian lưu.
- Sau khi chọn: luồng upload ảnh (S-605), tham chiếu ảnh trong request, bộ nhận dạng thật, dọn bản nháp cũ, đo tiêu chí chấp nhận.
- Vũ: "Tạo từ ảnh", màn chờ, tô phần độ tin cậy thấp, cảnh báo phải soát.
