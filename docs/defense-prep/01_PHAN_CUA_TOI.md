# 01 — Phần của tôi (Nguyễn Văn Tuấn) gồm những gì

> Nguồn phân công: bảng "Phân công nhiệm vụ" trang PDF 6–7 (không đánh số bảng; prompt gọi là "Bảng 3.1" nhưng trong bản PDF hiện tại Bảng 3.1 là mã IPN).
> Báo cáo ghi phần của Tuấn: đặt vé (giữ ghế, trạng thái ghế thời gian thực, quét ghế hết hạn, checkout, thanh toán, phòng chờ); thanh toán (VNPay, thanh toán bán lại, hoàn tiền lẻ và theo lô); tài chính (sổ cái, VAT, nhật ký kiểm toán, thống kê cho BTC, tài khoản chi trả); giám sát; AI (gợi ý, chatbot nhiều lượt). Theo prompt ôn tập còn có hạ tầng/monorepo, Kong, Kafka, Redis, `packages/outbox-inbox`.

## 1. Bảng tổng quan

| Phần                  | Mục đích                                                     | Chức năng đã có trong code                                                                                                                                                               | Công nghệ                                                                  | Thư mục, file chính                                                                                                                                                 | Báo cáo liên quan                                                                                                      | Phụ thuộc → / ←                                                                                 | Dễ bị hỏi |
| --------------------- | ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | --------- |
| Hạ tầng, monorepo     | Chạy 10 service + hạ tầng bằng một lệnh; dùng chung thư viện | pnpm workspace, turbo build/test/lint; compose dev/prod; Makefile `up`, `verify`, `seed-demo`                                                                                            | pnpm 9, Turborepo 2, Docker Compose, Postgres 16, Redis 7.4, Kafka 3.8     | `pnpm-workspace.yaml`, `turbo.json`, `Makefile`, `infra/compose/*.yml`, `infra/postgres/init/`                                                                      | 3.1.1–3.1.2 (tr. 55–56); Hình 2.22 (tr. 51)                                                                            | mọi service ←                                                                                   | ★★        |
| Kong                  | Cửa vào duy nhất                                             | Định tuyến `/api/<svc>` → cổng 3001–3010, rate limit theo IP, correlation-id, CORS, chặn `/metrics`, `/internal`, docs AI                                                                | Kong 3.8 DB-less                                                           | `infra/kong/kong.yml` (dev), `kong.demo.yml`, `kong.prod.yml`                                                                                                       | 1.4.1 (tr. 19–20); Hình 1.2 L1; 2.6.1                                                                                  | ← web, staff-pwa                                                                                | ★★★       |
| Kafka                 | Xương sống sự kiện                                           | 7 topic + 7 DLQ; KRaft 1 broker; script tạo topic                                                                                                                                        | kafkajs 2.2.4                                                              | `infra/kafka/create-topics.sh`, `packages/event-contracts/src/topics.ts`                                                                                            | 1.3.3, 1.4.3 (tr. 12, 21); Hình 1.3                                                                                    | mọi service                                                                                     | ★★★       |
| Redis                 | Giữ ghế, phòng chờ, realtime                                 | 9 script Lua; hash tag `{evt:ID}`; pub/sub `delta:{evt}`; sorted set phòng chờ                                                                                                           | Redis 7.4, ioredis                                                         | `services/booking/src/**/lua/*.lua`                                                                                                                                 | 1.4.2, Bảng 1.8 (tr. 20–21); Hình 1.7                                                                                  | ← booking                                                                                       | ★★★       |
| Observability         | Tìm nguyên nhân sự cố                                        | Histogram RED, metric nghiệp vụ, pino JSON + request_id/trace_id, OTel HTTP + nối trace qua Kafka, 5 dashboard                                                                           | prom-client, pino, OpenTelemetry, Prometheus, Loki, Alloy, Jaeger, Grafana | `packages/common/src/http-metrics.ts`, `logger.ts`, `services/*/src/telemetry.ts`, `infra/prometheus`, `infra/grafana`, `infra/alloy`, `infra/loki`, `infra/jaeger` | 1.3.7, 2.6.3, 3.4 (tr. 18–19, 52–53, 62–63); Hình 1.6, 2.24, 3.3, 3.14; Bảng 3.2                                       | ← mọi service                                                                                   | ★★        |
| booking-service       | Bán vé không trùng ghế dưới tải cao                          | Phòng chờ + admission token; giữ ghế Lua; SSE sơ đồ ghế; checkout có Idempotency-Key; máy trạng thái đơn; quét đơn hết hạn; dựng lại Redis lúc khởi động; vé GA bằng UPDATE có điều kiện | NestJS, `pg`, ioredis, Lua, SSE                                            | `services/booking/src/{queue,seat-hold,seat-status,checkout,orders,messaging,rehydrate}`                                                                            | UC-07, UC-08 (Bảng 2.5, 2.6); Hình 1.7, 2.3, 2.4, 2.9, 2.12, 2.14, 2.15, 2.20, 3.1; Bảng 2.13, 2.14, 2.19; 3.2.1–3.2.2 | → Redis, event (giá ghế), merch (quote); ← payment, merch, event, ticket, finance, ai qua Kafka | ★★★       |
| payment-service       | Thu tiền an toàn                                             | Tạo URL VNPay ký HMAC-SHA512; IPN với 6 mã; cổng giả (mock) mô phỏng VNPay; hoàn tiền lẻ, theo lô khi hủy sự kiện; đối soát querydr; thanh toán đơn bán lại                              | NestJS, `pg`, crypto                                                       | `services/payment/src/modules/{payments,refunds,reconciliation,mock-gateway}`                                                                                       | UC-08 bước 5–7; 3.2.3 (tr. 57–58); Bảng 2.15, 3.1                                                                      | ← booking, resale, event; → booking, ticket, finance, resale, notification                      | ★★★       |
| finance-service       | Ghi sổ, chi trả, kiểm toán                                   | Sổ cái kép (trigger kiểm Nợ = Có lúc COMMIT); VAT tách vé/vật phẩm; phí nền tảng 5%; chi trả BTC (duyệt tay); payout người bán lại; audit chuỗi băm SHA-256; thu gom DLQ                 | NestJS, Prisma, `pg`                                                       | `services/finance/src/{messaging,modules/*}`                                                                                                                        | 1.2.4 (Bảng 1.3); Bảng 2.19 dòng audit; UC-15; FR-FIN                                                                  | ← mọi topic                                                                                     | ★★        |
| ai-service            | Gợi ý và trợ lý                                              | Gợi ý lai tính sẵn 600 s; gợi ý cá nhân; tìm kiếm NNTN; RAG lai pgvector + tsvector + RRF; guardrail; 2 công cụ chỉ đọc                                                                  | NestJS, `pg`, pgvector, Gemini (`@google/genai`), Mock                     | `services/ai/src/modules/{recommend,kb,chat,search,guardrail,ingest}`                                                                                               | 1.3.5–1.3.6; 2.6.2; 3.3; 3.6; UC-06, UC-16; Hình 1.5, 2.7, 2.23; Bảng 3.3–3.5                                          | ← event, booking (Kafka); → catalog qua Kong                                                    | ★★★       |
| packages/outbox-inbox | Không mất, không trùng sự kiện                               | `OutboxService.add`, `OutboxRelay` (SKIP LOCKED), `createInboxConsumer` (processed_events cùng transaction, retry, DLQ), lan truyền traceparent                                          | kafkajs, `pg`, OpenTelemetry API                                           | `packages/outbox-inbox/src/*`                                                                                                                                       | 1.3.3, 3.2.2 (tr. 56–57); Hình 1.3                                                                                     | ← mọi service                                                                                   | ★★★       |

