# 34 — Bản đồ file code phần của Tuấn (dùng khi phản biện)

> Cách dùng: demo tới đâu, cô hỏi tới đâu → tìm dòng tương ứng → Ctrl+P gõ tên file → Ctrl+G nhảy dòng.
> ⭐ = file nên mở sẵn tab. Số dòng kiểm ngày 21/12 (commit `860bead`); nếu có commit mới, kiểm lại.

## Bảng tra nhanh theo câu hỏi của cô

| Cô hỏi                            | Mở                                                                                       |
| --------------------------------- | ---------------------------------------------------------------------------------------- |
| "Giữ ghế chống tranh chấp ở đâu?" | ⭐ `services/booking/src/seat-hold/lua/hold_seats.lua`                                   |
| "Chống bán trùng ở DB?"           | ⭐ `services/booking/prisma/migrations/20261028152531_booking_schema/migration.sql:151`  |
| "Phòng chờ?"                      | `services/booking/src/queue/lua/queue.lua`, `queue.service.ts`                           |
| "Tạo đơn?"                        | ⭐ `services/booking/src/checkout/checkout.service.ts`                                   |
| "Saga / máy trạng thái?"          | ⭐ `services/booking/src/orders/order-state.ts`, `order-saga.ts`                         |
| "Outbox / Inbox?"                 | ⭐ `packages/outbox-inbox/src/outbox-service.ts`, `outbox-relay.ts`, `inbox-consumer.ts` |
| "IPN VNPay?"                      | ⭐ `services/payment/src/modules/payments/payment.service.ts`, `vnpay-adapter.ts`        |
| "Sổ cái / chia tiền?"             | ⭐ `services/finance/src/messaging/finance.handler.ts`, `modules/ledger/*`               |
| "Gợi ý AI?"                       | ⭐ `services/ai/src/modules/recommend/scoring.ts`                                        |
| "Chatbot?"                        | ⭐ `services/ai/src/modules/chat/chat.service.ts`                                        |
| "Kong?"                           | `infra/kong/kong.yml`                                                                    |
| "Log / metric / trace?"           | `packages/common/src/logger.ts`, `http-metrics.ts`, `services/*/src/telemetry.ts`        |

---

## 1. Hạ tầng, monorepo (`infra/`, gốc repo)

| File                                         | Làm gì                                                                                                                   |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `Makefile`                                   | `make up / seed / seed-demo / psql s=… / redis-cli / tools / obs-up`                                                     |
| `pnpm-workspace.yaml`, `turbo.json`          | Monorepo pnpm + Turborepo                                                                                                |
| `infra/compose/docker-compose.yml`           | Hạ tầng: Postgres (dòng 8), postgres-ai pgvector (38), Redis (63), Kafka KRaft (87), MinIO, Mailpit, Kong, Adminer (228) |
| `infra/compose/docker-compose.dev-apps.yml`  | 10 service + web; biến môi trường từng service (payment ~140-165); stack giám sát (353-433)                              |
| `infra/compose/docker-compose.prod.yml`      | Production: **5 cụm Postgres** (31-92)                                                                                   |
| `infra/compose/docker-compose.tunnel.yml`    | Cloudflare tunnel cho demo, IP thật                                                                                      |
| `infra/postgres/init/01-create-databases.sh` | Tạo DB + **user riêng cho từng service**, REVOKE PUBLIC (database-per-service)                                           |
| `infra/kafka/create-topics.sh`               | Tạo 7 topic, partition, RF=1, retention 7 ngày                                                                           |
| `scripts/verify-infra.sh`                    | `make verify`                                                                                                            |

## 2. Kong (`infra/kong/`)

| File                | Làm gì                                                                                                                                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| ⭐ `kong.yml`       | Cấu hình dev: correlation-id + CORS (15-27), **chặn `/internal`, `/metrics`** (31-72), body 2 MB (80-85), rate limit toàn cục 1200 (94), **holds 60 / checkout 20 / queue 30** (104-125), AI (169-200) |
| `kong.demo.yml`     | Bản demo qua tunnel (origin domain, identity 120)                                                                                                                                                      |
| `kong.loadtest.yml` | Nới rate limit khi load test (`make kong-loadtest`)                                                                                                                                                    |
| `kong.prod.yml`     | Bản production                                                                                                                                                                                         |

