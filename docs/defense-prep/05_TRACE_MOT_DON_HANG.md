# 05 — Lần theo một đơn hàng từ đầu đến cuối

> **Cần biết trước:** [02 nhóm F](02_NEN_TANG_KIEN_THUC.md) (Redis, Lua, TTL), [02 nhóm G](02_NEN_TANG_KIEN_THUC.md) (Outbox, Inbox, Saga), [02 nhóm H](02_NEN_TANG_KIEN_THUC.md) (IPN).
> **Kịch bản:** user U mua ghế A-05, A-06 (150.000đ/ghế, giá giả định) và 1 áo size M (150.000đ). Tổng 450.000đ, thanh toán qua VNPay. Sự kiện E có bật phòng chờ.
> Ký hiệu: `E` = event_id, `U` = user_id, `O` = order_id, `P` = payment_id. Mọi trích dẫn code đều đã được kiểm tra trực tiếp.

## 0. Toàn cảnh

```mermaid
sequenceDiagram
  autonumber
  participant W as Web (U)
  participant K as Kong
  participant B as booking
  participant R as Redis
  participant BD as booking_db
  participant KF as Kafka
  participant M as merch
  participant P as payment
  participant V as VNPay
  participant T as ticket
  participant F as finance
  W->>K: POST /api/booking/v1/queue/join {event_id:E}
  K->>B: (rate limit 30/phút/IP)
  B->>R: queue.lua join → INCR queue-sequence, ZADD NX
  W->>B: GET /v1/queue/status (SSE mỗi 1 s)
  Note over B,R: AdmissionWorker mỗi giây: queue.lua admit<br/>(lease SET NX PX), cấp grant HASH
  B-->>W: event admitted + X-Admission-Token (JWT HS256)
  W->>B: POST /v1/holds {E,[A-05,A-06]} + token
  B->>R: EVALSHA hold_seats (TTL 600)
  R-->>B: {1} ; PUBLISH delta H:A-05, H:A-06
  B-->>W: 201 {expires_at, seat_ids}
  W->>B: POST /v1/checkout + Idempotency-Key
  B->>M: POST /v1/internal/quotes (giá áo)
  B->>R: checkout_hold.lua (đặt marker, PEXPIREAT tới hạn đơn)
  B->>BD: TX: orders PENDING + order_items + seat_allocations HELD + outbox OrderCreated + idempotency_keys
  B-->>W: 201 {order_id:O, status:PENDING, 450000}
  BD->>KF: relay → booking.orders key=O: OrderCreated
  KF->>M: OrderCreated → giữ kho áo
  M->>KF: merch.stock: StockReserved
  KF->>B: StockReserved → PENDING→AWAITING_PAYMENT + outbox OrderAwaitingPayment
  KF->>P: OrderAwaitingPayment → INSERT payables READY
  W->>P: POST /api/payment/v1/payments {order_id:O} + Idempotency-Key
  P-->>W: redirect_url (VNPay, ký HMAC-SHA512)
  W->>V: Thanh toán
  V->>P: GET /v1/payments/vnpay/ipn?...&vnp_SecureHash
  P->>P: verify chữ ký → TX: payment SUCCEEDED + transaction + outbox PaymentSucceeded
  P-->>V: {RspCode:"00"}
  KF->>B: PaymentSucceeded → HELD→SOLD, AWAITING→CONFIRMED, work SELL, outbox OrderConfirmed
  B->>R: (worker 1 s) saga_seats.lua SELL → SET seat 'S'
  KF->>T: OrderConfirmed → phát 2 vé
  KF->>M: OrderConfirmed → chốt kho (StockCommitted)
  KF->>F: OrderConfirmed → ghi doanh thu + VAT
```

## 1. Phòng chờ

