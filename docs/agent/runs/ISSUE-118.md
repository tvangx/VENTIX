# Run report — Issue #118 mẫu sơ đồ ghế theo địa điểm

- **Ngày:** 2026-12-02 · **Agent/IDE:** Claude Code · **Nhánh:** `feat/event-issue118-venue-templates` (chồng trên `feat/event-issue115-seat-overrides`) · **PR:** chưa mở
- **Trạng thái:** Hoàn thành phần event-service; giao diện web chưa làm

## 1. Kiểm tra điều kiện

- Issue [#118](https://github.com/tvangx/VENTIX/issues/118) cần Sơn + Tuấn chốt. Người giao việc chọn bảng mẫu riêng theo Organizer, `tier` là chuỗi tự do, có `from-template`, ngày 2026-12-02 sau câu hỏi nêu rõ chọn nghĩa là đã được duyệt.

## 2. Kế hoạch

- Tách khung layout dùng chung trong `seat-map.layout.ts`; thêm `seat-map.template.ts` (tier, ghép hạng).
- Migration bảng mới, repository/service/controller riêng, OpenAPI, test unit và tích hợp.

## 3. Quyết định và giả định

Xem [ADR-0023](../../adr/0023-venue-seat-map-templates.md). Giả định: sửa mẫu dùng `PATCH` theo quy ước các tài nguyên khác (issue ghi `PUT`).

## 4. Kiểm chứng (kết quả THẬT)

| Lệnh                                               | Kết quả                                            |
| -------------------------------------------------- | -------------------------------------------------- |
| `pnpm --filter @ticketing/event lint`, `typecheck` | pass                                               |
| `pnpm --filter @ticketing/event test`              | 120 test pass, 10 suite                            |
| `pnpm --filter @ticketing/event test:int`          | 82 test pass, 14 suite (sau khi sửa test rollback) |
| `pnpm --filter @ticketing/event test:conc`         | 4 test pass, 2 suite                               |
| `pnpm --filter @ticketing/web typecheck`, `test`   | typecheck, lint pass; 203 test pass, 19 file       |

Lần chạy `test:int` đầu fail 1 test (`S-107 rolls back an empty DB`): bảng mới tham chiếu `venues` nên phải chạy rollback của #118 trước; đã sửa test chạy đúng thứ tự.

**Chưa kiểm chứng:** chưa gọi API qua Kong; chưa có giao diện dùng API mới.

## 5. Tự review

- [x] Concurrency: sửa/xóa mẫu khóa dòng và so `version`; `from-template` khóa event như `POST seat-maps`.
- [x] Idempotency: mọi lệnh ghi dùng `Idempotency-Key`; fingerprint của `tier_mapping` không phụ thuộc thứ tự khóa.
- [x] Tenant: mọi truy vấn mẫu kèm `organizer_id`; FK ghép chặn mẫu trỏ địa điểm của tenant khác.
- [x] Outbox: không phát sự kiện mới. Env: không có biến mới.

## 6. Thay đổi hợp đồng / thư viện

- **CONTRACT CHANGE:** OpenAPI event (6 endpoint mới, 5 mã lỗi mới), schema `event_db` (bảng `venue_seat_map_templates`). Kafka không đổi.
- Thư viện mới: không.

## 7. Việc theo sau

- Vũ: trang địa điểm dựng/sửa mẫu, "Dùng mẫu của địa điểm", "Lưu thành mẫu", thông báo lỗi tiếng Việt cho mã mới.
- Tuấn: đánh giá nhu cầu địa điểm dùng chung.