## 2. Sơ đồ toàn hệ thống (tô đậm phần của Tuấn)

```mermaid
flowchart TB
  Web[React SPA apps/web] -->|HTTPS| Kong
  Staff[Staff PWA] -->|HTTPS| Kong
  Kong[[Kong DB-less :8000]]:::mine
  Kong --> ID[identity 3001]
  Kong --> EV[event 3002]
  Kong --> BK[booking 3003]:::mine
  Kong --> PM[payment 3004]:::mine
  Kong --> TK[ticket 3005]
  Kong --> RS[resale 3006]
  Kong --> MC[merch 3007]
  Kong --> NT[notification 3008]
  Kong --> FN[finance 3009]:::mine
  Kong --> AI[ai 3010]:::mine
  BK <--> RD[(Redis 7.4)]:::mine
  subgraph K[Kafka KRaft]:::mine
    T1[booking.orders]
    T2[payment.events]
    T3[event.lifecycle]
    T4[merch.stock]
    T5[ticket.events]
    T6[resale.events]
    T7[audit.events]
  end
  BK -- outbox --> T1
  PM -- outbox --> T2
  EV -- outbox --> T3
  MC -- outbox --> T4
  TK -- outbox --> T5
  RS -- outbox --> T6
  VNP[VNPay / cổng giả] -- IPN --> PM
  AI --> GEM[Gemini API]
  OBS[Prometheus · Loki · Alloy · Jaeger · Grafana]:::mine
  classDef mine fill:#ffe08a,stroke:#b8860b,stroke-width:3px
```

