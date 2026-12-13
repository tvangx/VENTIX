# notification service

Tạo từ `services/_template` (xem `docs/dev/new-service.md`).

## Chạy local

```bash
cp .env.example .env      # không commit .env
make up                   # từ thư mục gốc repo (Postgres, Kafka, Redis...)
pnpm --filter @ticketing/notification dev
curl localhost:3008/health/ready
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

`GET /v1/whoami` là endpoint mẫu: xóa khi viết module thật.

## Thông báo (V-404)

Consumer `notification-v1` đọc `booking.orders`, `ticket.events` và `resale.events`, tạo thông báo theo mẫu trong bảng `templates`:

| Sự kiện                                                                                      | Email | Trên web |
| -------------------------------------------------------------------------------------------- | ----- | -------- |
| `OrderConfirmed`                                                                             | có    | có       |
| `TicketIssued`                                                                               | có    | có       |
| `OrderCancelled`                                                                             | có    | có       |
| `OrderExpired`                                                                               | không | có       |
| `ResalePayoutResumed` (payout hết tạm giữ, mỗi lần tiếp tục một thông báo, ADR-0025)         | có    | có       |
| `ResalePayoutHeld` (payout bị tạm giữ, mỗi lần giữ một thông báo, không nêu lý do, ADR-0025) | có    | có       |
| `ResalePayoutRejected` (payout bị Admin từ chối, không nêu lý do, ADR-0025)                  | có    | có       |
| `ResalePayoutPaid` (người bán nhận tiền bán vé, ADR-0025)                                    | có    | có       |

- Email "Thanh toán thành công" kèm biên nhận (các món, tiền vé, tiền merch, tổng tiền), không phải hóa đơn VAT. Sự kiện đơn hàng chỉ có mã món nên tên được lấy lúc gửi từ API công khai của event và merch (`EVENT_INTERNAL_URL`, `MERCH_INTERNAL_URL`); không lấy được thì email vẫn gửi với tên chung "Vé", "Merch".
- `dedupe_key` gồm loại thông báo, mã đơn và kênh: đơn nhiều vé hay sự kiện phát lại vẫn chỉ ra một email.
- Email lỗi được gửi lại tối đa 5 lần. Email của sự kiện quá một ngày bị bỏ.
- Sự kiện chỉ có `user_id`. Email được lấy từ `GET /v1/auth/me` của identity, bằng token của khách khi họ mở web.
- `GET /v1/notifications` trả 50 thông báo mới nhất; `POST /v1/notifications/read` đánh dấu đã đọc.

Cần `NOTIFICATION_WORKERS_ENABLED=true`, `KAFKA_BROKERS` và `SMTP_*`. Khi dev, xem email tại http://localhost:8025.
