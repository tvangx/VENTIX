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

## Nhận merch tại quầy

Mỗi đơn đã thanh toán có merch được cấp một mã nhận hàng (QR `VENTIX-MERCH:<mã>`), xem [ADR-0038](../../docs/adr/0038-merch-pickup-code.md).

- Consumer `merch-pickup-v1` tạo mã khi có `OrderConfirmed` (`booking.orders`) và hủy mã khi có `RefundCompleted` (`payment.events`).
- Khách: `GET /v1/pickups?order_id=` trả đơn merch của chính mình kèm mã.
- Quầy (role `ORGANIZER` hoặc `STAFF`): `POST /v1/pickup-desk/lookup` xem các món, `POST /v1/pickup-desk/hand-over` (kèm `Idempotency-Key`) đánh dấu đã phát cả đơn, chỉ thành công một lần.
- `STAFF` chỉ phát được đơn của sự kiện mình được phân công cổng. Merch hỏi ticket-service (`TICKET_INTERNAL_URL`); không hỏi được thì trả 503.

## Báo giá nội bộ (V-306)

`POST /v1/internal/quotes` trả giá hiện tại của các SKU cho booking, không giữ hàng. Cần header `X-Internal-Key`
khớp `INTERNAL_API_KEY`. Kong chặn đường dẫn này. Hợp đồng: [merch-quotes.yaml](../../docs/api/internal/merch-quotes.yaml).

## Merch mẫu cho sự kiện T-209

Nạp 3 sản phẩm mẫu (áo thun 4 size, poster A3, túi tote) cho mỗi sự kiện mẫu của T-209: 62 sự kiện, 186 sản phẩm, 372 SKU, kèm tồn kho và sổ kho `INITIAL`. Tên địa điểm lấy từ Wikidata (CC0); sản phẩm, giá (90.000–250.000 đ) và tồn kho là dữ liệu trình diễn, mô tả ghi "Hàng mẫu ... không phải hàng thật". Không có nguồn dữ liệu merch mở đủ sạch nên không dùng dữ liệu cào.

```sh
make seed-real   # local: gồm cả địa điểm, banner và merch
# hoặc riêng merch (không có --apply là dry-run):
docker compose exec merch node services/merch/dist/tools/import-sample-merch-cli.js --apply
# gắn ảnh cho merch mẫu còn thiếu ảnh (cần MINIO_* và bucket merch-images):
docker compose exec merch node services/merch/dist/tools/import-sample-images-cli.js --apply
```

Ảnh nằm trong `assets/sample-images/` (nguồn và giấy phép: README trong thư mục đó), là ảnh minh họa theo loại sản phẩm; mỗi sự kiện lấy một ảnh xoay vòng. Công cụ ảnh chỉ ghi khi `image_key` còn trống nên không đè ảnh Organizer đã tải.

Công cụ dùng ID cố định theo mã Wikidata của địa điểm; sản phẩm đã có thì bỏ qua cả SKU/tồn kho, nên chạy lại không đổi dữ liệu. Merch không đọc DB của Event: danh sách `eventId` nằm trong `src/tools/sample-merch.data.ts` (sinh từ cùng công thức `stableId("event", qid)` của Event; test kiểm tra khớp). Cần import sự kiện (Event) trước để merch hiện ra theo sự kiện.