|         | Chi tiết                                                                                                                                                                                                                                                                                 |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| HTTP    | `POST /api/booking/v1/queue/join` → Kong bỏ tiền tố `/api/booking` → `POST /v1/queue/join` (`services/booking/src/queue/queue.controller.ts:42-62`)                                                                                                                                      |
| Kong    | Giới hạn 30 yêu cầu/phút/IP cho route này (`infra/kong/kong.yml`, route queue join)                                                                                                                                                                                                      |
| Redis   | `queue.lua` op=join: `INCR queue-sequence` rồi `ZADD queue:{evt:E} NX <seq> U` (`services/booking/src/queue/lua/queue.lua:50-58`). Dùng số thứ tự tăng dần thay vì timestamp để hai người vào cùng mili giây vẫn có thứ tự xác định                                                      |
| SSE     | `GET /v1/queue/status` (`queue.controller.ts:63-77`) đẩy `{status:"waiting", position, estimated_wait_sec = rank/admit_rate + 1}` (`queue.service.ts:100-104`)                                                                                                                           |
| Cho vào | Mỗi giây worker gọi `queue.lua` op=admit. `SET admission-tick NX PX (1000 − now%1000)` bảo đảm mỗi giây chỉ một replica được cho người vào (`queue.lua:27`). `count = min(admit_rate, cap − ZCARD admitted)` (`:29`). Ghi grant `{jti,iat,exp}` vào HASH và ZADD vào admitted (`:34-39`) |
| Token   | JWT HS256, iss `booking-admission`, aud `booking`, claims `sub=U`, `evt=E`, `jti`, `iat`, `exp`; thời hạn phải nằm trong 300–600 s (`queue/admission-token.ts:17-47`)                                                                                                                    |

## 2. Giữ ghế A-05, A-06

**HTTP:** `POST /v1/holds` với body `{event_id:E, seat_ids:[A-05,A-06]}` và header `X-Admission-Token`. Guard JWT kiểm tra user. AdmissionGuard (`queue/admission.guard.ts:10-26`) gọi `authorize`: verify chữ ký JWT **và** đối chiếu jti/iat/exp với grant còn trong Redis (`queue.service.ts:107-128`). Như vậy token bị lộ sau khi grant hết hạn sẽ vô dụng.

**Service:** kiểm tra snapshot sự kiện ở trạng thái APPROVED/PUBLISHED và đang trong đợt bán (`seat-hold/seat-hold.service.ts:49-63`), rồi gọi Lua (`:66-80`).

**Redis trước và sau:**

| Key                    | Trước      | Sau                                  |
| ---------------------- | ---------- | ------------------------------------ |
| `seat:{evt:E}:A-05`    | (không có) | `H:U`, TTL 600 s                     |
| `seat:{evt:E}:A-06`    | (không có) | `H:U`, TTL 600 s                     |
| `hold:{evt:E}:U` (SET) | ∅          | {A-05, A-06}, EXPIRE 600             |
| `hexp:{evt:E}` (ZSET)  |            | A-05 → now+600000, A-06 → now+600000 |
| kênh `delta:{evt:E}`   |            | PUBLISH `H:A-05`, `H:A-06`           |

Code: `services/booking/src/seat-hold/lua/hold_seats.lua:24-58`. Ba kết quả có thể trả về:

- `{0, key}`: một ghế đang thuộc người khác → 409 SEAT_UNAVAILABLE, kèm seat_id (`seat-hold.service.ts:81-87`);
- `{2}`: vượt `HOLD_MAX_SEATS=6` → 422 HOLD_LIMIT_EXCEEDED (`:88-95`);
- `{1}`: thành công → `{expires_at, seat_ids}` (`:97-100`).

**DB: chưa ghi gì.** Đây là chủ đích của thiết kế: lượng giữ ghế lớn chỉ tác động lên Redis.

**Người khác nhìn thấy gì:** SSE seat-stream gom các thông báo `H:` trong 500 ms rồi đẩy xuống trình duyệt (`seat-status/seat-status.service.ts:57, 128`).

## 3. Checkout

**HTTP:** `POST /v1/checkout`, header `Idempotency-Key: 7f3c…`, body `{event_id:E, seat_ids:[A-05,A-06], merch_items:[{sku_id:ÁO-M, quantity:1}]}` (`checkout/checkout.controller.ts:23-67`).

Các bước trong `services/booking/src/checkout/checkout.service.ts`:

