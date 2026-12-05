# merch service

Sản phẩm, SKU, tồn kho merchandise của Organizer (`merch_db`, xem [ERD](../../docs/erd/merch.md)).

## Chạy local

```bash
cp .env.example .env      # không commit .env
make up                   # từ thư mục gốc repo (Postgres, Kafka, Redis...)
pnpm --filter @ticketing/merch prisma:migrate:deploy
pnpm --filter @ticketing/merch dev
curl localhost:3007/health/ready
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

## API Organizer (V-204)

Cần token role `ORGANIZER` có `organizer_id`. Mọi thao tác ghi cần header `Idempotency-Key` (UUID); sửa/xóa cần `version`.

| Đường dẫn (`/v1/organizer/...`)                       | Việc                                                         |
| ----------------------------------------------------- | ------------------------------------------------------------ |
| `GET categories`                                      | nhóm hàng dùng chung                                         |
| `products`, `products/{id}`                           | CRUD sản phẩm; lọc `?event_id=`                              |
| `products/{id}/image/presign` → PUT → `image/confirm` | upload ảnh (JPEG/PNG/WebP), lưu WebP + thumbnail             |
| `products/{id}/skus`, `products/{id}/skus/{skuId}`    | CRUD SKU                                                     |
| `POST products/{id}/skus/{skuId}/stock-adjustments`   | tăng/giảm tồn kho, không xuống dưới số hàng đang giữ cho đơn |

Service chạy trong Docker thì đặt `MINIO_PUBLIC_ENDPOINT` là địa chỉ MinIO mà trình duyệt gọi được; chỉ dùng để ký URL presigned.

Tạo sản phẩm cần event-service chạy (`EVENT_INTERNAL_URL`) để xác minh sự kiện thuộc Organizer.

## API công khai

`GET /v1/products?event_id=` trả merch đang bán của một sự kiện kèm giá và số còn lại, không cần token.

## Combo (V-406)

Đơn có hạng vé của combo và đủ mọi món trong combo thì các món đó được giảm giá. Giá vé giữ nguyên.

- Organizer: `GET`, `POST /v1/organizer/combos`, `DELETE /v1/organizer/combos/{id}`. Muốn sửa thì xóa rồi tạo lại.
- Khách: `GET /v1/combos?event_id=`.
- Báo giá tự áp combo theo `ticket_class_ids` booking gửi. Một SKU chỉ có một giá trong đơn, nên mức giảm áp cho mọi món cùng SKU.

## Giữ kho theo đơn hàng (V-305)

Consumer `merch-stock-v1` đọc `booking.orders`, chỉ xử lý dòng `MERCH`:

| Sự kiện                           | Kho                                  | Phát lại                          |
| --------------------------------- | ------------------------------------ | --------------------------------- |
| `OrderCreated`                    | giữ đủ mọi SKU hoặc không giữ gì     | `StockReserved` / `StockRejected` |
| `OrderConfirmed`                  | trừ `on_hand`, ghi `SALE` vào sổ kho | `StockCommitted`                  |
| `OrderExpired` / `OrderCancelled` | nhả hàng đang giữ                    |                                   |

Cần `MERCH_WORKERS_ENABLED=true` và `KAFKA_BROKERS`; tắt thì đơn có merch không chuyển sang chờ thanh toán.
Đơn đã trả tiền mà không có hàng giữ sẽ vào DLQ `booking.orders.dlq`.

## Báo giá nội bộ (V-306)

`POST /v1/internal/quotes` trả giá hiện tại của các SKU cho booking, không giữ hàng. Cần header `X-Internal-Key`
khớp `INTERNAL_API_KEY`. Kong chặn đường dẫn này. Hợp đồng: [merch-quotes.yaml](../../docs/api/internal/merch-quotes.yaml).
