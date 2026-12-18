# 03 — Bản đồ hệ thống

> Cần biết trước: [02 nhóm D](02_NEN_TANG_KIEN_THUC.md) (microservices, DB-per-service), [02 nhóm G](02_NEN_TANG_KIEN_THUC.md) (Kafka, topic, partition, consumer group).
> Phần (a) là nội dung báo cáo, phần (b) là code thực tế. Mọi số liệu đều trích từ code.

## 1. Mười service

Cổng lấy từ `infra/kong/kong.yml:75-165` (Kong ở môi trường dev chuyển tiếp tới `host.docker.internal:<cổng>`).

| Service      | Người làm | Cổng | Database (dev)              | Phát lên topic                                                                                                        | Nhận từ topic (consumer group)                                                                                                               |
| ------------ | --------- | ---- | --------------------------- | --------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| identity     | Sơn       | 3001 | identity_db                 | audit.events (`services/identity/src/modules/audit.ts`)                                                               | —                                                                                                                                            |
| event        | Sơn       | 3002 | event_db                    | event.lifecycle: EventApproved, EventCancelled (`services/event/src/modules/organizer/event-lifecycle.repository.ts`) | —                                                                                                                                            |
| **booking**  | **Tuấn**  | 3003 | booking_db + Redis          | booking.orders                                                                                                        | event.lifecycle, merch.stock, payment.events (4 group, `services/booking/src/messaging/event-lifecycle.service.ts:46-90`)                    |
| **payment**  | **Tuấn**  | 3004 | payment_db                  | payment.events, audit.events                                                                                          | booking.orders, resale.events, event.lifecycle (payment-payables, payment-refunds, `services/payment/src/messaging/payment-worker.ts:51-70`) |
| ticket       | Sơn       | 3005 | ticket_db                   | ticket.events, audit.events                                                                                           | booking.orders, event.lifecycle, payment.events, resale.events (ticket-issuance-v1, ticket-nft-v1)                                           |
| resale       | Sơn       | 3006 | resale_db                   | resale.events, audit.events                                                                                           | ticket.events, payment.events, event.lifecycle (resale-listings-v1)                                                                          |
| merch        | Vũ        | 3007 | merch_db + MinIO            | merch.stock                                                                                                           | booking.orders, payment.events (merch-stock-v1, merch-pickup-v1)                                                                             |
| notification | Vũ        | 3008 | notification_db             | —                                                                                                                     | booking.orders, payment.events, resale.events, ticket.events (notification-v1)                                                               |
| **finance**  | **Tuấn**  | 3009 | finance_db                  | payment.events (Organizer*), resale.events (ResalePayout*), audit.events                                              | 5 topic (finance-v1) + mọi `*.dlq` (finance-dlq-v1) — `services/finance/src/messaging/finance-worker.ts:66-97`                               |
| **ai**       | **Tuấn**  | 3010 | ai_db (pgvector, cụm riêng) | không phát                                                                                                            | event.lifecycle, booking.orders (ai-event-lifecycle, ai-booking-orders — `services/ai/src/modules/ingest/ingest.service.ts:22-23`)           |

Người làm lấy theo bảng phân công ở trang PDF 6–7. Vũ phụ trách giao diện, merch và notification.

## 2. Bảy topic Kafka

Nguồn: `packages/event-contracts/src/topics.ts:2-24` (key, số partition), `infra/kafka/create-topics.sh:9-26` (RF, retention), `packages/event-contracts/src/events.ts:619-655` (loại sự kiện nào vào topic nào).