| Dòng    | Việc                                                                                                                                                                  |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 47-56   | Kiểm tra key (1–200 ký tự ASCII hiển thị được); voucher → 422; đơn rỗng → 400                                                                                         |
| 58-69   | Chuẩn hóa thứ tự rồi băm SHA-256 phần thân yêu cầu                                                                                                                    |
| 70      | **Mở transaction**                                                                                                                                                    |
| 72-82   | Advisory lock theo key. Key đã có: cùng user và cùng hash thì trả lại phản hồi cũ; khác thì 422 IDEMPOTENCY_KEY_REUSED                                                |
| 84      | Advisory lock theo (event, user)                                                                                                                                      |
| 85-100  | Kiểm tra snapshot đang mở bán và đã có bảng giá (`pricing_ready`)                                                                                                     |
| 102-104 | Giá từng ghế lấy từ bảng `seat_pricing` (A-05, A-06 phải thuộc E)                                                                                                     |
| 131-145 | Gọi merch `POST /v1/internal/quotes` để lấy giá áo (**gọi HTTP khi transaction đang mở**)                                                                             |
| 152-170 | `checkout_hold.lua`: đặt marker `checkout:{evt:E}:A-05 = "H:U:<deadline>"` PXAT deadline, `PEXPIREAT` ghế tới deadline = now + 900 s (`ORDER_PAYMENT_WINDOW_SECONDS`) |
| 174     | Đơn có vật phẩm thì status = **PENDING**; không có thì AWAITING_PAYMENT luôn                                                                                          |
| 181-203 | `createOrder`. Nếu vi phạm `uq_seat_active` thì nhả hold rồi trả 409                                                                                                  |
| 204     | Ghi `idempotency_keys`                                                                                                                                                |

**DB sau commit** (`checkout/checkout.repository.ts:83-115`, `checkout.service.ts:226-240`):

```
orders            (O, U, E, 'PENDING', ticket 300000, merch 150000, total 450000, key, expires_at=now+900s, version 0)
order_items       (TICKET_SEAT A-05 150000), (TICKET_SEAT A-06 150000), (MERCH ÁO-M ×1 150000)
seat_allocations  (O, E, A-05, 'HELD'), (O, E, A-06, 'HELD')     ← uq_seat_active WHERE state IN ('HELD','SOLD')
outbox_events     (OrderCreated, key=O, published_at NULL)
idempotency_keys  (7f3c…, U, sha256, response)
```

Phản hồi cho web: `201 {order_id:O, status:"PENDING", ticket_amount_vnd:300000, merch_amount_vnd:150000, total_amount_vnd:450000, expires_at}`.

## 4. Kho vật phẩm (bước PENDING → AWAITING_PAYMENT)

1. Relay (polling 200 ms) đọc `outbox_events` bằng `FOR UPDATE SKIP LOCKED`, gửi lên `booking.orders` key=O với acks=-1, rồi `UPDATE published_at` (`packages/outbox-inbox/src/outbox-relay.ts:92-157`).
2. merch nhận OrderCreated (`services/merch/src/messaging/stock.handler.ts:15`), giữ kho, phát `StockReserved {order_id:O, reservations:[{sku_id:ÁO-M, quantity:1}]}` lên `merch.stock`.
3. booking (group `booking-checkout-stock`) chạy `stockHandler` (`services/booking/src/messaging/stock.handler.ts:6-55`):
   - `SELECT … FOR UPDATE`; đơn phải đang PENDING;
   - đối chiếu danh sách SKU với số lượng; lệch thì PermanentError (→ DLQ);
   - đơn đã quá hạn thì bỏ qua (dòng 38);
   - `transition(PENDING → AWAITING_PAYMENT)` + outbox `OrderAwaitingPayment {amount_vnd:450000, expires_at}` (dòng 39-54).
4. payment (group `payment-payables`) nhận OrderAwaitingPayment và `INSERT payables (purpose ORDER, ref O, U, E, 450000, expires_at, READY)` (`services/payment/src/messaging/payable.handler.ts:5-19`).

`transition` là câu UPDATE có điều kiện trên cả status lẫn version (`services/booking/src/orders/order-state.ts`). Hai message cùng lúc chỉ có một bên thắng; bên còn lại nhận 409 ORDER_VERSION_CONFLICT và được thử lại.

## 5. Tạo thanh toán

