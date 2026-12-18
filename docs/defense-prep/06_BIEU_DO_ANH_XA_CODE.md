# 06 — Biểu đồ trong báo cáo → code

> Đánh số hình theo danh mục hình của báo cáo; trang ghi dạng "tr. in (PDF)". Ưu tiên: ★★★ phải tự vẽ lại được; ★★ phải giải thích được từng thành phần; ★ chỉ cần biết hình nói gì.
> Đã xem trực tiếp ảnh: H1.2, H1.3, H1.7, H2.14, H2.15, H2.20, H2.22, H2.24 (độ phân giải thấp), H3.1. Các hình khác đối chiếu qua chữ trong báo cáo và [_inventory.md](_inventory.md).

## 1. Cách đọc ký hiệu

| Loại                       | Ký hiệu                                                                                                                                                                                                       | Ý nghĩa          |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| Use case                   | Người que = tác nhân (actor); hình elip = ca sử dụng; `<<include>>` = luôn gọi kèm; `<<extend>>` = gọi kèm khi có điều kiện; mũi tên tam giác rỗng giữa actor = tổng quát hóa (Ban tổ chức **là** Người dùng) | H2.1–2.7         |
| Tuần tự (sequence)         | Cột dọc = lifeline; mũi tên liền đầu đặc = lời gọi; nét đứt = trả về hoặc message bất đồng bộ; hộp chữ nhật hẹp = activation; khung `alt` = rẽ nhánh, `par` = song song, `loop` = lặp; số thứ tự = bước       | H1.7, H2.14–2.18 |
| Trạng thái                 | Chấm đen = bắt đầu; chấm có vòng = kết thúc; nhãn trên mũi tên = sự kiện kích hoạt                                                                                                                            | H3.1, H3.2       |
| Lớp                        | Hộp 3 ngăn (tên / thuộc tính / phương thức); ◆ = hợp thành (composition), ◇ = kết tập (aggregation); bội số 1, 0.._, 1.._                                                                                     | H2.8–2.13        |
| ERD chân quạ (crow's foot) | `‖` = đúng một; `o<` = không hoặc nhiều; `‖<` = một hoặc nhiều; ● = khóa chính; «FK» khóa ngoại; «ref» = tham chiếu **logic** sang DB khác (không có FK thật vì database-per-service)                         | H2.19–2.21       |
| Hoạt động                  | Thoi = rẽ nhánh; thanh ngang đậm = fork/join (song song); làn bơi (swimlane) = ai làm                                                                                                                         | H1.1, H1.4, H1.5 |

**Mẹo trả lời khi bị hỏi về một hình:** (1) hình thuộc loại gì; (2) đọc theo thứ tự đánh số; (3) chỉ ra 1–2 chỗ quan trọng nhất trong code; (4) nếu hình khác code thì **chủ động nói ra** và giải thích code đúng hơn ở đâu.

## 2. Bảng từng hình

### H1.2 — Phòng thủ nhiều lớp khi mở bán ★★★ (tr. 11, PDF 29)

Phễu 6 lớp L1–L6.

| Lớp trong hình                 | Code                                                                                                              | Ghi chú         |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------- | --------------- |
| L1 Cổng API: giới hạn tần suất | `infra/kong/kong.yml:94` (1200/phút), `:104-125` (holds 60, checkout 20, queue 30)                                | `policy: local` |
| L2 Phòng chờ                   | `services/booking/src/queue/lua/queue.lua`; `queue/admission-worker.service.ts:29-49`; `admission-token.ts:17-47` |                 |
| L3 Giữ ghế Lua                 | `seat-hold/lua/hold_seats.lua`                                                                                    | TTL 600 s       |
| L4 Unique index                | `uq_seat_active` (`services/booking/prisma/migrations/20261028152531_booking_schema/migration.sql:151-155`)       | Chốt chặn cuối  |
| L5 Kafka + Outbox/Inbox        | `packages/outbox-inbox/src/`                                                                                      |                 |
| L6 Chịu lỗi                    | Ngắt mạch `clients/merch-quote.client.ts:44`; Redis lỗi → 503 (`seat-hold.service.ts:36-46`)                      |                 |

**Câu hỏi:** "Nếu Redis sai thì lớp nào cứu?" → L4. "Bỏ L2 được không?" → được về đúng đắn, nhưng Redis và DB phải chịu toàn bộ lưu lượng.

### H1.3 — Outbox + Kafka tới nhiều dịch vụ ★★★ (tr. 13, PDF 31)

payment-service → (trạng thái + outbox trong một giao dịch) → payment_db.outbox_events → relay → topic `payment.events` (key = order_id) → 4 nhóm: booking, ticket, finance, resale.

| Thành phần         | Code                                                                                                                                        |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Ghi cùng giao dịch | `packages/outbox-inbox/src/outbox-service.ts:18-38`; `payment.service.ts:245-264`                                                           |
| Relay              | `outbox-relay.ts:89-167`                                                                                                                    |
| Consumer group     | booking `event-lifecycle.service.ts:46-92`; finance `finance-worker.ts:66-117`; ticket `ticket-worker.ts:56`; resale `resale-worker.ts:116` |

**Khác code:** merch và notification cũng nghe `payment.events` ([03](03_BAN_DO_HE_THONG.md)); hình chỉ vẽ 4 nhóm làm ví dụ, không sai.

### H1.5 — Gợi ý lai ★★ (tr. 16, PDF 34) → [18](18_AI_GOI_Y_LAI.md). Khớp code.

### H1.6 — Ba trụ cột quan sát ★★ (tr. 19, PDF 37) → [17](17_OBSERVABILITY.md). Phiên bản image khớp.

### H1.7 — Hai người tranh ghế A-06 ★★★ (tr. 20, PDF 38)

A giữ A-05 và A-06; B xin A-06 và A-07 → Redis từ chối, A-07 không bị giữ dở dang; sau 10 phút ghế tự trở lại trống.

| Bước                                          | Code                                                       |
| --------------------------------------------- | ---------------------------------------------------------- |
| "Kiểm tra cả hai ghế rồi giữ cả hai cùng lúc" | `hold_seats.lua:24-29` kiểm tất cả trước, `:47-53` mới ghi |
| "Từ chối: A-06 đã có người giữ"               | Lua trả `{0, key}` → 409 (`seat-hold.service.ts:81-95`)    |
| "10 phút"                                     | `HOLD_TTL_SECONDS=600` (`config/env.schema.ts:64`)         |

**Chi tiết hình không thể hiện:** nếu A đã checkout thì TTL ghế được kéo tới hạn thanh toán (`checkout_hold.lua:9-29`), không còn là 10 phút.

### H2.3, H2.4 — Use case UC-07, UC-08 ★★ (tr. 27–28)

Ánh xạ endpoint ở [01](01_PHAN_CUA_TOI.md). Lưu ý: nếu hình có "Áp mã giảm giá" thì code trả 422 (`checkout.service.ts:53-54`).

### H2.9, H2.12 — Lớp phân tích / thiết kế booking ★★ (tr. 35, 38)

Ánh xạ tới các bảng ở H2.20. Hình có watermark "Visual Paradigm evaluation" (lỗi trình bày).

### H2.14 — Tuần tự phòng chờ + giữ ghế ★★★ (tr. 40, PDF 58)

| Bước hình                                         | Code                                                                              | Khớp?          |
| ------------------------------------------------- | --------------------------------------------------------------------------------- | -------------- |
| 2–4 `POST /queue/join` → `ZADD queue:{evt} NX`    | `queue.controller.ts:42-62`; `queue.lua:50-58` (INCR + ZADD NX)                   | ✅             |
| 5–6 SSE vị trí                                    | `queue.controller.ts:63-77`                                                       | ✅             |
| 7 worker mỗi giây cấp N người                     | `admission-worker.service.ts:29-49`; `admit_rate` (`sale-phase.ts:3-8`)           | ✅             |
| 8 admission token JWT                             | HS256, 300–600 s (`admission-token.ts:17-47`)                                     | ✅             |
| 12 "kiểm tra… **giới hạn vé theo người dùng**"    | Chỉ có `HOLD_MAX_SEATS=6` trên số ghế **đang giữ** (`hold_seats.lua:44`)          | ⚠️             |
| 13 `EVALSHA hold_seats` TTL 600                   | ✅                                                                                | ✅             |
| 15 `SADD hold:{evt}:<holdId>` (bước riêng sau OK) | Tập ghế theo **userId**, ghi **bên trong Lua** (`hold_seats.lua:47-53`)           | ❌             |
| 16 PUBLISH (bước riêng)                           | Bên trong Lua (`hold_seats.lua:54`)                                               | ⚠️ khác vị trí |
| 17 `201 {holdId, expiresAt}`                      | Trả `{expires_at, seat_ids}`, **không có holdId** (`seat-hold.service.ts:48-101`) | ❌             |
| Ghi chú "CSDL chỉ ghi khi checkout"               | ✅                                                                                | ✅             |

**Nếu bị hỏi:** "Hình vẽ ở mức thiết kế ban đầu; khi cài đặt, nhóm gộp SADD và PUBLISH vào cùng script Lua để nguyên tử, và định danh lượt giữ theo người dùng vì mỗi người chỉ có một giỏ giữ ghế cho mỗi sự kiện."

### H2.15 — Tuần tự Saga thanh toán ★★★ (tr. 41, PDF 59)

| Bước hình                                                             | Code                                                                                                                                                                            | Khớp? |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| 1 `POST /checkout {holdId, items}`                                    | Không có holdId; ghế lấy từ hold của user (`checkout.service.ts:152-170`)                                                                                                       | ❌    |
| 2 orders(PENDING) + seat_allocations(HELD) + outbox OrderCreated      | Có merch → PENDING; **chỉ vé → AWAITING_PAYMENT ngay** (`checkout.service.ts:174, 226-258`)                                                                                     | ⚠️    |
| 4–6 merch giữ tồn → StockReserved                                     | ✅ `stock.handler.ts:39`                                                                                                                                                        | ✅    |
| 7–8 payment nhận OrderCreated/StockReserved → **tạo payment PENDING** | payment tạo **payable** khi nhận **OrderAwaitingPayment** (`payable.handler.ts:5-19`); bản ghi payment chỉ tạo khi khách gọi `POST /v1/payments` (`payment.service.ts:137-222`) | ❌    |
| 11–12 IPN: kiểm chữ ký, số tiền, txn chưa xử lý                       | `payment.service.ts:224-268`; `vnpay-adapter.ts:115-134`                                                                                                                        | ✅    |
| 13 TX SUCCEEDED + outbox                                              | ✅                                                                                                                                                                              | ✅    |
| 15–16 booking CONFIRMED, HELD→SOLD                                    | `order-saga.ts:74-80`                                                                                                                                                           | ✅    |
| 17–18 **ticket nhận PaymentSucceeded** → phát vé                      | ticket nhận **OrderConfirmed** (`ticket.handler.ts:31-43`)                                                                                                                      | ❌    |
| 20 OrderConfirmed → merch commit                                      | ✅                                                                                                                                                                              | ✅    |
| 22–24 PaymentFailed → order FAILED/EXPIRED, nhả ghế                   | PaymentFailed **chỉ được ghi nhận vào Inbox** (`payment.handler.ts:20`); đơn hết hạn do **sweeper** (`order-saga.ts:121-145`); FAILED không bao giờ được set                    | ❌    |

**Vì sao code đúng hơn:** khách có thể thử thanh toán lại sau một lần thất bại trong cùng hạn thanh toán, nên không thể hủy đơn ngay khi nhận PaymentFailed. Phát vé theo OrderConfirmed bảo đảm không phát vé cho đơn đã hết hạn (thanh toán đến muộn → REFUND_REQUIRED).

### H2.20 — Lược đồ booking_db ★★★ (tr. 50, PDF 68)

| Bảng trong hình                                                                                 | Migration (`services/booking/prisma/migrations/`)                                        | Khác                                                                 |
| ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| orders (id, user_id, event_id, status, 3 cột tiền, idempotency_key, expires_at, version)        | `20261028152531_booking_schema/migration.sql:5-20`                                       | Khớp                                                                 |
| order_items ‖–‖< orders                                                                         | FK `:139`                                                                                | Khớp                                                                 |
| seat_allocations ‖–o< orders; state HELD/SOLD/RELEASED                                          | `:36-47`, FK `:142`; `uq_seat_active` `:151-155`                                         | Hình không thể hiện partial unique index, **thứ quan trọng nhất**    |
| ticket_class_stock (class_id, total, sold)                                                      | `:50-59`; CHECK `0 ≤ sold ≤ total` `:158`                                                | Khớp                                                                 |
| event_snapshots (organizer_id, status, **price_table**, sale_window, synced_at)                 | `:62-75`: `ticket_classes`, `event_version`, `seat_map_version`, `pricing_ready`         | ❌ tên cột                                                           |
| vouchers, voucher_redemptions                                                                   | `:89-110`                                                                                | Khớp (nhưng checkout chặn voucher)                                   |
| outbox_events (**aggregate_type, aggregate_id**, event_type, payload, created_at, published_at) | `:161-169`: `topic`, `message_key`, event_type, payload, created_at, published_at        | ❌                                                                   |
| processed_events (**event_id**, consumer)                                                       | `:173-178`: `(message_id, consumer)`                                                     | ❌ tên (envelope giải thích lý do đổi tên, [12](12_OUTBOX_INBOX.md)) |
| —                                                                                               | `idempotency_keys`, `seat_pricing`, `order_saga_work` (`20261110062146_order_saga_work`) | Hình **thiếu 3 bảng**                                                |

### H2.22 — Kiến trúc tổng thể ★★★ (tr. 51, PDF 69)

4 tầng: giao diện (React SPA, Staff PWA) → Kong DB-less → 10 service NestJS → hạ tầng (Kafka KRaft, Redis 7, PostgreSQL 16 + postgres-ai pgvector, MinIO, giám sát) → bên ngoài (VNPay sandbox, SMTP, Polygon Amoy + Pinata, Gemini).

| Thành phần | Code                                                |
| ---------- | --------------------------------------------------- |
| Kong       | `infra/kong/kong.yml`                               |
| 10 service | `services/*` ([03](03_BAN_DO_HE_THONG.md))          |
| Hạ tầng    | `infra/compose/docker-compose.yml:8-121`            |
| Giám sát   | `infra/compose/docker-compose.dev-apps.yml:353-403` |

**Chú thích hình:** "ai-service (khung trắng) được bổ sung sau". Câu hỏi khả năng cao: "1 máy thì microservices để làm gì?" → [30](30_NGAN_HANG_CAU_HOI.md).

### H2.23 — Kiến trúc AI ★★ (tr. 52) → [18](18_AI_GOI_Y_LAI.md), [19](19_AI_RAG_VA_TIM_KIEM_NNTN.md).

### H2.24 — Kiến trúc quan sát ★★ (tr. 53, PDF 71)

Ảnh có độ phân giải thấp. Đọc được: Kong chặn `/metrics` từ ngoài; 6 khối app (identity, event, booking, payment, ticket, ai) khớp `infra/prometheus/targets/apps.json`; 4 postgres_exporter, kafka-exporter, redis_exporter; Alloy → Loki; OTLP → Jaeger v2; Grafana với 5 dashboard (RED, System, Business, Logs & Traces, AI). Không vẽ alerting, và code cũng không có alerting. Hình **không thể hiện** việc 4 service (finance, merch, notification, resale) không được scrape ([17](17_OBSERVABILITY.md)).

### H3.1 — Trạng thái đơn hàng ★★★ (tr. 57, PDF 75)

Hình: PENDING →(StockRejected)→ **FAILED**; PENDING →(**Người dùng hủy**)→ CANCELLED; AWAITING →(**PaymentFailed**)→ FAILED; AWAITING → CONFIRMED / EXPIRED; FAILED/EXPIRED/CANCELLED →(thanh toán đến muộn)→ REFUND_REQUIRED → REFUNDED; CONFIRMED → REFUNDED.

Code (`services/booking/src/orders/order-state.ts:4-13`):

```mermaid
stateDiagram-v2
  [*] --> PENDING: checkout có vật phẩm
  [*] --> AWAITING_PAYMENT: checkout chỉ có vé
  PENDING --> AWAITING_PAYMENT: StockReserved
  PENDING --> CANCELLED: StockRejected / EventCancelled
  PENDING --> EXPIRED: sweeper
  AWAITING_PAYMENT --> CONFIRMED: PaymentSucceeded (đúng số tiền)
  AWAITING_PAYMENT --> EXPIRED: sweeper (expires_at + 30 s)
  AWAITING_PAYMENT --> CANCELLED: StockRejected / EventCancelled
  AWAITING_PAYMENT --> FAILED: có trong bảng, không code nào gọi
  EXPIRED --> REFUND_REQUIRED: tiền về muộn
  CANCELLED --> REFUND_REQUIRED: tiền về muộn
  FAILED --> REFUND_REQUIRED
  CONFIRMED --> REFUNDED: RefundCompleted
  REFUND_REQUIRED --> REFUNDED: RefundCompleted
  REFUNDED --> [*]
```

**3 chỗ khác:** (1) StockRejected → CANCELLED chứ không phải FAILED; (2) không có API "người dùng hủy" (chỉ có sự kiện bị hủy); (3) PaymentFailed không đổi trạng thái đơn. Hình thiếu đường PENDING → EXPIRED và nhánh "chỉ vé" vào thẳng AWAITING_PAYMENT. Nền tối là do khi trích ảnh; cần kiểm bản in.

### H3.2 — Trạng thái vé ★ (Sơn) → [20](20_PHAN_CUA_SON_CAN_BIET.md).

### H3.3 — Đường ống chỉ số / nhật ký / vết ★★ (tr. 62, PDF 80) → [17](17_OBSERVABILITY.md). Độ phân giải thấp.

### H3.4–3.14 — Ảnh giao diện ★

Chưa xem từng ảnh (xem [08](08_CHENH_LECH_BAO_CAO_VS_CODE.md), mục chưa xác minh). Tên H3.7 là "Trang thanh toán với vé, vật phẩm bán kèm và **mã giảm giá**", nhưng backend trả 422 khi có voucher (`services/booking/src/checkout/checkout.service.ts:53-54`). Chưa xem ảnh để biết ảnh có ô nhập mã hay không. Nếu bị hỏi, nói thật.

### Hình của Sơn và hình chung (★)

H1.1 (quy trình nghiệp vụ), H1.4 (TOTP), H2.1–2.2, H2.5–2.6, H2.8, H2.10–2.11, H2.13 (bị xoay 90°), H2.16–2.19, H2.21: xem [20](20_PHAN_CUA_SON_CAN_BIET.md). H2.18 (bán lại) giáp ranh payment: `purpose=RESALE` dùng chung luồng VNPay.

## 3. Danh sách ★★★ để tự vẽ lại

| #   | Hình                | Tự vẽ được khi                                                        |
| --- | ------------------- | --------------------------------------------------------------------- |
| 1   | H1.2 phễu 6 lớp     | Kể được mỗi lớp 1 dòng code                                           |
| 2   | H1.3 outbox fan-out | Vẽ được 2 bước (TX, relay) và 4 group                                 |
| 3   | H1.7 tranh A-06     | Viết đúng tên key `seat:{evt:E}:A-06` và giá trị `H:<user>`           |
| 4   | H2.14               | Vẽ bản **theo code** (bên dưới)                                       |
| 5   | H2.15               | Vẽ bản **theo code** ([05](05_TRACE_MOT_DON_HANG.md) mục luồng chính) |
| 6   | H2.20               | Kể được 3 bảng hình thiếu và `uq_seat_active`                         |
| 7   | H2.22               | 4 tầng, kể đủ 10 service                                              |
| 8   | H3.1                | stateDiagram ở trên                                                   |

### H2.14 vẽ lại theo code

```mermaid
sequenceDiagram
  participant U as Web
  participant K as Kong
  participant B as booking
  participant R as Redis
  U->>K: POST /api/booking/v1/queue/join {event_id}
  K->>B: (rate limit 30/phút)
  B->>R: EVALSHA queue.lua join → INCR seq, ZADD NX
  U->>B: GET /v1/queue/status (SSE)
  loop mỗi 1 s
    B->>R: admission worker: queue.lua grant (admit_rate, tối đa 1000 đang hoạt động)
  end
  B-->>U: admission token HS256 (300–600 s)
  U->>K: POST /api/booking/v1/holds {event_id, seat_ids} + X-Admission-Token
  K->>B: (rate limit 60/phút)
  B->>B: AdmissionGuard, snapshot đợt bán
  B->>R: EVALSHA hold_seats.lua (GET tất cả → đếm live ≤ 6 → SET EX 600, SADD, ZADD, PUBLISH)
  alt {1}
    B-->>U: 201 {expires_at, seat_ids}
  else {0,key}
    B-->>U: 409 SEAT_UNAVAILABLE
  else {2}
    B-->>U: 422 HOLD_LIMIT_EXCEEDED (vượt 6 ghế)
  end
  Note over R: Redis PUBLISH → seat-status gom lô 500 ms → SSE sơ đồ ghế
```