## 3. Endpoint REST của các service tôi làm

Tiền tố `/v1` (trừ `/health/*`, `/metrics`). Guard JWT toàn cục mặc định từ chối, mở bằng `@Public()` (`packages/auth-guard/src/auth.module.ts:10-18`). Qua Kong thì thêm `/api/<svc>` phía trước (ví dụ `/api/booking/v1/holds`).

### 3.1. booking (`services/booking/src/`)

| Method | Path                       | Guard                                                                                       | Handler                                       | Mô tả                                                |
| ------ | -------------------------- | ------------------------------------------------------------------------------------------- | --------------------------------------------- | ---------------------------------------------------- |
| POST   | /v1/queue/join             | JWT                                                                                         | `queue/queue.controller.ts:42-62`             | Vào phòng chờ                                        |
| GET    | /v1/queue/status?event_id  | JWT                                                                                         | `queue/queue.controller.ts:63-77`             | SSE vị trí mỗi 1 s, tới lượt thì trả admission token |
| POST   | /v1/holds                  | JWT + AdmissionGuard                                                                        | `seat-hold/seat-hold.controller.ts:59-89`     | Giữ nguyên tử N ghế (gọi lại = gia hạn)              |
| GET    | /v1/holds?event_id         | JWT                                                                                         | `seat-hold.controller.ts:91-102`              | Ghế đang giữ                                         |
| DELETE | /v1/holds                  | JWT                                                                                         | `seat-hold.controller.ts:104-116`             | Nhả ghế                                              |
| GET    | /v1/events/:id/seat-status | JWT                                                                                         | `seat-status/seat-status.controller.ts:39-49` | Snapshot ghế                                         |
| GET    | /v1/events/:id/seat-stream | JWT + AdmissionGuard                                                                        | `seat-status.controller.ts:50-71`             | SSE snapshot + delta gom 500 ms                      |
| POST   | /v1/checkout               | JWT + AdmissionGuard + `Idempotency-Key`                                                    | `checkout/checkout.controller.ts:23-67`       | Tạo đơn                                              |
| GET    | /v1/orders/:orderId        | JWT (chỉ chủ đơn: `WHERE id=$1 AND user_id=$2`, đơn của người khác trả 404 ORDER_NOT_FOUND) | `orders/order-read.ts:27-41, 66-77`           | Đọc đơn                                              |

Không có endpoint hủy đơn phía người dùng (⚠️ KHÔNG TÌM THẤY TRONG CODE, xem 08).

### 3.2. payment (`services/payment/src/`)