`POST /api/payment/v1/payments {order_id:O, provider:"VNPAY"}` kèm Idempotency-Key (`services/payment/src/modules/payments/payment.service.ts:137-222`):

- idempotency giống booking (dòng 146-170);
- chưa có payable → 409 ORDER_NOT_READY. Đây là trường hợp web gọi trước khi StockReserved về; web phải thử lại (dòng 173-174);
- payable của người khác → 403; hết hạn → 409 PAYABLE_EXPIRED; đã có payment PENDING/SUCCEEDED → 409 PAYMENT_ALREADY_ACTIVE (dòng 175-184);
- `createPayment` dựng URL (`vnpay-adapter.ts`): `vnp_Amount = 450000 × 100 = 45000000`; `vnp_TxnRef` = P bỏ dấu "-"; `vnp_ExpireDate` = hạn payable theo giờ GMT+7; ký HMAC-SHA512 trên query đã sắp xếp;
- `INSERT payments (P, ORDER, O, 450000, PENDING)`.

## 6. IPN

VNPay gọi `GET /v1/payments/vnpay/ipn?vnp_Amount=45000000&vnp_ResponseCode=00&vnp_TxnRef=…&vnp_SecureHash=…` (`@Public`, `payment.controller.ts:153-160`).

`handleIpn` (`payment.service.ts:108-120`): sai chữ ký → `97`; lỗi bất ngờ → `99`. `receive` (`:224-268`) chạy trong một transaction:

| Dòng    | Kiểm tra                                                                                                          | Mã trả                  |
| ------- | ----------------------------------------------------------------------------------------------------------------- | ----------------------- |
| 226-230 | Advisory lock theo event của payment                                                                              |                         |
| 233     | Không có payment hoặc sai provider                                                                                | `01`                    |
| 236-240 | Số tiền lệch                                                                                                      | `04`                    |
| 241     | Payment đã không còn PENDING (và không phải lateSuccess)                                                          | `02`                    |
| 243-244 | Ghi `payment_transactions`, `provider_txn_id = "VNPAY:<TransactionNo>"` (unique)                                  | `99` nếu không ghi được |
| 245-264 | PENDING → SUCCEEDED; outbox `PaymentSucceeded {payment_id:P, purpose:ORDER, order_id:O, amount_vnd:450000}` key=O | `00`                    |

## 7. Xác nhận đơn

booking (group `booking-payment-saga`) xử lý trong **cùng transaction** với `INSERT processed_events` (Inbox):

- `paymentHandler` → `SELECT … FOR UPDATE` → `confirmPayment` (`services/booking/src/messaging/payment.handler.ts:5-19`);
- `confirmPayment` (`services/booking/src/orders/order-saga.ts:32-100`):
  - 37-38: số tiền khác `total_amount_vnd` → PermanentError;
  - 74-79: `UPDATE seat_allocations SET state='SOLD' WHERE order_id=O AND state='HELD'`; số dòng phải bằng số ghế;
  - 80: AWAITING_PAYMENT → CONFIRMED;
  - 81: `enqueueSagaWork(SELL)` (bảng `order_saga_work`) — **Redis không được gọi trong transaction này**;
  - 82-99: outbox OrderConfirmed (đã validate bằng `parseMessage` trước khi commit).
- OrderSagaWorker chạy mỗi 1 s (`orders/order-saga-worker.service.ts:42-50`) → `drainSagaWork` → `saga_seats.lua SELL`: `SET seat 'S'` không TTL, SADD `sold:{evt:E}`, xóa marker, PUBLISH `S:A-05` (`seat-hold/lua/saga_seats.lua:31-40`).

**Redis sau cùng:** `seat:{evt:E}:A-05 = "S"` (không TTL), `sold:{evt:E}` ∋ A-05, A-06; `hold:{evt:E}:U` không còn hai ghế này.

## 8. Các service khác nhận OrderConfirmed