## 3. Thư viện dùng chung (`packages/`)

**`packages/outbox-inbox/src/`**: Outbox, Inbox

| File                             | Làm gì                                                                                                                                                                    |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ⭐ `outbox-service.ts`           | `add()`: INSERT thư vào `outbox_events` **trong transaction của nghiệp vụ** (18-38)                                                                                       |
| ⭐ `outbox-relay.ts`             | Relay: `start()` (67), vòng lặp `run()` 200 ms (169), `tick()` SELECT … SKIP LOCKED → gửi Kafka → UPDATE `published_at` (89-162); producer idempotent, maxInFlight 1 (58) |
| ⭐ `inbox-consumer.ts`           | Consumer: INSERT `processed_events` ON CONFLICT → xử lý trong cùng transaction (128-136); retry + backoff; DLQ (140-147)                                                  |
| `backoff.ts`                     | Backoff lũy thừa + jitter                                                                                                                                                 |
| `trace-context.ts`               | Truyền trace OTel qua header Kafka                                                                                                                                        |
| `database.ts`, `sql-executor.ts` | Bọc transaction `pg`                                                                                                                                                      |
| `metrics.ts`                     | Metric relay/inbox                                                                                                                                                        |

**`packages/event-contracts/src/`**: hợp đồng sự kiện

| File           | Làm gì                                                                                                       |
| -------------- | ------------------------------------------------------------------------------------------------------------ |
| ⭐ `topics.ts` | 7 topic + **key** của từng topic (2-8)                                                                       |
| `events.ts`    | Schema zod cho mọi sự kiện (OrderCreated, PaymentSucceeded…); `topicOf` (sự kiện → topic)                    |
| `envelope.ts`  | Phong bì message: `message_id`, `type`, `trace_id`, `tenant_id`… (vì sao đổi `event_id` → `message_id`: 4-8) |

**`packages/auth-guard/src/`**: xác thực JWT ở từng service

| File                 | Làm gì                                                         |
| -------------------- | -------------------------------------------------------------- |
| ⭐ `jwt-verifier.ts` | Kiểm JWT **RS256** bằng JWKS của identity, cache 600 s (12-56) |
| `guards.ts`          | Guard Nest: kiểm token, vai trò                                |
| `decorators.ts`      | `@Public()`, `@Roles()`, `@CurrentUser()`                      |

**`packages/common/src/`**

| File                                             | Làm gì                                                         |
| ------------------------------------------------ | -------------------------------------------------------------- |
| ⭐ `logger.ts`                                   | pino JSON; che token/mật khẩu; tự gắn `request_id`, `trace_id` |
| ⭐ `http-metrics.ts`                             | Histogram RED `http_server_request_duration_seconds` (26-60)   |
| `request-id.middleware.ts`, `request-context.ts` | Sinh và lưu request_id                                         |
| `problem.ts`                                     | Lỗi chuẩn `application/problem+json`                           |
| `env.ts`                                         | Đọc và kiểm biến môi trường bằng zod                           |

## 4. Booking (`services/booking/src/`)

**Phòng chờ — `queue/`**

| File                          | Làm gì                                                               |
| ----------------------------- | -------------------------------------------------------------------- |
| ⭐ `lua/queue.lua`            | Lua: join (INCR + ZADD NX, 50-58), cấp quyền theo admit_rate (17-39) |
| `queue.controller.ts`         | `POST /v1/queue/join` (42), `GET /v1/queue/status` SSE (63)          |
| `queue.service.ts`            | Logic join/status, `authorize` (107-128)                             |
| `admission-worker.service.ts` | Worker **mỗi 1 s** cấp quyền vào (29-49)                             |
| `admission-token.ts`          | Ký/kiểm admission token HS256 300–600 s (17-47)                      |
| `admission.guard.ts`          | Chặn `POST /holds` nếu không có token khi đợt bán bật hàng đợi       |
| `sale-phase.ts`               | Đọc đợt bán, admit_rate                                              |
| `queue-redis.ts`              | Nạp script Lua, gọi Redis                                            |

**Giữ ghế — `seat-hold/`**