| Method   | Path                                                                        | Guard                                 | Handler                                                       | Mô tả                                                             |
| -------- | --------------------------------------------------------------------------- | ------------------------------------- | ------------------------------------------------------------- | ----------------------------------------------------------------- |
| POST     | /v1/payments                                                                | JWT + kiểm chủ đơn, `Idempotency-Key` | `modules/payments/payment.controller.ts:95-152`               | Tạo/phát lại URL thanh toán cho `order_id` hoặc `resale_order_id` |
| GET      | /v1/payments/vnpay/ipn                                                      | Public                                | `payment.controller.ts:153-160`                               | IPN                                                               |
| GET      | /v1/payments/vnpay/return                                                   | Public                                | `payment.controller.ts:161-171`                               | Return URL (chỉ hiển thị)                                         |
| POST     | /v1/admin/refunds                                                           | ADMIN                                 | `modules/refunds/refund.controller.ts:117-128`                | Hoàn toàn phần 1 đơn                                              |
| POST     | /v1/admin/refund-batches                                                    | ADMIN                                 | `refund.controller.ts:129-142`                                | Hoàn theo lô một sự kiện                                          |
| GET      | /v1/admin/refund-batches/:id                                                | ADMIN                                 | `refund.controller.ts:143-161`                                | Tiến độ lô                                                        |
| GET      | /v1/admin/refunds; POST /v1/admin/refunds/:id/retry                         | ADMIN                                 | `refund.controller.ts:162-200` (retry ở dòng 187)             | Danh sách, thử lại NEEDS_MANUAL                                   |
| GET/POST | /v1/admin/payment-reconciliation/runs, /run, /runs/:id/discrepancies        | ADMIN                                 | `modules/reconciliation/reconciliation.controller.ts:104-142` | Đối soát                                                          |
| GET/POST | /v1/mock-gateway/paymentv2/vpcpay.html, /decide                             | Public                                | `modules/mock-gateway/mock-gateway.controller.ts:11-29`       | Trang thanh toán giả                                              |
| GET      | /v1/gateway-info                                                            | Public                                | `mock-gateway/demo.controller.ts:47-60`                       | Cho web biết bật cổng giả/công cụ demo hay không                  |
| *        | /v1/demo/payments, /decide, /ipn, /age, gateway-settings, settlement-report | ADMIN + `DEMO_TOOLS_ENABLED`          | `demo.controller.ts:70-250`                                   | Công cụ demo luồng tiền (ADR-0035)                                |

### 3.3. finance (`services/finance/src/`)

- `services/finance/src/modules/finance.controller.ts`: thống kê BTC `GET /v1/organizer/events/:id/stats` (49), `daily-sales` (58), `orders` (70); `GET /v1/admin/audit/verify` (87), `GET /v1/admin/audit` (95); DLQ `GET /v1/admin/dlq` (113), `POST .../replay` (129), `POST .../discard` (143).
- `services/finance/src/modules/payout-treasury.controller.ts:75-690`: tài khoản chi trả, payout (approve/pay ở dòng 663), clawback, trial-balance, sổ cái, settlement.
- `services/finance/src/modules/resale-payouts/resale-payouts.controller.ts:64-330`: payout người bán lại (pay ở dòng 316).

### 3.4. ai (`services/ai/src/modules/`)

| Method | Path                                                                          | Guard                 | Handler                                         |
| ------ | ----------------------------------------------------------------------------- | --------------------- | ----------------------------------------------- |
| GET    | /v1/recommendations/similar, /trending, /merch; /v1/categories[/:slug/events] | Public                | `recommend/recommend.controller.ts:160-203`     |
| GET    | /v1/recommendations/me                                                        | JWT                   | `recommend.controller.ts:225-257`               |
| POST   | /v1/interactions                                                              | Public (JWT tùy chọn) | `interactions/interactions.controller.ts:56-64` |
| POST   | /v1/chat; PUT /v1/chat/messages/:id/feedback                                  | Public (JWT tùy chọn) | `chat/chat.controller.ts:168-203`               |
| POST   | /v1/search/parse                                                              | Public                | `search/search.controller.ts:112-131`           |
| POST   | /v1/organizer/description-draft                                               | ORGANIZER, ADMIN      | `organizer/organizer-ai.controller.ts:92-100`   |
| CRUD   | /v1/admin/kb/documents, POST /v1/admin/kb/reindex                             | ADMIN                 | `kb/kb-admin.controller.ts:209-266`             |

## 4. Sự kiện Kafka phát và nhận