| Service      | Làm gì                                                                            | Code                                                                 |
| ------------ | --------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| ticket       | Phát 2 vé (mỗi ghế một vé), sinh TOTP secret và mã hóa AES-GCM, phát TicketIssued | `services/ticket/src/messaging/ticket.handler.ts:31-44`              |
| merch        | Chốt kho áo (StockCommitted)                                                      | `services/merch/src/messaging/stock.handler.ts:16`                   |
| finance      | revenue_records + bút toán (file 04 mục 3)                                        | `services/finance/src/messaging/finance.handler.ts:115-118, 285-308` |
| notification | Email xác nhận                                                                    | `services/notification/src/messaging/notify.handler.ts:25`           |
| ai           | Ghi interaction (mua), dùng cho gợi ý                                             | `services/ai/src/modules/ingest/ingest.service.ts:82`                |

---

## Biến thể A — Thanh toán thất bại (khách bấm Hủy trên VNPay)

1. IPN có `vnp_ResponseCode≠00`, chữ ký đúng. payment ghi transaction, chuyển payment sang FAILED, phát **PaymentFailed** và trả `00` (`payment.service.ts:251-263`).
2. booking: `PaymentFailed chỉ ghi nhận bằng Inbox, không hủy order (ADR-0009 D7)` (`payment.handler.ts:20`). Đơn **vẫn ở AWAITING_PAYMENT**.
3. Khách có thể thử lại? `POST /v1/payments` kiểm tra `hasActive` (chỉ tính PENDING/SUCCEEDED), nên payment FAILED không chặn. Payable vẫn READY nếu chưa hết hạn, nên khách **tạo được payment mới** trong thời gian còn lại của 15 phút.
4. Hết 15 phút + 30 s thì xử lý như biến thể B.

**Khác báo cáo:** H3.1 vẽ AWAITING_PAYMENT → FAILED. Code không bao giờ đặt trạng thái FAILED; đây là chủ ý để khách được thử lại (xem 08).

## Biến thể B — Hết hạn (khách bỏ trang VNPay)

1. Sweeper (mỗi 1 s): `SELECT … WHERE status IN ('PENDING','AWAITING_PAYMENT') AND expires_at < now() − 30 s … LIMIT 100 FOR UPDATE SKIP LOCKED` (`order-saga.ts:121-127`). Dùng giờ của DB nên không phụ thuộc đồng hồ của từng replica.
2. Mỗi đơn: chuyển EXPIRED; `releaseOrderStock` gồm seat_allocations HELD → RELEASED, trả lại số lượng vé GA, `enqueueSagaWork(RELEASE)` (`:102-119`); phát OrderExpired (`:131-142`).
3. Worker gọi `saga_seats.lua RELEASE`. Ghế chỉ bị xóa khi giá trị vẫn là `H:U` **và** marker khớp đúng `H:U:<deadline>` (`saga_seats.lua:43`). Đây là cơ chế chặn (fencing): một lần thử lại cũ không thể nhả ghế mà U vừa giữ lại cho đơn mới. Sau đó PUBLISH `A:A-05`.
4. merch nhận OrderExpired và trả kho áo; notification gửi email "order-expired".
5. Trên thực tế Redis thường đã tự xóa key ghế khi tới deadline (PEXPIREAT), và `sweep_seats.lua` đã phát `A:`. Bước RELEASE chỉ dọn index.

Payment P vẫn ở PENDING, vì chỉ job đối soát mới chuyển payment sang EXPIRED (`services/payment/src/modules/payments/payment.repository.ts:168-182`, gọi từ `reconciliation.service.ts:256, 331`), và job này mặc định tắt. Đồng thời link VNPay cũng hết hạn theo `vnp_ExpireDate`.

## Biến thể C — VNPay gửi IPN hai lần

| Tình huống                                                                          | Điều xảy ra                                                                                                                                                                                      |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Lần 2 đến **sau khi** lần 1 commit                                                  | `p.status = SUCCEEDED`, không phải PENDING → trả `02` "Order already confirmed". Không ghi gì, không phát sự kiện (`payment.service.ts:241`)                                                     |
| Hai lần đến **đồng thời**                                                           | Advisory lock theo event (dòng 230) xếp hai transaction thành tuần tự. Transaction sau thấy SUCCEEDED và trả `02`. Ngay cả khi không có lock, unique `provider_txn_id` cũng chặn lần ghi thứ hai |
| Relay gửi PaymentSucceeded hai lần (chết sau khi gửi, trước khi đánh dấu published) | Hai message cùng message_id. booking: `INSERT processed_events … ON CONFLICT DO NOTHING` → lần hai không có dòng nào → bỏ qua handler (`packages/outbox-inbox/src/inbox-consumer.ts:128-137`)    |
| Hai message khác message_id nhưng cùng nghĩa                                        | `confirmPayment` lần hai thấy CONFIRMED → `return` (dòng 63)                                                                                                                                     |