| File                           | Làm gì                                                                                                               |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| ⭐ `lua/hold_seats.lua`        | **Giữ ghế nguyên tử**: kiểm mọi ghế (24-29) → đếm giới hạn (31-44) → SET EX 600 + SADD + ZADD (47-53) → PUBLISH (54) |
| `lua/release_seats.lua`        | Nhả ghế (`DELETE /holds`)                                                                                            |
| `lua/saga_seats.lua`           | SELL (ghế → 'S') / RELEASE có fence marker, do Saga gọi                                                              |
| `lua/read_hold.lua`            | Đọc ghế đang giữ                                                                                                     |
| ⭐ `seat-hold.service.ts`      | Gọi Lua, đổi kết quả thành 201 / **409 SEAT_UNAVAILABLE** / 422 HOLD_LIMIT_EXCEEDED (81-95); Redis lỗi → 503 (36-46) |
| `seat-hold.controller.ts`      | `POST /v1/holds` (59), `GET` (91), `DELETE` (104)                                                                    |
| `event-snapshot.repository.ts` | Đọc bản sao sự kiện (event_snapshots)                                                                                |
| `seat-hold-redis.ts`           | Key `seat:{evt:E}:…`, nạp Lua                                                                                        |

**Sơ đồ ghế realtime — `seat-status/`**

| File                                           | Làm gì                                                        |
| ---------------------------------------------- | ------------------------------------------------------------- |
| `seat-status.controller.ts`                    | `GET /v1/events/:id/seat-status` (39), `seat-stream` SSE (50) |
| `seat-status.service.ts`                       | psubscribe Redis, gom lô 500 ms, heartbeat 15 s, sweep 1 s    |
| `lua/sweep_seats.lua`, `lua/seat_snapshot.lua` | Dọn ghế hết hạn; chụp trạng thái ghế                          |

**Đặt đơn — `checkout/`**

| File                            | Làm gì                                                                                                                                                                            |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ⭐ `checkout.service.ts`        | Idempotency-Key (72-82), khóa (event, user) (84), snapshot giá, quote merch, `checkoutHold` Redis (152-170), **bắt `uq_seat_active` → 409** (193-200), tạo đơn + outbox (226-258) |
| `checkout.repository.ts`        | INSERT orders + order_items + **seat_allocations HELD** (83-115); `reserveGa` vé không số ghế (116-125)                                                                           |
| `lua/checkout_hold.lua`         | Kéo TTL ghế tới hạn thanh toán, marker `checkout:` (9-29)                                                                                                                         |
| `checkout.controller.ts`        | `POST /v1/checkout`                                                                                                                                                               |
| `clients/merch-quote.client.ts` | Gọi merch lấy giá, **circuit breaker** (44)                                                                                                                                       |

**Đơn và Saga — `orders/`**

| File                           | Làm gì                                                                                                                                                                                                      |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ⭐ `order-state.ts`            | **Máy trạng thái**: bảng chuyển hợp lệ (4-13), `transition()` UPDATE có điều kiện version (16-36)                                                                                                           |
| ⭐ `order-saga.ts`             | `confirmPayment` (32-100): lệch tiền → DLQ; **tiền về muộn → REFUND_REQUIRED** (46-61); HELD→SOLD, CONFIRMED, outbox OrderConfirmed (63-100). `releaseOrderStock` (102-119). `sweepExpiredOrders` (121-145) |
| `order-saga-worker.service.ts` | Worker 1 s: chạy sweeper + `order_saga_work` (thao tác Redis sau commit)                                                                                                                                    |
| `order-read.ts`                | `GET /v1/orders/:id`, lọc `user_id` chống IDOR (27-41, 66-77)                                                                                                                                               |

**Nhận sự kiện — `messaging/`**

| File                            | Làm gì                                                                                       |
| ------------------------------- | -------------------------------------------------------------------------------------------- |
| ⭐ `event-lifecycle.service.ts` | Khởi tạo **4 consumer group** (46-92) + **bật relay outbox** (109-110)                       |
| `payment.handler.ts`            | PaymentSucceeded → `confirmPayment`; PaymentFailed chỉ ghi inbox; RefundCompleted → REFUNDED |
| `stock.handler.ts`              | StockReserved → AWAITING_PAYMENT (39); StockRejected → CANCELLED (58-64)                     |
| `event-lifecycle.handler.ts`    | EventApproved → lưu snapshot; EventCancelled → hủy đơn (82-105)                              |

