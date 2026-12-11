# Run report — BE-small-fixes: sort refund, cấu hình Google, USER_LOCKED qua Google, event/seller trên payout resale

- **Ngày:** 2026-12-11 · **Agent/IDE:** Claude Code · **Nhánh:** `fix/be-small-fixes-sort-auth-payout` · **PR:** xem mô tả PR
- **Trạng thái:** Hoàn thành
- Việc nhỏ còn sót từ review FE, không có ID `T-xxx`; giao từ session điều phối. Một PR cho cả ba service vì thay đổi nhỏ, độc lập, cùng ADR-0033.

## 1. Kiểm tra điều kiện (Bước 0)

- Phụ thuộc: PR #234–#240, #242 đã merge vào `main`.
- Giả định: tên giá trị `sort` là `created_at_desc|created_at_asc` (đề bài chỉ nêu ví dụ); cờ Google là `{ google_enabled }`; `seller_email` luôn `null` vì không có snapshot identity (đề bài cho phép).
- Câu hỏi đã gửi: không.

## 2. Kế hoạch

- payment: `refund.controller.ts`, `refund.service.ts`, `openapi.json`, test `refund.int-spec.ts`.
- identity: `auth.controller.ts`, `auth.responses.ts`, `google.repository.ts`, hai DTO `limit`, `openapi.json`, test `auth.int-spec.ts`, `google.int-spec.ts`.
- finance: migration `resale_order_events`, `schema.prisma`, `finance.handler.ts`, `resale-payouts.{dto,service}.ts`, `openapi.json`, test `resale-payout.int-spec.ts`.
- ADR-0033. Không đụng `apps/web`, không đổi `event-contracts`.

## 3. Đã làm

- payment: `GET /v1/admin/refunds?sort=` (mặc định `created_at_desc`). Sắp theo `id` UUIDv7, chiều cursor theo chiều sắp, giá trị lạ → 400.
- identity: `GET /v1/auth/config` → `{ google_enabled }` (`no-store`); Google sign-in của user `LOCKED` → `403 USER_LOCKED`; `limit` của `admin/users` và `admin/organizer-applications` sinh `integer` (trước là `Object`).
- identity (c) access token sau khi khóa: **không đổi code**. Refresh đã bị chặn và refresh token đã bị thu hồi khi khóa (test có sẵn); access token sống tối đa 900s do JWT stateless (ADR-0004/0027). Ghi giới hạn vào ADR-0033.
- finance: bảng `resale_order_events` ghi từ `ResaleOrderAwaitingPayment` (đã được consume); `ResalePayoutResponse` thêm `event_id`, `event_title` (join `events_ref`), `seller_name` (tên chủ tài khoản nhận tiền đã đăng ký), `seller_email` (luôn null). Tính bằng subselect trong `COLUMNS` nên áp dụng cho cả các kết quả `RETURNING`.

## 4. Quyết định và lệch so với spec

| Quyết định                                                     | Lý do                                                 | Tác động                                                        |
| -------------------------------------------------------------- | ----------------------------------------------------- | --------------------------------------------------------------- |
| Sort theo `id` thay vì `created_at`                            | `id` là UUIDv7, giữ cursor ổn định, dùng index sẵn có | Thứ tự như theo thời gian tạo                                   |
| `USER_LOCKED` cho Google lộ trạng thái khóa                    | Google đã xác thực danh tính, không dò được email     | Khác login mật khẩu (chỉ lộ sau khi mật khẩu đúng)              |
| Không thêm denylist access token                               | Chi phí/độ phức tạp cao, TTL ≤ 900s                   | Phiên còn sống tối đa 15 phút sau khi khóa; ghi trong ADR       |
| Snapshot event qua bảng mới thay vì đổi `ResaleEscrowReleased` | Tránh đổi hợp đồng; sự kiện đã có sẵn                 | Payout cũ (trước migration) có `event_*` = null, không backfill |
| `seller_email` luôn null                                       | Không có sự kiện nào mang email                       | FE tra bằng `seller_id` qua Admin Users                         |

## 5. Kiểm chứng (kết quả THẬT)

Máy dùng Node v26.4.0 (repo cần Node 20).