Có **bốn lớp** bảo vệ: khóa, kiểm tra trạng thái, unique index, Inbox.

## Biến thể D — Redis khởi động lại giữa chừng

**Trường hợp 1: Redis restart nhưng còn file AOF** (`--appendonly yes`, `infra/compose/docker-compose.yml:63-74`). Redis nạp lại AOF, các key giữ ghế quay lại; có thể mất khoảng 1 giây ghi cuối nếu dùng mặc định `appendfsync everysec` (⚠️ compose không đặt appendfsync nên dùng mặc định của Redis). TTL vẫn đúng, vì Redis lưu thời điểm hết hạn tuyệt đối.

**Trường hợp 2: Redis mất sạch dữ liệu trong khi booking vẫn chạy.**

- Lúc này `seat:{evt:E}:A-05 = "S"` không còn. Người khác giữ A-05 sẽ **thành công ở Redis** (Lua không thấy key nào).
- Tới bước checkout, `INSERT seat_allocations (A-05, HELD)` vi phạm `uq_seat_active` (đơn O đang SOLD) → nhả hold → 409 SEAT_UNAVAILABLE (`checkout.service.ts:193-200`). **Không bán trùng**, vì PostgreSQL là lớp chặn cuối, nhưng người dùng thấy ghế "trống" rồi bị từ chối.
- Rehydrate chỉ chạy khi booking **khởi động** (`services/booking/src/rehydrate/booking-startup.service.ts:33-37`). Phải restart booking thì dữ liệu Redis mới được dựng lại. Trong lúc dựng, `/health/ready` trả 503 (`health/health.controller.ts:43-55`).
- Rehydrate (`rehydrate/seat-rehydrate.service.ts:45-80`) đọc theo trang 500 dòng: SOLD → `SET 'S' NX`; HELD của đơn chưa hết hạn → `SET H:U PXAT expires NX` và dựng lại marker (`rehydrate/lua/rehydrate_seat.lua:8-29`).
- Hàng đợi phòng chờ và grant **không được dựng lại**. Người đang chờ phải join lại; người đã được vào phải lấy token mới.

**Báo cáo khác code:** báo cáo nói dựng lại Redis "trước khi cho phép mở bán tiếp". Code chỉ làm việc này khi booking khởi động, không có cơ chế tự phát hiện Redis bị mất dữ liệu (xem 08).

## Câu hỏi đào sâu từ bản trace

1. **Vì sao OrderCreated nằm trong cùng transaction với orders?** Tránh ghi kép (dual-write). Nếu commit DB thành công rồi mới gửi Kafka mà tiến trình chết giữa chừng thì sự kiện bị mất và áo không bao giờ được giữ kho.
2. **Vì sao không gọi Redis SELL trong transaction xác nhận?** Redis không tham gia được transaction của Postgres. Nếu gọi Redis trước rồi transaction rollback thì ghế bị đánh dấu "S" sai. Ghi một dòng công việc (`order_saga_work`) cùng transaction rồi worker thực thi sau là bảo đảm "ít nhất một lần"; Lua idempotent nên chạy lại vẫn an toàn.
3. **Checkout vẫn gọi Redis và merch bên trong transaction, có mâu thuẫn không?** Có, đây là điểm yếu. Transaction giữ kết nối DB trong lúc chờ mạng. Nếu Redis đã PEXPIREAT mà DB rollback thì ghế bị kéo dài thời gian giữ. Ghi ở 08.
4. **Nếu StockReserved đến khi đơn đã quá hạn?** `stock.handler.ts:38` bỏ qua; sweeper sẽ chuyển đơn sang EXPIRED và phát OrderExpired để merch trả kho.
5. **Số tiền 450.000 có bị sửa ở client được không?** Không. Giá lấy từ `seat_pricing`, `ticket_classes` trong snapshot và quote của merch. Client chỉ gửi ID.