**Khác**

| File                                                             | Làm gì                                                                                                             |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `rehydrate/booking-startup.service.ts`                           | Khi khởi động: rehydrate Redis rồi bật Kafka (33-34)                                                               |
| `rehydrate/seat-rehydrate.service.ts` + `lua/rehydrate_seat.lua` | Dựng lại Redis từ DB (SOLD → 'S', HELD → H:user)                                                                   |
| `seat-pricing/*`                                                 | Tải giá từng ghế từ event-service vào `seat_pricing`                                                               |
| `config/env.schema.ts`                                           | Mọi tham số: PAYMENT_WINDOW 900 (30), HOLD_TTL 600 (64), HOLD_MAX 6 (65), ADMISSION 600 (71), MAX_ACTIVE 1000 (72) |
| `metrics/metrics.ts`                                             | Metric nghiệp vụ + endpoint `/metrics` (92-99)                                                                     |
| `telemetry.ts`                                                   | Bật OpenTelemetry                                                                                                  |
| `health/health.controller.ts`                                    | `/health/live`, `/health/ready`                                                                                    |

**Migration:** `services/booking/prisma/migrations/20261028152531_booking_schema/migration.sql`: bảng (5-110), **`uq_seat_active` (151)**, CHECK trạng thái (152-153), outbox/processed_events (161-178).

**Test (chứng minh):** `services/booking/test/concurrency/`

- ⭐ `seat-hold.conc-spec.ts` (100 người / 1 ghế);
- `queue.conc-spec.ts`;
- `checkout.conc-spec.ts` (mất Redis);
- `order-saga.conc-spec.ts`;
- `seat-allocation.conc-spec.ts`;
- `seat-expiry.conc-spec.ts`.

Test tích hợp: `test/integration/order-saga.int-spec.ts` (tiền về muộn), `event-cancel-orders.int-spec.ts`.

## 5. Payment (`services/payment/src/`)

| File                                                     | Làm gì                                                                                                                                                                      |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ⭐ `modules/payments/payment.service.ts`                 | Mã IPN (18-25); `create` tạo URL thanh toán (137-222); ⭐ **`receive` xử lý IPN** (224-268): lock → đã xử lý (02) → sai tiền (04) → ghi SUCCEEDED + outbox PaymentSucceeded |
| ⭐ `modules/payments/vnpay-adapter.ts`                   | Ký **HMAC-SHA512** (72-76), tạo URL (78-98), **kiểm chữ ký `timingSafeEqual`** (104-134), chống SSRF (40-43), querydr (248-252)                                             |
| `modules/payments/payment.repository.ts`                 | `record` giao dịch ON CONFLICT(provider_txn_id) (131-149), `transition` (151-162)                                                                                           |
| `modules/payments/payment.controller.ts`                 | `POST /v1/payments` (95), **`GET vnpay/ipn` (154)**, `vnpay/return` (162)                                                                                                   |
| `modules/payments/payment-adapter.ts`, `mock-adapter.ts` | Giao diện chung VNPay / cổng giả                                                                                                                                            |
| `messaging/payable.handler.ts`                           | OrderAwaitingPayment → tạo payable (5-19)                                                                                                                                   |
| `messaging/payment-worker.ts`                            | Consumer group + relay outbox của payment (51-72)                                                                                                                           |
| `modules/refunds/*`                                      | Hoàn tiền: `refund.handler.ts` (hủy sự kiện → hoàn theo lô 37-60), `refund.repository.ts` (NEEDS_MANUAL 106-112), `resale-guard.ts`, `refund-worker.ts`                     |
| `modules/reconciliation/*`                               | Đối soát querydr định kỳ, xử lý payment quá hạn                                                                                                                             |
| `modules/mock-gateway/*`                                 | **Cổng giả để demo**: `scenarios.ts` (8 kịch bản), `demo.controller.ts` (trang ADMIN "Luồng tiền": gửi lại IPN 191, chọn kịch bản 168)                                      |
| `config/env.schema.ts`                                   | VNPAY_ENABLED (42), CONFIRM_ON_RETURN (57), REFUND (61-63), RECONCILIATION (77-81)                                                                                          |