| Topic                   | Key                                                         | Partition | Retention   | Loại sự kiện                                                                                                                                       | Producer                                   | Consumer                                              |
| ----------------------- | ----------------------------------------------------------- | --------- | ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ----------------------------------------------------- |
| booking.orders          | order_id                                                    | 6         | 7 ngày      | OrderCreated, OrderAwaitingPayment, OrderConfirmed, OrderExpired, OrderCancelled                                                                   | booking                                    | payment, ticket, merch, notification, finance, ai     |
| payment.events          | order_id (riêng ResaleRefundCompleted dùng resale_order_id) | 6         | 7 ngày      | PaymentSucceeded, PaymentFailed, RefundCompleted, ResaleRefundCompleted, OrganizerPayoutStatusChanged, OrganizerClawbackCreated                    | payment; finance (2 loại Organizer*)       | booking, ticket, resale, merch, notification, finance |
| event.lifecycle         | event_id                                                    | 3         | 7 ngày      | EventApproved, EventUpdated, EventCancelled                                                                                                        | event                                      | booking, payment, ticket, resale, finance, ai         |
| merch.stock             | sku_id                                                      | 3         | 7 ngày      | StockReserved, StockRejected, StockCommitted, StockLow                                                                                             | merch                                      | booking                                               |
| ticket.events           | ticket_id                                                   | 3         | 7 ngày      | TicketIssued, TicketTransferred, TicketTransferFailed, TicketRevoked, TicketCheckedIn                                                              | ticket                                     | resale, notification, finance                         |
| resale.events           | listing_id                                                  | 3         | 7 ngày      | ListingCreated, ListingCancelled, ResaleOrderAwaitingPayment, ResaleCompleted, ResaleRefundRequested, ResaleEscrowReleased, ResalePayout* (5 loại) | resale; finance (ResalePayout*)            | payment, ticket, notification, finance                |
| audit.events            | resource_id                                                 | 3         | **30 ngày** | AuditRecorded                                                                                                                                      | identity, payment, ticket, resale, finance | finance                                               |
| `<topic>.dlq` (7 topic) | giữ key gốc                                                 | 1         | 30 ngày     | thông điệp lỗi sau 5 lần thử                                                                                                                       | `createInboxConsumer`                      | finance-dlq-v1                                        |

**Replication factor = 1 cho mọi topic** (`create-topics.sh:11`). Producer dùng acks=-1 và idempotent, nhưng với RF=1 thì khi broker mất đĩa vẫn mất dữ liệu. Xem file 13.

Hai loại sự kiện có trong hợp đồng nhưng không service nào phát: EventUpdated và StockLow (theo khảo sát Giai đoạn 0, ghi ở `_inventory.md` B.3).

Vì sao key là `order_id`? Kafka chỉ bảo đảm thứ tự trong cùng một partition. Cùng key thì vào cùng partition, nên OrderCreated → OrderAwaitingPayment → OrderConfirmed của đơn 450.000đ luôn được consumer đọc đúng thứ tự. Riêng merch.stock dùng key `sku_id` nên StockReserved của cùng một đơn có thể nằm ở nhiều partition (file 13, mục rủi ro).

(a) Báo cáo: 1.4.3, tr. 21 (PDF 39) chỉ nói "đơn hàng và thanh toán được chia thành nhiều phân vùng hơn" và không có bảng topic. Hình 1.3 ghi key = order_id cho payment.events, khớp code.

## 3. Database và các cụm Postgres

### 3.1. Dev (`infra/compose/docker-compose.yml`)

- Cụm `postgres` (PG 16-alpine, dòng 8-9) chứa 10 database `<svc>_db`, mỗi database có role riêng `<svc>_user`, kèm `REVOKE ALL ... FROM PUBLIC` (`infra/postgres/init/01-create-databases.sh:6-29`). Như vậy role của booking không kết nối được vào payment_db: **cách ly bằng quyền, không chỉ bằng quy ước**.
- Cụm `postgres-ai` (image pgvector, dòng 38-50) dành cho ai_db.

### 3.2. Prod (`infra/compose/docker-compose.prod.yml`)

| Cụm               | Database                                                   | Dòng  |
| ----------------- | ---------------------------------------------------------- | ----- |
| postgres (shared) | identity, event, resale, merch, notification, finance, ai* | 31-45 |
| postgres-booking  | booking                                                    | 47-55 |
| postgres-payment  | payment                                                    | 57-65 |
| postgres-ticket   | ticket                                                     | 67-75 |
| postgres-ai       | ai (pgvector), max_connections=50                          | 79-92 |

\* Biến `SERVICE_DATABASES` của cụm shared cũng có `ai`, nhưng ai-service thực tế dùng cụm postgres-ai. Database ai_db trong cụm shared là thừa.

Báo cáo 2.6.3, tr. 53 (PDF 71) ghi "bốn postgres_exporter cho bốn cụm shared, booking, payment, ticket". Điều này khớp `infra/compose/docker-compose.obs.yml:169-195`. Cụm postgres-ai không có exporter. **Vì sao tách booking, payment, ticket ra cụm riêng?** Đây là ba DB nóng nhất lúc mở bán (ghi đơn, IPN, phát vé), tách ra để một DB quá tải không làm chậm các DB khác. Các DB ít tải dùng chung một cụm để tiết kiệm RAM trên 1 máy.

### 3.3. Bảng chính của từng database

So với Bảng 2.12, tr. 45 (PDF 63): báo cáo chỉ liệt kê các bảng tiêu biểu theo từng service. Danh sách đầy đủ phía Tuấn, lấy bằng cách grep `CREATE TABLE` trong toàn bộ `prisma/migrations/*/migration.sql`:

| DB         | Bảng chính                                                                                                                                                                                                                                                                                                                      | Migration                                                                        |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| booking_db | orders, order_items, seat_allocations, ticket_class_stock, event_snapshots, seat_pricing, idempotency_keys, order_saga_work, vouchers, voucher_redemptions (có bảng nhưng checkout trả 422 VOUCHER_NOT_SUPPORTED), outbox_events, processed_events                                                                              | `services/booking/prisma/migrations/20261028152531_booking_schema/migration.sql` |
| payment_db | payments, payment_transactions, payables, refunds, refund_requests, refund_batches, refund_dispatch, refund_events, reconciliation_runs, reconciliation_requests, payment_reconciliation_discrepancies, mock_gateway_* (5 bảng của cổng giả), outbox_events, processed_events                                                   | `services/payment/prisma/migrations/`                                            |
| finance_db | ledger_transactions, ledger_entries, revenue_records, event_sales_stats, event_revenue_stats, invoices, invoice_items, payouts, payout_items, organizer_payout_accounts, organizer_clawbacks, resale_payouts, seller_payout_accounts, provider_settlements, pending_refunds, audit_logs, dead_letters, dlq_replays, … (29 bảng) | `services/finance/prisma/migrations/`                                            |
| ai_db      | items, categories, interactions, item_neighbors, faq_documents, faq_chunks, chat_sessions, chat_messages, llm_usage, eval_cases, outbox_events (không dùng để phát), processed_events                                                                                                                                           | `services/ai/prisma/migrations/`                                                 |

Tên chính xác và ràng buộc của từng bảng: xem file 11 (booking), 14 (payment), 15 (finance), 18–19 (ai).

## 4. Lời gọi REST đồng bộ giữa các service

Nguyên tắc (AGENTS.md luật 4): không đọc DB của service khác. Khi cần dữ liệu ngay thì gọi API nội bộ kèm header `X-Internal-Key`; Kong chặn `/v1/internal` từ bên ngoài (`infra/kong/kong.yml:60-72`).

| Từ → Tới                                        | Endpoint                                               | Mục đích                                                   | Code                                                                                         |
| ----------------------------------------------- | ------------------------------------------------------ | ---------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| booking → merch                                 | POST /v1/internal/quotes                               | Báo giá vật phẩm khi checkout                              | `services/booking/src/clients/merch-quote.client.ts:64`                                      |
| booking → event                                 | GET /v1/internal/events/:id/seat-classes               | Nạp sẵn giá từng ghế (chạy nền, không nằm trên đường nóng) | `services/booking/src/seat-pricing/event-seat-classes.client.ts:34-35`                       |
| finance → event                                 | GET /v1/internal/events/:id/seat-classes               | Phân loại doanh thu theo hạng vé                           | `services/finance/src/messaging/seat-prefetch.ts:44`                                         |
| payment → ticket                                | GET /v1/internal/orders/:id/resale-state               | Không hoàn tiền vé đã bán lại                              | `services/payment/src/modules/refunds/resale-guard.ts:31-34`                                 |
| resale → ticket                                 | POST /v1/internal/tickets/:id/freeze \| unfreeze       | Khóa vé khi đăng bán                                       | `services/resale/src/modules/listings/ticket-freezes.ts:69`                                  |
| resale → ticket                                 | GET /v1/tickets                                        | Danh sách vé của người bán                                 | `services/resale/src/modules/listings/ticket-source.ts:35`                                   |
| merch → event                                   | GET /v1/organizer/events/:id                           | Kiểm tra BTC sở hữu sự kiện                                | `services/merch/src/clients/event-ownership.client.ts:31`                                    |
| merch → ticket                                  | GET /v1/gates/me                                       | Cổng của nhân viên (nhận đồ tại quầy)                      | `services/merch/src/clients/staff-gates.client.ts:41`                                        |
| notification → event, merch                     | GET /v1/events/:id, GET /v1/products                   | Dựng email biên nhận                                       | `services/notification/src/messaging/receipt.ts:111-118`                                     |
| notification → identity                         | GET /v1/auth/me                                        | Lấy email người nhận                                       | `services/notification/src/modules/notifications/notifications.controller.ts:111`            |
| ai → event (qua Kong)                           | GET /api/event/v1/events[/:id]                         | Đồng bộ catalog                                            | `services/ai/src/modules/ingest/catalog-client.ts:98-124`                                    |
| ai → ticket, booking (qua Kong, JWT người dùng) | GET /api/ticket/v1/tickets, /api/booking/v1/orders/:id | Công cụ chỉ đọc của chatbot                                | `services/ai/src/modules/chat/personal-tools.ts:95`                                          |
| (không ai gọi) identity                         | GET /v1/internal/users/:id/kyc                         | "KYC hash for ticket-limit services"                       | `services/identity/src/modules/kyc/kyc.controller.ts:93-118` — **booking không gọi**, xem 08 |

