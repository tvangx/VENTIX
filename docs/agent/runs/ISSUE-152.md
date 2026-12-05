# Run report — Issue #152 API vé bán theo ngày và đơn mới cho ban tổ chức

- **Ngày:** 2026-12-05 · **Agent/IDE:** Claude Code · **Nhánh:** `feat/finance-i152-organizer-sales-api` · **PR:** chưa mở
- **Trạng thái:** Hoàn thành (chờ push và review)

## 1. Kiểm tra điều kiện (Bước 0)

- Issue [#152](https://github.com/tvangx/VENTIX/issues/152), không có comment. Phụ thuộc: T-402 (finance-service) đã Done.
- Giả định (chi tiết nhỏ, không đổi hợp đồng đã bàn giao):
  1. "Vé bán theo ngày" lấy từ `revenue_records` loại `TICKET`: `sold` = tổng `quantity` của `items`, `revenue_vnd` = tổng `gross_vnd`; bỏ bản ghi có `reversed_at`.
  2. Ngày tính theo `Asia/Ho_Chi_Minh` trên `revenue_records.created_at` (thời điểm finance ghi nhận đơn, xấp xỉ lúc thanh toán). Chỉ trả những ngày có đơn; web tự điền ngày 0.
  3. "Đơn mới" là một đơn = gộp hai dòng `TICKET` và `MERCH`: `total_vnd` là tổng gross cả hai, `items` gồm cả merch, `refunded` = đơn đã bị đảo. Đơn hoàn tiền vẫn có trong danh sách (khác daily-sales).
  4. Tiền trả dạng chuỗi số nguyên, giống `/stats`. `items` chỉ gồm `item_type`, `ticket_class_id`, `quantity`, `unit_price_vnd`; không có `user_id`, không có `ref_id` (ID ghế/sản phẩm).
  5. `limit` mặc định 20, từ 1 đến 200 (dùng lại hàm `page` của controller, lỗi `INVALID_LIMIT`).
  6. Thêm index `(event_id, created_at DESC)` cho `revenue_records` (schema của chính finance) để hai truy vấn không quét toàn bảng.

## 2. Kế hoạch (viết TRƯỚC khi code)

- Sửa `services/finance`: `stats.service.ts` (hai method mới, tách hàm kiểm tra tenant dùng chung với `get`), `finance.controller.ts`, `finance.dto.ts`, migration index mới + `schema.prisma`, `openapi.json`, `README.md`.
- Sinh lại `apps/web/src/lib/api/generated/finance.d.ts` (file sinh tự động, tiền lệ #117) nếu `gen:api:check` yêu cầu.
- Test integration (PostgreSQL thật): đơn mới xuất hiện ở cả hai API; refund loại khỏi daily-sales nhưng đơn vẫn có `refunded: true`; 403 khác organizer, 403 role USER, 401 không token, 404 event lạ, 400 `limit` sai, ADMIN xem được; ranh giới ngày VN (16:59Z vs 17:00Z); `limit` cắt và thứ tự mới nhất trước; event không có đơn trả mảng rỗng.
- Rủi ro: không chạm `event-contracts`, không chạm DB service khác. Thay đổi OpenAPI chỉ thêm đường dẫn (CONTRACT CHANGE additive).

## 3. Đã làm

- `GET /v1/organizer/events/{id}/daily-sales` và `GET /v1/organizer/events/{id}/orders?limit=20` trong `StatsService`; quyền và snapshot REPEATABLE READ dùng chung với `/stats` (tách hàm `snapshot`, `/stats` giữ nguyên hành vi).
- Migration additive `20261205110000_revenue_records_event_created_idx` (index `event_id, created_at DESC`) và `schema.prisma`.
- DTO/OpenAPI: `services/finance/openapi.json`, `docs/api/finance.yaml`, `apps/web/src/lib/api/generated/finance.d.ts` (file sinh tự động, chỉ thêm), README finance.
- Test integration mới `organizer-sales.int-spec.ts`: 14 test (rỗng, đơn mới xuất hiện ở cả hai API, không lộ người mua, hoàn tiền, ranh giới ngày VN, thứ tự và limit, 6 giá trị limit sai, 401/403/404/400 cho cả hai endpoint, cách ly giữa các event).

## 4. Quyết định và lệch so với spec

| Quyết định                                                                                     | Lý do                                                    | Tác động                              |
| ---------------------------------------------------------------------------------------------- | -------------------------------------------------------- | ------------------------------------- |
| `orders` gộp `TICKET` + `MERCH`, gồm cả merch trong `items` và `total_vnd`                     | Issue nói "đơn", `revenue_records` tách hai dòng mỗi đơn | Nếu Tuấn muốn chỉ vé: đổi một câu SQL |
| Giữ đơn đã hoàn tiền trong `orders` (cờ `refunded`), loại khỏi `daily-sales`                   | Đúng chữ của issue                                       | Web hiển thị cờ                       |
| Tiền là chuỗi, `sold` là số                                                                    | Thống nhất với `/stats`                                  | Web đọc như `/stats`                  |
| Bọc kết quả `{event_id, time_zone, days}` / `{event_id, orders}` thay vì mảng trần             | Mở rộng sau này không phá hợp đồng                       | Không                                 |
| Mutation check: đổi tạm múi giờ sang UTC thì test ranh giới ngày fail (2 fail), đã hoàn nguyên | Chứng minh test không rỗng                               | Không                                 |

## 5. Kiểm chứng (kết quả THẬT)

Node v22.23.5 (repo yêu cầu 20), pnpm 9.15.9, Docker 29.9.3 tự bật `dockerd` trong container.

| Lệnh                                                      | Kết quả                                 |
| --------------------------------------------------------- | --------------------------------------- |
| `pnpm --filter @ticketing/finance lint`                   | pass (exit 0)                           |
| `pnpm --filter @ticketing/finance typecheck`              | pass (exit 0)                           |
| `pnpm --filter @ticketing/finance test`                   | 12 test pass, 4 suite                   |
| `pnpm --filter @ticketing/finance test:int`               | 41 test pass, 8 suite (gồm 14 test mới) |
| `pnpm --filter @ticketing/finance test:conc`              | 4 test pass, 2 suite                    |
| `pnpm --filter @ticketing/finance openapi:export`         | pass; diff chỉ thêm 208 dòng, không xoá |
| `pnpm --filter @ticketing/web gen:api:check`, `typecheck` | pass                                    |
| `pnpm format:check && pnpm build`                         | pass, 16/16 task                        |

**Không chạy được / chưa kiểm chứng:** CI trên GitHub; `lint`, `test` toàn repo (chỉ finance, web typecheck); chạy dưới Node 20; kiểm tra tải/EXPLAIN của truy vấn trên dữ liệu lớn.

## 6. Tự review

- [x] Concurrency/atomic: chỉ đọc, một snapshot REPEATABLE READ READ ONLY.
- [x] Idempotency: GET, không tác dụng phụ. Outbox/Inbox: không đổi.
- [x] Bảo mật: kiểm tra role + organizer như `/stats`; không trả user_id, ref_id; `limit` được validate; truy vấn có tham số hoá.
- [x] Env: không có biến mới. Log/metric: dùng middleware sẵn có.
- [x] Không còn `any`/`console.log`/TODO.

## 7. Tài liệu đã cập nhật

OpenAPI (`openapi.json`, `docs/api/finance.yaml`), `finance.d.ts` sinh tự động, README finance. Không cần ADR/ERD (chỉ thêm index). Không sửa `STATUS.md` vì issue không có dòng T-xxx.

## 8. Thay đổi hợp đồng / thư viện mới

- Hợp đồng: **CONTRACT CHANGE (additive):** OpenAPI finance thêm 2 đường dẫn `GET /v1/organizer/events/{id}/daily-sales` và `GET /v1/organizer/events/{id}/orders`; schema mới `DailySalesResponse`, `RecentOrdersResponse`. Không sửa/xoá gì có sẵn. Không đổi `event-contracts`, không đổi schema service khác (chỉ thêm index trong DB của finance).
- Thư viện mới: không.

## 9. Việc cần Tuấn làm / rủi ro / việc theo sau

- Duyệt giả định mục 1 (nhất là gộp merch vào `orders`, chỉ trả ngày có đơn).
- Báo Vũ: `finance.d.ts` đã sinh lại (vùng của Vũ, chỉ file sinh tự động); web có thể làm hai phần còn thiếu của V-502.
- Migration chạy trên bảng đã có dữ liệu sẽ khoá ghi `revenue_records` trong lúc tạo index (bảng nhỏ ở giai đoạn này).

## 10. Lần chạy 2 — kiểm chứng lại (2026-12-05)

- `pnpm --filter @ticketing/finance test:int` chạy lại độc lập bằng Testcontainers: PASS 41/41, 8 suite (`organizer-sales.int-spec.ts` pass).
- Giả định mục 1 (gộp merch vào `orders`, chỉ trả ngày có đơn, ngày theo `Asia/Ho_Chi_Minh`) được giữ theo đề xuất.