Migration: `services/payment/prisma/migrations/20261106151305_payment_adapters/migration.sql`: unique `provider_txn_id` (131), `uq_payments_active` (146-147).

## 6. Finance (`services/finance/src/`)

| File                                    | Làm gì                                                                                                     |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| ⭐ `messaging/finance.handler.ts`       | Nhận sự kiện → ghi bút toán: doanh thu (285-308), đảo bút toán khi hoàn tiền (379-396), clawback (470-500) |
| `messaging/finance-worker.ts`           | Consumer group, DLQ `finance-dlq-v1` (66-117)                                                              |
| ⭐ `modules/ledger/ledger.helper.ts`    | Tạo một giao dịch sổ cái (Nợ = Có) (67-119)                                                                |
| ⭐ `modules/ledger/vat.ts`              | Tách VAT từ giá đã gồm VAT (3-17)                                                                          |
| ⭐ `modules/ledger/fee.ts`              | Phí nền tảng 5% (5-100)                                                                                    |
| `modules/payouts/payouts.service.ts`    | Kỳ chi cho BTC: lập (540-600), trừ clawback FIFO (571-596), duyệt, chi                                     |
| `modules/payouts/payout-state.ts`       | Máy trạng thái kỳ chi                                                                                      |
| `modules/resale-payouts/*`              | Chi tiền bán lại cho người bán (164-215)                                                                   |
| `modules/treasury/treasury.service.ts`  | Đối chiếu ngân quỹ                                                                                         |
| ⭐ `modules/audit/audit.service.ts`     | Audit chuỗi băm: ghi (26-72), kiểm (74-100)                                                                |
| `modules/audit/canonical.ts`            | Chuẩn hóa nội dung trước khi băm                                                                           |
| `modules/finance.controller.ts`         | API: dashboard, `admin/audit/verify` (87)…                                                                 |
| `modules/dlq/dlq.service.ts`            | Xem và xử lý lại message lỗi                                                                               |
| `modules/invoices/*`                    | Hóa đơn (adapter giả, chưa tích hợp thật)                                                                  |
| `modules/crypto/bank-account.crypto.ts` | Mã hóa số tài khoản ngân hàng BTC                                                                          |

Migration: `services/finance/prisma/migrations/20261110120315_finance_ledger_audit/migration.sql`: CHECK (264), **append-only** (275-289), **trigger cân đối DEFERRABLE** (291-305), REVOKE (306).

## 7. Giám sát (`infra/`)

| File                                                                                  | Làm gì                                                  |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `prometheus/prometheus.yml`, `targets/apps.json`                                      | Prometheus scrape 15 s; danh sách service               |
| `alloy/config.alloy`                                                                  | Thu log → Loki (2-20); nhận trace OTLP → Jaeger (23-40) |
| `loki/config.yml`                                                                     | Lưu log (retention 7d)                                  |
| `jaeger/config.yml`                                                                   | Lưu trace 168 h                                         |
| `grafana/dashboards/red.json`, `system.json`, `business.json`, `logs.json`, `ai.json` | 5 dashboard (Bảng 3.2)                                  |
| `compose/docker-compose.obs.yml`                                                      | 4 postgres_exporter, kafka/redis exporter (169-195)     |
| `k6/s1-seat-contention.js`                                                            | Load test tranh ghế                                     |
| `scripts/verify-oversell.mjs`                                                         | Kiểm không bán trùng sau load test                      |
| `services/*/src/telemetry.ts`                                                         | Bật OTel mỗi service                                    |

## 8. AI (`services/ai/src/`)

**Gợi ý — `modules/recommend/`**