**Câu hỏi đào sâu:** "Gọi đồng bộ booking → merch trong lúc checkout có phá tính độc lập không?" Có, đó là điểm phụ thuộc thời gian chạy. Nếu merch sập thì checkout có vật phẩm sẽ lỗi, nhưng giữ ghế vẫn chạy. Phần giữ kho vật phẩm thực sự lại đi bằng Kafka (OrderCreated → StockReserved/StockRejected). Lời gọi quote chỉ để lấy giá tại thời điểm đặt. Cũng cần lưu ý lời gọi quote hiện nằm bên trong transaction checkout (file 11, rủi ro).

## 5. Thời gian thực

Chỉ có **SSE**, và chỉ trong booking. Không có WebSocket.

| Kênh                   | Endpoint                       | Cơ chế                                                                                      | Code                                                                 |
| ---------------------- | ------------------------------ | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Vị trí trong phòng chờ | GET /v1/queue/status           | SSE, đẩy mỗi 1 s, tới lượt thì gửi admission token                                          | `services/booking/src/queue/queue.controller.ts:63-77`               |
| Sơ đồ ghế              | GET /v1/events/:id/seat-stream | Lua `PUBLISH delta:{evt:E}` → `psubscribe delta:{evt:*}` → gom 500 ms → SSE; heartbeat 15 s | `services/booking/src/seat-status/seat-status.service.ts:57-63, 128` |

(a) Báo cáo nói gom lô 0,5–1 s; (b) code gom 500 ms. Khớp.

## 6. Sơ đồ tổng thể

```mermaid
flowchart LR
  subgraph Client
    W[web :5173]
    S[staff-pwa :5174]
  end
  W & S --> K[Kong :8000<br/>rate limit · CORS · chặn /internal /metrics]
  K --> ID & EV & BK & PM & TK & RS & MC & NT & FN & AI
  BK[booking] -- Lua/pubsub --> R[(Redis noeviction AOF)]
  BK -. REST quote .-> MC[merch]
  BK -. REST seat-classes .-> EV[event]
  PM[payment] -. resale-state .-> TK[ticket]
  RS[resale] -. freeze .-> TK
  BK & PM & EV & MC & TK & RS & FN -- outbox relay --> KF{{Kafka 7 topic + 7 DLQ}}
  KF -- inbox --> BK & PM & TK & RS & MC & NT & FN & AI
  ID[identity] -- JWKS --> BK & PM & FN & AI
  PM <-- IPN / querydr --> VN[VNPay sandbox / cổng giả]
  AI[ai] --> G[Gemini]
  NT[notification] --> SMTP[Mailpit/SMTP]
  FN[finance]
```

Redis chạy với `--appendonly yes --maxmemory 512mb --maxmemory-policy noeviction` (`infra/compose/docker-compose.yml:63-74`). Lý do dùng noeviction: key giữ ghế là dữ liệu chứ không phải cache. Nếu Redis tự xóa key khi đầy bộ nhớ thì ghế đang giữ sẽ hiện "trống" và có thể bị bán trùng. Với noeviction, Redis sẽ báo lỗi khi đầy thay vì âm thầm làm mất key.

## 7. Câu hỏi hay gặp về bản đồ hệ thống

1. **Vì sao 10 service mà không phải 3?** Chia theo bounded context. Ba vùng có tải và độ rủi ro khác hẳn nhau: booking (nóng, cần Redis), payment (tiền), ticket (soát vé offline). Chia nhỏ để scale và cách ly lỗi. Phản biện "quá nhiều cho đồ án": xem 30, nhóm phản biện.
2. **Hai service cần cùng dữ liệu thì làm sao?** Mỗi bên giữ một bản sao do mình sở hữu, cập nhật qua sự kiện. Ví dụ `event_snapshots` của booking được cập nhật từ EventApproved.
3. **DB chung một cụm có còn là database-per-service không?** Có. Đơn vị cách ly là database + role; không có quyền chéo (`01-create-databases.sh:21-22`). Cái chung chỉ là tiến trình Postgres, để tiết kiệm tài nguyên.
4. **Kong có verify JWT không?** Không. Từng service tự verify bằng auth-guard + JWKS (file 16).