| Service | Phát (qua Outbox)                                                                                                                                   | Nhận (group)                                                                                                                                                                                                                                                                                             |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| booking | `booking.orders`: OrderCreated, OrderAwaitingPayment, OrderConfirmed, OrderExpired, OrderCancelled(LATE_PAYMENT / STOCK_REJECTED / EVENT_CANCELLED) | event.lifecycle (booking-event-lifecycle, booking-event-cancel-orders-t401); merch.stock (booking-checkout-stock); payment.events (booking-payment-saga: PaymentSucceeded → xác nhận; PaymentFailed chỉ ghi Inbox; RefundCompleted → REFUNDED, `services/booking/src/messaging/payment.handler.ts:5-26`) |
| payment | `payment.events`: PaymentSucceeded, PaymentFailed, RefundCompleted, ResaleRefundCompleted; `audit.events`: AuditRecorded                            | `services/payment/src/messaging/payment-worker.ts:51-70`: booking.orders + resale.events (payment-payables: OrderAwaitingPayment, ResaleOrderAwaitingPayment); booking.orders + event.lifecycle + resale.events (payment-refunds: OrderCancelled LATE_PAYMENT, EventCancelled, ResaleRefundRequested)    |
| finance | `payment.events`: OrganizerPayoutStatusChanged, OrganizerClawbackCreated; `resale.events`: ResalePayout*; `audit.events`                            | `services/finance/src/messaging/finance-worker.ts:66-97`: finance-v1: event.lifecycle, booking.orders, payment.events, audit.events, resale.events; finance-dlq-v1: mọi `*.dlq`                                                                                                                          |
| ai      | không phát sự kiện nghiệp vụ                                                                                                                        | ai-event-lifecycle, ai-booking-orders (OrderConfirmed) — `services/ai/src/modules/ingest/ingest.service.ts:22-23, 72-82`                                                                                                                                                                                 |

Chi tiết: file 13.

## 5. Job nền

Xem `_inventory.md` mục B.6. Quan trọng nhất: AdmissionWorker 1 s, OrderSagaWorker 1 s, flush SSE 500 ms, outbox relay 200 ms, RecommenderScheduler 600 s, reconciliation 300 s (mặc định tắt).

## 6. Phần giáp ranh với Sơn và Vũ

| Chỗ nối                         | Bên tôi                                                                | Bên kia                                                                | Cơ chế                                                                                                  |
| ------------------------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Thông tin sự kiện, giá, đợt bán | booking lưu `event_snapshots`                                          | event-service (Sơn) phát `EventApproved` lúc **publish**               | Kafka `event.lifecycle`                                                                                 |
| Giá theo từng ghế               | booking `SeatPricingWorker`                                            | event `GET /v1/internal/events/:id/seat-classes`                       | REST nội bộ + `X-Internal-Key` (`services/booking/src/seat-pricing/event-seat-classes.client.ts:25-34`) |
| Phát vé                         | booking phát `OrderConfirmed`                                          | ticket-service (Sơn) phát vé khi nhận `OrderConfirmed`                 | Kafka `booking.orders`                                                                                  |
| Thu hồi vé khi hoàn tiền        | payment phát `RefundCompleted`                                         | ticket thu hồi vé                                                      | Kafka `payment.events`                                                                                  |
| Bán lại                         | payment thu tiền đơn RESALE; finance ghi sổ khi `ResaleEscrowReleased` | resale (Sơn) phát `ResaleOrderAwaitingPayment`, `ResaleEscrowReleased` | Kafka                                                                                                   |
| Chặn hoàn vé đã bán lại         | payment `resale-guard`                                                 | ticket `GET /v1/internal/orders/:id/resale-state`                      | REST nội bộ (`services/payment/src/modules/refunds/resale-guard.ts:31-38`)                              |
| JWT                             | auth-guard (dùng chung)                                                | identity (Sơn) cấp RS256 + JWKS                                        | HTTP JWKS                                                                                               |
| Vật phẩm                        | booking gọi quote + nghe `merch.stock`                                 | merch (Vũ) giữ/chốt/trả kho                                            | REST `POST /v1/internal/quotes` + Kafka                                                                 |
| Giao diện                       | API + SSE                                                              | web, staff-pwa (Vũ)                                                    | HTTP qua Kong                                                                                           |

## 7. Công nghệ tôi cần học (liên kết sang 02)

- Bắt buộc: A (NestJS, transaction), B (toàn bộ), C (idempotency, at-least-once, dual-write), D (DB-per-service, orchestration), F (Redis, Lua, Little), G (Kafka, Saga, Outbox, Inbox), H (IPN, HMAC, bút toán kép), I (Kong, ranh giới header), J (RED, p95, trace), K (TF-IDF, cosine, RRF, RAG, guardrail), L (đọc biểu đồ).
- Nên biết: E (JWT/JWKS, AES-GCM) để trả lời phần giáp ranh với Sơn.
