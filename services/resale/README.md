# Resale service

S-304 tạo nền schema niêm yết và kiểm tra giá cho resale_db riêng.

## Chạy local

```bash
cp .env.example .env      # không commit .env
make up                   # từ thư mục gốc repo (Postgres, Kafka, Redis...)
pnpm --filter @ticketing/resale exec prisma migrate deploy
pnpm --filter @ticketing/resale dev
curl localhost:3006/health/ready
```

## Lệnh

| Lệnh                      | Việc                                                          |
| ------------------------- | ------------------------------------------------------------- |
| `dev` / `build` / `start` | chạy watch / biên dịch / chạy bản build                       |
| `lint` / `typecheck`      | ESLint / tsc                                                  |
| `test`                    | unit (`src/**/*.spec.ts`)                                     |
| `test:int`                | integration, Testcontainers (cần Docker)                      |
| `test:conc`               | concurrency (`test/concurrency/*.conc-spec.ts`)               |
| `openapi:export`          | ghi `openapi.json` (commit file này)                          |
| `prisma:migrate:create`   | `prisma migrate dev --create-only --name <mô_tả>` rồi sửa SQL |

## Có sẵn

`/health/live`, `/health/ready` (kiểm tra DB), `/metrics`, `/docs` (Swagger), log JSON có `request_id`/`trace_id`,
lỗi `application/problem+json`, JWT RS256 qua `@ticketing/auth-guard` (mặc định mọi route cần token; dùng `@Public()` để mở).
OpenTelemetry chỉ bật khi đặt `OTEL_EXPORTER_OTLP_ENDPOINT`.

## Khung niêm yết S-304

`GET /v1/listings/me?limit=20&cursor=<uuid>` đọc listing theo subject JWT của người bán, limit 1–100, cursor tăng theo ID.

`POST /v1/listings/quote` nhận `ticket_id`, `ask_price_vnd` (số nguyên VND an toàn, không âm). Service gọi API ví vé S-302 ở `TICKET_SERVICE_URL` bằng JWT caller để lấy giá thực thu và trạng thái vé của owner. Client không truyền giá gốc. Vé khác owner trả 404, vé không ACTIVE trả 409, giá vượt trần trả 422.

Giá tối đa bằng phần nguyên của `original_price_vnd * max_percent / 100`, tính bằng BigInt. Trần mặc định 120%, `price_cap_rules` cho phép siết thấp hơn theo event. Response trả tiền bằng chuỗi số nguyên, tương tự ví vé. Endpoint quote thực hiện đọc và không tạo listing. Luồng tạo listing ACTIVE và freeze vé đồng bộ thuộc S-404.

Client Ticket chặn redirect, dùng timeout tổng 2 giây và tối đa 100 trang × 100 vé. Lỗi schema, lỗi upstream, vòng lặp cursor hoặc vượt giới hạn trả 503. Mọi listing và dữ liệu vé nằm ở DB chủ sở hữu, liên kết qua API/ID.

Schema có CHECK trạng thái/giá/version và partial unique `uq_listing_active_ticket`. SQL dùng numeric khi nhân để tránh tràn bigint. Outbox/Inbox đã có cho task tiếp theo. Giá cap được snapshot tại listing, thay đổi rule sau này cần được xử lý ở luồng S-404.

## Listing và phục hồi S-404

`POST /v1/listings` nhận `{ticket_id,ask_price_vnd}` và UUID `Idempotency-Key`, seller lấy từ JWT. Service gọi freeze nội bộ Ticket để xác minh owner/trạng thái và lấy giá gốc. Cap được đọc lại trước khi tạo ACTIVE. Trả 201 với ListingView, 404 cho vé khác owner/không tồn tại, 409 cho vé/listing không khả dụng hoặc key đổi nội dung, 422 khi vượt cap. Cùng key trả receipt đã lưu.

`POST /v1/listings/:listingId/cancel` cần cùng seller và UUID key, trả 200 với trạng thái đã hủy. Listing SOLD trả 409. Listing CANCELLED/EXPIRED đã có giữ trạng thái hiện hành khi release binding cũ. Create receipt và cancel receipt được giữ theo request, GET me trả trạng thái hiện hành.

`GET /v1/listings?event_id=<uuid>&min_price_vnd=0&max_price_vnd=120000&limit=20&cursor=<uuid>` tìm ACTIVE. Mọi filter đều tùy chọn, limit 1–100. API cần JWT theo mặc định service. Giá response là chuỗi VND.

Cấu hình `INTERNAL_API_KEY` chung với Ticket và `TICKET_SERVICE_URL`. Timeout RPC 2 giây, chặn redirect và xác minh response binding. Thiếu key trả 503 trước khi tạo intent. Khi đã có intent mà mất phản hồi/DB lỗi, API trả `503 LISTING_OPERATION_PENDING`, caller gửi lại cùng key.

`RESALE_RECOVERY_ENABLED=true` bật phục hồi intent, poll mặc định 1000 ms và backoff tối đa 60 giây. `RESALE_WORKERS_ENABLED=true` bật Kafka Inbox TicketRevoked/CheckedIn và Outbox relay qua `KAFKA_BROKERS`. Hai cờ mặc định false. Worker dừng và chờ công việc trước khi đóng DB. Metric `resale_recovery_attempts_total{outcome}` ghi completed/failed/retry. Trace ID được giữ qua intent và Outbox.