| File                      | Làm gì                                                                                                                                           |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| ⭐ `scoring.ts`           | Trọng số (16), điểm lai (30), content (43), Ochiai (51), thịnh hành (89), lọc (122), **`computeNeighbors` (147)**, cold start (193), merch (212) |
| `text.ts`                 | Tách token, TF-IDF (31), cosine (55, 63)                                                                                                         |
| `recommend.job.ts`        | Job 10 phút: embed → thể loại → tính → lưu (81-125)                                                                                              |
| `for-you.ts`              | "Dành cho bạn" + câu lý do                                                                                                                       |
| `category.ts`             | Suy luận thể loại                                                                                                                                |
| `recommend.controller.ts` | API: similar, trending, merch, me (168-257)                                                                                                      |
| `eval/*`                  | Đánh giá: `split.ts` (leave-last-out), `metrics.ts` (HR, MRR), `grid.ts` (66 bộ), `uci.ts` (Online Retail II), `synthetic.ts`                    |

**Chatbot RAG — `modules/kb/`, `modules/chat/`, `modules/guardrail/`**

| File                                   | Làm gì                                                                                               |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `kb/chunker.ts`                        | Chia đoạn 1.200 ký tự                                                                                |
| `kb/kb-indexer.ts`, `kb/kb-sources.ts` | Lập chỉ mục: đọc tài liệu → embed → lưu                                                              |
| ⭐ `kb/kb-retriever.ts`                | Tìm lai tsvector + vector, 20 ứng viên mỗi nhánh, hạ cấp (103-167)                                   |
| ⭐ `kb/rrf.ts`                         | RRF k=60                                                                                             |
| `kb/kb.repository.ts`                  | SQL `ts_rank_cd` và `<=>` pgvector (212-238)                                                         |
| ⭐ `chat/chat.service.ts`              | Pipeline: che PII → injection → điều phối (320) → trả lời + hậu kiểm (553-628) → chỉ truy xuất (708) |
| `chat/chat-policy.ts`                  | Ngưỡng từ chối (132-155)                                                                             |
| `chat/chat-prompt.ts`                  | Dựng prompt, `KHONG_CO_THONG_TIN`                                                                    |
| `chat/chat-router.ts`                  | Router ý định (LLM)                                                                                  |
| `chat/personal-tools.ts`               | Tra vé/đơn bằng JWT người hỏi, không qua LLM                                                         |
| `chat/event-context.ts`                | Thông tin sự kiện từ catalog                                                                         |
| `chat/chat.repository.ts`              | Lưu chat 30 ngày                                                                                     |
| `guardrail/pii.ts`                     | Che email, SĐT, CCCD, tên                                                                            |
| `guardrail/injection.ts`               | Chặn prompt injection                                                                                |
| `guardrail/citations.ts`               | Kiểm nhãn `[Sx]`                                                                                     |

**Tìm kiếm, LLM, dữ liệu vào**

| File                                                                  | Làm gì                                                   |
| --------------------------------------------------------------------- | -------------------------------------------------------- |
| `search/search.service.ts`, `search-filters.ts`                       | LLM tách 6 trường lọc, hậu kiểm, fallback từ khóa        |
| `llm/providers/gemini.provider.ts`, `mock.provider.ts`                | Gọi Gemini / mock                                        |
| `llm/resilient-executor.ts`, `circuit-breaker.ts`, `budget-ledger.ts` | Timeout 8 s, retry, ngắt mạch, ngân sách 200k token/ngày |
| `embedding/embedder.ts`                                               | Gọi `gemini-embedding-2` (768 chiều), tự che PII         |
| `ingest/event-lifecycle.handler.ts`, `order-confirmed.handler.ts`     | Nhận sự kiện Kafka → items / interactions                |
| `interactions/*`                                                      | `POST /v1/interactions` (xem/nhấp)                       |
| `src/prompts/*.md`                                                    | Prompt có phiên bản                                      |
| `src/tools/seed-kb.ts`, `rebuild-reco.ts`, `eval-*.ts`                | Lệnh seed / rebuild / đánh giá                           |
| `config/env.schema.ts`                                                | Mọi tham số AI                                           |

Migration: `services/ai/prisma/migrations/20261210090000_ai_foundation/migration.sql`: `vector(768)`, `tsvector`, index HNSW (43-60, 129-139).

## 9. Báo cáo test (khi cô hỏi "số liệu ở đâu")

`docs/test-reports/`:

- `s1-baseline.md` (load test);
- `ai-recommender-eval.md` (Bảng 3.3);
- `ai-rag-eval.md` (Bảng 3.4);
- `ai-search-eval.md` (Bảng 3.5);
- `ai-chat-v2-eval.md`.