| Lệnh                                                         | Kết quả                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm --filter @ticketing/payment lint / typecheck`          | pass / pass                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `pnpm --filter @ticketing/payment test`                      | 62/62 pass (5 suite)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `pnpm --filter @ticketing/payment test:int`                  | 64/66 pass. Lỗi 1: `respects exponential jitter bounds` (flaky có sẵn, dòng 174 so thời gian). Lỗi 2: `payment.int-spec` "FAILED permits a new attempt" — **flaky**: với mã của PR fail 3/4 lần chạy (1 lần trong cả bộ, 2 lần chạy riêng) và pass 13/13 ở 1 lần chạy riêng; với mã gốc `origin/main` pass 13/13 ở 1 lần chạy duy nhất nên chưa chứng minh được nó flaky có sẵn. Test chờ `worker.tick()` mock và sửa của PR chỉ đổi list refund, không chạm đường này. Test mới sort asc/cursor/400 pass |
| `pnpm --filter @ticketing/identity lint / typecheck`         | pass / pass                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `pnpm --filter @ticketing/identity test`                     | 26/26 pass                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `pnpm --filter @ticketing/identity test:int`                 | 72/72 pass (14 suite), gồm 2 test `/auth/config`, 1 test Google USER_LOCKED                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `pnpm --filter @ticketing/finance lint / typecheck`          | pass / pass                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `pnpm --filter @ticketing/finance test`                      | 24/24 pass                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `pnpm --filter @ticketing/finance test:int`                  | 63/64 pass; lỗi `invoice-worker.int-spec` (Kafka timing) pass 1/1 khi chạy riêng và pass trong một lượt chạy toàn bộ khác. `resale-payout.int-spec` 11/11 pass, gồm test mới                                                                                                                                                                                                                                                                                                                              |
| `pnpm format:check`, `pnpm build` (payment/identity/finance) | pass                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `openapi:export` + prettier                                  | cập nhật `openapi.json` ba service, diff chỉ chứa phần additive                                                                                                                                                                                                                                                                                                                                                                                                                                           |

**Chưa chạy:** `test:conc` (không thay đổi code liên quan); `pnpm build` toàn repo (chỉ build 3 service). Hai lượt chạy nền chồng nhau từng gây lỗi giả (typecheck/test identity exit=1); đã chạy lại tuần tự và pass.

## 6. Tự review

- [x] Concurrency/atomic: snapshot dùng `ON CONFLICT DO NOTHING`; sort chỉ đổi `ORDER BY`/so sánh cursor.
- [x] Idempotency: `ResaleOrderAwaitingPayment` lặp lại an toàn (test deliver hai lần).
- [x] Outbox/Inbox: ghi snapshot trong transaction Inbox của consumer.
- [x] Bảo mật: `/auth/config` không lộ bí mật (test); SQL sort chỉ nhận hai giá trị cố định; `seller_name` chỉ là tên chủ tài khoản, không lộ số tài khoản.
- [x] Env: không thêm biến môi trường.
- [x] Log/metric: không đổi.
- [x] Không còn `any`/`console.log`/TODO.

## 7. Tài liệu đã cập nhật

OpenAPI (payment, identity, finance) · ADR-0033 · migration finance. Chưa cập nhật STATUS.md (không có task ID).

## 8. Thay đổi hợp đồng / thư viện mới

- **CONTRACT CHANGE (additive, OpenAPI):** payment query `sort`; identity `GET /v1/auth/config`, `limit` đổi sang `integer`; finance `ResalePayoutResponse` thêm `event_id`, `event_title`, `seller_name`, `seller_email`. `event-contracts` không đổi.
- Thư viện mới: không.

## 9. Việc cần làm / rủi ro

- FE (`apps/web`) cần sinh lại type từ OpenAPI và dùng các trường mới.
- Payout resale tạo trước migration không có `event_id`/`event_title`.
- Nếu cần chặn tức thì access token của user bị khóa: cần denylist hoặc giảm `ACCESS_TOKEN_TTL_SECONDS` (xem ADR-0033).
- Nếu cần email/tên người bán thật: cần sự kiện snapshot từ identity (CONTRACT CHANGE riêng).