Các bảng listing_operations và resale_ticket_invalidations lưu receipt/tombstone. Tạo/hủy listing và sự kiện cùng transaction. Unique ACTIVE và unique operation đang dở theo ticket chống thao tác cạnh tranh. Chi tiết ở ADR-0016 và docs/sequence/resale-listing.md.

## Mua, escrow và chuyển quyền S-405

`POST /v1/listings/:listingId/purchase` (JWT người mua, UUID `Idempotency-Key`) tạo đơn `AWAITING_PAYMENT` ở giá server của listing và phát `ResaleOrderAwaitingPayment`; người mua thanh toán qua payment-service bằng `resale_order_id`. `GET /v1/resale-orders/:orderId` cho người mua hoặc người bán đọc trạng thái. Lỗi: 404 `LISTING_NOT_FOUND`, 409 `LISTING_NOT_AVAILABLE`/`LISTING_RESERVED`/`TICKET_NOT_AVAILABLE`/`IDEMPOTENCY_KEY_REUSED`, 422 `CANNOT_BUY_OWN_LISTING`.

Worker (`RESALE_WORKERS_ENABLED=true`) consume `payment.events` và `ticket.events`: `PaymentSucceeded{purpose:RESALE}` giữ escrow `HELD`, đặt đơn `PAID`, listing `SOLD` và phát `ResaleCompleted`; `TicketTransferred` đặt đơn `COMPLETED`. Thanh toán đến muộn hoặc listing không còn bán được đặt đơn `REFUND_REQUIRED`; thanh toán thứ hai cho đơn đã có thanh toán được hoàn riêng. Mỗi trường hợp ghi `resale_refunds` (unique `payment_id`) và phát `ResaleRefundRequested` (key `listing_id`) cùng transaction; `ResaleRefundCompleted` từ Payment đóng yêu cầu và đặt đơn/escrow sang `REFUNDED` nếu là khoản của đơn (ADR-0023). Job quét đơn quá hạn chạy mỗi `RESALE_ORDER_SWEEP_POLL_MS`; `RESALE_ORDER_TTL_SECONDS` là hạn thanh toán. `GET /v1/listings` và `/me` trả thêm `item_type`, `ref_id`, `seat_id`. Metric `resale_order_events_total{outcome}`, `resale_orders_expired_total`. Chi tiết ở ADR-0022 và docs/sequence/resale-purchase.md.

## Giải ngân escrow và khiếu nại S-501

Job (worker, mỗi `RESALE_ESCROW_RELEASE_POLL_MS`) chuyển `escrow_holds` từ `HELD` sang `RELEASED` theo ADR-0017: đơn đã chuyển quyền (`COMPLETED`), không có khiếu nại mở, và người mua đã check-in (`release_reason=BUYER_CHECKED_IN`) hoặc đã qua `RESALE_ESCROW_RELEASE_DELAY_HOURS` (mặc định 24) kể từ `end_at` của sự kiện (`EVENT_ENDED`). `end_at` lấy từ `event.lifecycle` (EventApproved/EventUpdated v2, bản mới hơn thắng); sự kiện đã hủy không giải ngân theo thời gian. Check-in lấy từ `TicketCheckedIn` của đơn mới nhất còn hiệu lực của vé. Mỗi lần giải ngân ghi `AuditRecorded` cùng transaction; **chi trả thực tế chưa có** (cần adapter/finance và hợp đồng, xem ADR-0022/0017).

`POST /v1/resale-orders/:orderId/disputes` (người mua hoặc bán, Idempotency-Key, `{reason}`) mở khiếu nại khi escrow còn `HELD` và chặn giải ngân. ADMIN: `GET /v1/admin/resale-disputes` và `POST /v1/admin/resale-disputes/:id/resolve {decision:"RELEASE",resolution}` (cho giải ngân ngay, `release_reason=ADMIN`). "Giữ" nghĩa là để khiếu nại ở `OPEN`. `decision:"REFUND"` hoàn tiền người mua (đơn `REFUND_REQUIRED`, `ResaleRefundRequested` ADMIN_DISPUTE); khi Payment hoàn xong đơn/escrow `REFUNDED` và Ticket thu hồi vé của người mua (ADR-0024). `EventCancelled` hoàn tiền escrow còn giữ (`EVENT_CANCELLED`). Mỗi lần giải ngân phát `ResaleEscrowReleased`. Metric `resale_escrow_released_total`.

`TicketTransferFailed` (Ticket không chuyển quyền được) đưa đơn `PAID` sang `REFUND_REQUIRED`, đóng listing và phát `ResaleRefundRequested` reason `TRANSFER_FAILED`; escrow giữ `HELD` đến khi hoàn xong rồi sang `REFUNDED`, không bao giờ giải ngân (ADR-0023).

## Kiểm thử S-304 và S-404

Unit kiểm tra trần 120%, làm tròn giá lẻ, zero và giá lớn. Integration PostgreSQL 16 qua Testcontainers dùng role resale_user NOSUPERUSER, Ticket HTTP stub có verify JWT thật để kiểm tra owner và pagination. Concurrency 50 insert cùng ticket chỉ tạo được một listing ACTIVE.
