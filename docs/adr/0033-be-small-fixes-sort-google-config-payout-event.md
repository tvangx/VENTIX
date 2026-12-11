# ADR 0033 — Việc BE nhỏ từ review FE: sort refund, cờ Google, USER_LOCKED qua Google, event/seller trên payout resale

- **Trạng thái:** Chấp nhận · **Ngày:** 2026-12-11
- **Liên quan:** ADR-0025, ADR-0027, ADR-0030 · mọi thay đổi hợp đồng đều **additive**.

## Bối cảnh

Review FE còn vài chỗ BE chưa đủ cho màn hình: danh sách hoàn tiền không chọn được chiều sắp xếp, FE không biết Google đã cấu hình hay chưa, đăng nhập Google của user bị khóa trả mã sai, OpenAPI sinh sai kiểu `limit`, và payout resale thiếu tên sự kiện/người bán.

## Quyết định

1. **payment — `GET /v1/admin/refunds?sort=`:** `created_at_desc` (mặc định, giữ hành vi cũ) hoặc `created_at_asc`. Vẫn sắp theo `id` (UUIDv7 tăng theo thời gian tạo) nên cursor ổn định; chiều cursor đi theo chiều sắp. Giá trị lạ trả 400.
2. **identity — `GET /v1/auth/config` (công khai, `Cache-Control: no-store`):** `{ google_enabled: boolean }`, true khi có đủ `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET`. Không chứa bí mật; FE dùng để ẩn/hiện nút Google (trước đó phải bấm mới biết `GOOGLE_NOT_CONFIGURED`).
3. **identity — Google + user bị khóa:** tài khoản Google đã liên kết nhưng user `LOCKED` trả `403 USER_LOCKED` (trước là `409 GOOGLE_ACCOUNT_UNAVAILABLE`). Khác đăng nhập mật khẩu (chỉ lộ `USER_LOCKED` sau khi mật khẩu đúng), ở đây Google đã xác thực danh tính nên không rò thông tin email. Trạng thái khác `ACTIVE` còn lại (SUSPENDED…) và luồng liên kết sai tài khoản vẫn là `GOOGLE_ACCOUNT_UNAVAILABLE`.
4. **identity — access token sau khi khóa:** không đổi code. Khóa thu hồi mọi refresh token và `rotate()` từ chối user không `ACTIVE` (đã có test: refresh sau khóa → 401), nên phiên chỉ còn sống tối đa `ACCESS_TOKEN_TTL_SECONDS` (mặc định/tối đa 900s) với các service kiểm JWT stateless (ADR-0004, ADR-0027 điều 2). Muốn chặn tức thì cần danh sách thu hồi (denylist) mà mọi service đều tra; chi phí/độ phức tạp cao so với rủi ro nên **chấp nhận giới hạn này**, ghi ở đây để FE/vận hành biết (cần chặn ngay thì đặt TTL thấp hơn, tối thiểu 60s).
5. **identity — OpenAPI `limit`:** `limit` của `GET /v1/admin/users` và `GET /v1/admin/organizer-applications` khai báo `type: integer, minimum 1, maximum 100, default 20` (trước sinh `$ref Object` → `Record<string, never>`). Chỉ đổi mô tả, không đổi hành vi.
6. **finance — `ResalePayoutResponse` thêm `event_id`, `event_title`, `seller_name`, `seller_email`:**
   - Finance không đọc DB service khác. Bảng mới `resale_order_events(resale_order_id, listing_id, event_id)` được ghi (idempotent, `ON CONFLICT DO NOTHING`) từ `ResaleOrderAwaitingPayment`, sự kiện **đã có sẵn** trong `resale.events` mà finance đã subscribe; không đổi `event-contracts`.
   - `event_title` lấy từ snapshot `events_ref` của finance. Join lúc đọc (subselect trong `COLUMNS`) nên áp dụng cả cho các kết quả `RETURNING` của mọi thao tác duyệt/giữ/từ chối/trả.
   - **Payout tạo trước migration không có dòng `resale_order_events`** (topic đã consume, không phát lại) → `event_id`/`event_title` = `null`. Không backfill.
   - `seller_name` = tên chủ tài khoản nhận tiền người bán đã đăng ký tại finance (`seller_payout_accounts`), `null` nếu chưa đăng ký. Đây **không phải** tên hồ sơ identity.
   - `seller_email` **luôn `null`**: không có sự kiện Kafka nào mang email/tên người dùng; thêm snapshot identity là việc riêng (cần `CONTRACT CHANGE` ở identity). FE dùng `seller_id` để tra qua Admin Users trong lúc chờ.

## Hệ quả

- OpenAPI additive ở payment, identity, finance; FE cần chạy lại sinh type (không thuộc PR này).
- Migration finance `20261211200000_resale_order_events` thêm một bảng nhỏ, rollback bằng `DROP TABLE`.
