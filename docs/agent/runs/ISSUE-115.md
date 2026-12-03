# Run report — Issue #115 sửa từng ghế trong sơ đồ

- **Ngày:** 2026-12-02 · **Agent/IDE:** Claude Code · **Nhánh:** `feat/event-issue115-seat-overrides` (chồng trên `fix/event-publish-seat-count`) · **PR:** chưa mở
- **Trạng thái:** Hoàn thành phần event-service và tương thích web; thao tác sửa ghế trên wizard chưa làm

## 1. Kiểm tra điều kiện

- Issue [#115](https://github.com/tvangx/VENTIX/issues/115) cần Sơn + Tuấn chốt. Người giao việc chọn "bản đầy đủ" ngày 2026-12-02 sau câu hỏi nêu rõ chọn nghĩa là đã được duyệt.
- Đối chiếu giả định của issue: Booking định danh ghế bằng UUID, không phải `zone:block:row:seat` (khóa đó chỉ ở web). Sơ đồ chỉ sửa được ở `DRAFT`/`REJECTED`.

## 2. Kế hoạch

- Event: luật hàng (`seat-map.rows.ts`), migration hai cột, lọc ghế khóa ở hai API, publish đếm ghế bán được, OpenAPI.
- Web: giữ trường mới khi lưu, không cho chọn ghế bỏ/khóa, bộ chọn bàn phím theo số ghế thật.
- Booking: không sửa.

## 3. Quyết định và giả định

Xem [ADR-0022](../../adr/0022-per-seat-overrides.md). Giả định thêm ngoài issue: `numbering.skip`; `index` là vị trí; ghế khóa không trả ở API công khai.

## 4. Kiểm chứng (kết quả THẬT)

| Lệnh                                               | Kết quả                |
| -------------------------------------------------- | ---------------------- |
| `pnpm --filter @ticketing/event lint`, `typecheck` | pass                   |
| `pnpm --filter @ticketing/event test`              | 104 test pass, 9 suite |
| `pnpm --filter @ticketing/event test:int`          | 77 test pass, 13 suite |
| `pnpm --filter @ticketing/event test:conc`         | 4 test pass, 2 suite   |
| `pnpm --filter @ticketing/web typecheck`, `lint`   | pass                   |
| `pnpm --filter @ticketing/web test`                | 203 test pass, 19 file |

**Chưa kiểm chứng:** giao diện chưa xem trên trình duyệt; chưa chạy Booking với event-service thật.

## 5. Tự review

- [x] Concurrency: đường ghi sơ đồ giữ khóa event như cũ; publish vẫn dùng advisory lock.
- [x] Idempotency/outbox: không đổi.
- [x] Bảo mật: input zod `.strict()`, hạng vé trong ngoại lệ kiểm theo sự kiện.
- [x] Env: không có biến mới. Không có `any`/`console.log`.
- [ ] Cần 2 người đọc: unique index mới trên `seats`.

## 6. Thay đổi hợp đồng / thư viện

- **CONTRACT CHANGE:** OpenAPI event (trường hàng mới, `seat_label`), `GET .../seats` và `seat-classes` chỉ trả ghế bán được, schema `event_db` (2 cột). Kafka không đổi.
- Thư viện mới: không.

## 7. Việc theo sau

- Vũ: chọn/quét ghế để sửa trong wizard, biểu tượng ghế xe lăn, vẽ ghế khóa dạng không bấm được, `offset`.
- API nhả ghế khóa để bán sau (cần quyết định).
- Giới hạn body 100 KB với sơ đồ nhiều ngoại lệ.
