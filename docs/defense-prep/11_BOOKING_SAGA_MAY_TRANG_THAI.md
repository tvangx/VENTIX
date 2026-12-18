# 11 — Booking: Saga và máy trạng thái đơn hàng

## Cần biết trước

- [02 nhóm D](02_NEN_TANG_KIEN_THUC.md): vì sao không dùng được một transaction chung khi mỗi service có DB riêng; Saga orchestration và choreography.
- [02 nhóm B](02_NEN_TANG_KIEN_THUC.md): khóa lạc quan bằng cột version, `FOR UPDATE SKIP LOCKED`, advisory lock.
- [02 nhóm C](02_NEN_TANG_KIEN_THUC.md): idempotency key.
- File [05](05_TRACE_MOT_DON_HANG.md) (luồng đầy đủ) và [12](12_OUTBOX_INBOX.md).

**Ba câu tự kiểm:**

1. `UPDATE orders SET status='CONFIRMED' WHERE id=$1 AND status='AWAITING_PAYMENT' AND version=3` trả về 0 dòng nghĩa là gì?
2. "Giao dịch bù" (compensation) của bước "giữ ghế" là gì?
3. Vì sao không dùng two-phase commit (2PC) giữa booking_db và payment_db?

## Tóm tắt 30 giây

booking là **bộ điều phối** của quy trình đặt vé: chỉ nó giữ trạng thái đơn (8 trạng thái, bảng `transitions` ở `services/booking/src/orders/order-state.ts:4-13`). Mọi lần đổi trạng thái là một câu `UPDATE … WHERE status=<cũ> AND version=<cũ>`, nên hai message chạy đua thì chỉ một bên thắng. booking không ra lệnh trực tiếp cho service khác mà **phát sự kiện qua Outbox** (OrderCreated, OrderAwaitingPayment, OrderConfirmed, OrderExpired, OrderCancelled) và **phản ứng với sự kiện** (StockReserved/Rejected, PaymentSucceeded, RefundCompleted, EventCancelled). Các bước bù gồm nhả ghế, trả vé GA, phát OrderCancelled/OrderExpired để merch trả kho. Thanh toán đến muộn dẫn tới REFUND_REQUIRED. Việc phụ lên Redis đi qua bảng `order_saga_work` để không gọi Redis trong transaction xác nhận.

## Bản chất

**Vấn đề:** một đơn chạm tới 4 DB (booking, merch, payment, ticket). Không có transaction nào bao trùm được cả 4. Nếu payment trừ tiền xong mà booking sập thì sao?

| Phương án                           | Ưu                                        | Nhược                                                                                           | Lý do không chọn / chọn                             |
| ----------------------------------- | ----------------------------------------- | ----------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| 2PC / XA                            | Nhất quán mạnh                            | Coordinator là điểm chết; khóa tài nguyên trong lúc chờ; Kafka và VNPay không tham gia 2PC được | VNPay không bao giờ "prepare" được                  |
| Saga choreography thuần             | Không có trung tâm                        | Trạng thái đơn rải ở nhiều nơi; khó trả lời "đơn O đang ở đâu"; hết hạn thì ai bù?              | Quy trình có hạn thanh toán                         |
| **Saga có bộ điều phối là booking** | Trạng thái một chỗ; booking quyết định bù | booking là điểm phụ thuộc                                                                       | **Chọn** (báo cáo Bảng 1.6, 1.3.3, tr. 12 (PDF 30)) |
| Gọi REST đồng bộ theo chuỗi         | Dễ hiểu                                   | Một service chậm kéo cả chuỗi; không bền                                                        | Chỉ dùng cho quote                                  |

**Lưu ý khi bị hỏi đào sâu:** Ventix là kiểu lai. booking giữ máy trạng thái và quyết định bù (yếu tố orchestration), nhưng không gửi _lệnh_ (command) như "ReserveStock" mà phát _sự kiện_ OrderCreated, merch tự hiểu là cần giữ kho (yếu tố choreography). Nói chính xác: "điều phối tập trung về trạng thái, giao tiếp bằng sự kiện".

## Máy trạng thái theo code

```mermaid
stateDiagram-v2
  [*] --> PENDING: checkout có vật phẩm
  [*] --> AWAITING_PAYMENT: checkout chỉ có vé (cùng TX)
  PENDING --> AWAITING_PAYMENT: StockReserved
  PENDING --> CANCELLED: StockRejected / EventCancelled
  PENDING --> EXPIRED: sweeper
  AWAITING_PAYMENT --> CONFIRMED: PaymentSucceeded (khớp số tiền)
  AWAITING_PAYMENT --> EXPIRED: sweeper (expires_at + 30 s)
  AWAITING_PAYMENT --> CANCELLED: StockRejected / EventCancelled
  AWAITING_PAYMENT --> FAILED: (có trong bảng, không code nào gọi)
  EXPIRED --> REFUND_REQUIRED: PaymentSucceeded đến muộn
  CANCELLED --> REFUND_REQUIRED: PaymentSucceeded đến muộn
  FAILED --> REFUND_REQUIRED
  CONFIRMED --> REFUNDED: RefundCompleted
  REFUND_REQUIRED --> REFUNDED: RefundCompleted
  REFUNDED --> [*]
```

| Chuyển                                         | Nơi gọi                                       |
| ---------------------------------------------- | --------------------------------------------- |
| tạo PENDING / AWAITING_PAYMENT                 | `checkout/checkout.service.ts:174, 241-242`   |
| PENDING → AWAITING_PAYMENT                     | `messaging/stock.handler.ts:39`               |
| PENDING/AWAITING → CANCELLED (STOCK_REJECTED)  | `messaging/stock.handler.ts:58`               |
| PENDING/AWAITING → CANCELLED (EVENT_CANCELLED) | `messaging/event-lifecycle.handler.ts:88-103` |
| PENDING/AWAITING → EXPIRED                     | `orders/order-saga.ts:121-145`                |
| AWAITING → CONFIRMED                           | `orders/order-saga.ts:80`                     |
| EXPIRED/FAILED/CANCELLED → REFUND_REQUIRED     | `orders/order-saga.ts:46-61`                  |
| CONFIRMED/REFUND_REQUIRED → REFUNDED           | `messaging/payment.handler.ts:21-25`          |

(Đường dẫn tính từ `services/booking/src/`.)

### So với H3.1 (tr. 57 (PDF 75))

| H3.1                                 | Code                                                                                                                                      | Ghi chú             |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| PENDING → FAILED (StockRejected)     | PENDING → **CANCELLED** (reason STOCK_REJECTED)                                                                                           | Khác                |
| PENDING → CANCELLED (người dùng hủy) | Có chuyển này nhưng **không có API hủy của người dùng**; chỉ do StockRejected hoặc EventCancelled                                         | Khác về nguyên nhân |
| AWAITING_PAYMENT → FAILED            | Có trong bảng, **không nơi nào gọi**. PaymentFailed chỉ được ghi Inbox để khách thử thanh toán lại (`payment.handler.ts:20`, ADR-0009 D7) | Khác                |
| Không có PENDING → EXPIRED           | Code có (sweeper quét cả PENDING)                                                                                                         | Code đầy đủ hơn     |
| Không có AWAITING → CANCELLED        | Code có (sự kiện bị hủy, hoặc StockRejected đến muộn)                                                                                     | Code đầy đủ hơn     |
| Các chuyển còn lại                   | Khớp                                                                                                                                      | ✅                  |

Ràng buộc DB: `ck_orders_status` có đúng 8 giá trị (migration `20261028152531_booking_schema`). Bảng 2.13 liệt kê đủ 8 trạng thái, khớp.

## Vận dụng trong Ventix

| Khái niệm                                | Vị trí code                                                          | Vai trò                                                                                                          |
| ---------------------------------------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Khóa lạc quan                            | `orders/order-state.ts:29-35`                                        | `WHERE status=$2 AND version=$4`; 0 dòng → 409 ORDER_VERSION_CONFLICT → consumer thử lại                         |
| Khóa bi quan trên đơn                    | `messaging/payment.handler.ts:15`, `stock.handler.ts:9`              | `SELECT … FOR UPDATE` trước khi quyết định                                                                       |
| Idempotency checkout                     | `checkout/checkout.service.ts:47-82`; bảng `idempotency_keys`        | Advisory lock theo key + so SHA-256 phần thân + so user                                                          |
| Khóa theo (event, user)                  | `checkout.service.ts:84`; `order-saga.ts:190-192`                    | Không để RELEASE của đơn cũ nhả hold mà checkout mới vừa dùng lại                                                |
| Saga work (outbox nội bộ tới Redis)      | `orders/order-saga.ts:19-30, 147-231`                                | SELL/RELEASE/PAYMENT được ghi cùng transaction, worker thực thi sau                                              |
| Thanh toán đến trước khi đơn rời PENDING | `order-saga.ts:39-42`                                                | Lưu PaymentSucceeded vào `order_saga_work` loại PAYMENT, xử lý khi đơn chuyển sang AWAITING_PAYMENT (`:175-185`) |
| Bước bù                                  | `order-saga.ts:102-119` (`releaseOrderStock`)                        | seat_allocations HELD → RELEASED; trả `ticket_class_stock.sold`; RELEASE ghế trên Redis                          |
| Sweeper                                  | `order-saga.ts:121-145`; `orders/order-saga-worker.service.ts:42-50` | Mỗi 1 s, tối đa 100 đơn, `FOR UPDATE SKIP LOCKED`, dùng giờ DB                                                   |
| Vé GA                                    | `checkout/checkout.repository.ts:116-125`                            | `UPDATE … SET sold=sold+$2 WHERE sold+$2<=total` (không bán quá)                                                 |
| Thanh toán muộn                          | `order-saga.ts:46-61`                                                | REFUND_REQUIRED + OrderCancelled LATE_PAYMENT → payment hoàn tiền                                                |

## Hoạt động thế nào: confirmPayment

Trích `services/booking/src/orders/order-saga.ts:32-80` (rút gọn):

```ts
export async function confirmPayment(exec, order, message) {
  // 1) Số tiền phải khớp tuyệt đối — lệch là lỗi vĩnh viễn → DLQ, cần người xử lý
  if (BigInt(order.total_amount_vnd) !== BigInt(message.data.amount_vnd))
    throw new PermanentError("Payment amount does not match order");
  // 2) Tiền về trước khi kho áo xác nhận: hoãn lại, KHÔNG mất message
  if (order.status === "PENDING") {
    await enqueueSagaWork(exec, order.id, "PAYMENT", message, message.message_id);
    return;
  }
  // 3) Đơn đã chết (hết hạn/hủy) mà tiền vẫn về: phải hoàn tiền
  if (["EXPIRED", "FAILED", "CANCELLED"].includes(order.status)) {
    await transition(exec, order.id, order.status, "REFUND_REQUIRED", order.version);
    await outbox.add(exec, newMessage("OrderCancelled", { …, reason: "LATE_PAYMENT" }), order.id);
    return;
  }
  // 4) Đã CONFIRMED rồi (message trùng với message_id khác): bỏ qua
  if (order.status !== "AWAITING_PAYMENT") return;
  // 5) Ghế HELD → SOLD; số dòng đổi phải bằng số ghế trong đơn
  const sold = await exec.query("UPDATE seat_allocations SET state='SOLD' … WHERE order_id=$1 AND state='HELD' RETURNING seat_id", [order.id]);
  if (sold.length !== items.filter(i => i.item_type === "TICKET_SEAT").length)
    throw new Error("Order seat allocations are not all HELD");
  await transition(exec, order.id, "AWAITING_PAYMENT", "CONFIRMED", order.version);
  await enqueueSagaWork(exec, order.id, "SELL", { trace_id });   // Redis làm sau
  // 6) OrderConfirmed được parseMessage (zod) trước khi commit — sai hợp đồng thì rollback
}
```

Toàn bộ đoạn trên chạy **trong cùng transaction** với `INSERT processed_events`. Rollback ở bất kỳ bước nào thì message chưa được tính là đã xử lý, offset chưa được commit, và Kafka sẽ giao lại.

```mermaid
sequenceDiagram
  participant KF as Kafka payment.events
  participant IC as InboxConsumer (booking-payment-saga)
  participant DB as booking_db
  participant W as OrderSagaWorker 1 s
  participant R as Redis
  KF->>IC: PaymentSucceeded (message_id m1)
  IC->>DB: BEGIN
  IC->>DB: INSERT processed_events(m1,'booking-payment-saga') ON CONFLICT DO NOTHING
  IC->>DB: SELECT order FOR UPDATE
  IC->>DB: UPDATE seat_allocations HELD→SOLD
  IC->>DB: UPDATE orders … WHERE status='AWAITING_PAYMENT' AND version=v
  IC->>DB: INSERT order_saga_work(SELL); INSERT outbox_events(OrderConfirmed)
  IC->>DB: COMMIT
  IC->>KF: commitOffsets(offset+1)
  W->>DB: BEGIN; SELECT order FOR UPDATE SKIP LOCKED; SELECT work
  W->>R: saga_seats.lua SELL → seat='S'
  W->>DB: DELETE order_saga_work; COMMIT
```

## Liên hệ báo cáo

| Báo cáo                                                       | Vị trí                           | Code                                                                                                      | Khớp?       |
| ------------------------------------------------------------- | -------------------------------- | --------------------------------------------------------------------------------------------------------- | ----------- |
| Chọn điều phối tập trung; booking giữ máy trạng thái          | 1.3.3, Bảng 1.6, tr. 12 (PDF 30) | Đúng                                                                                                      | ✅          |
| Bảng 2.13 orders: idempotency_key unique, expires_at, version | tr. 46 (PDF 64)                  | Cột có trong migration                                                                                    | ✅          |
| Bảng 2.14 seat_allocations + `uq_seat_active`                 | tr. 46–47                        | `migration.sql:151-155`                                                                                   | ✅          |
| H2.15: payment tạo payment PENDING sau StockReserved          | H2.15                            | payment tạo **payable** khi có OrderAwaitingPayment; payment chỉ được tạo khi khách gọi POST /v1/payments | ⚠️ chi tiết |
| H2.15: ticket phát vé khi có PaymentSucceeded                 | H2.15; 3.2.4                     | ticket phát vé khi có **OrderConfirmed**                                                                  | ❌ ghi 08   |
| H3.1                                                          | tr. 57 (PDF 75)                  | xem bảng so sánh ở trên                                                                                   | ❌ một phần |
| Thanh toán muộn → REFUND_REQUIRED                             | 3.2.2–3.2.3                      | Đúng + có test                                                                                            | ✅          |
| FR-BOOK-007 voucher Có                                        | PL                               | Checkout 422 VOUCHER_NOT_SUPPORTED                                                                        | ❌          |

## Kịch bản lỗi

| #   | Tình huống                                                                       | Kết quả                                                                                           | Bằng chứng                                                                                                |
| --- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| 1   | Thanh toán muộn khi đơn đã EXPIRED                                               | REFUND_REQUIRED; ghế **không** được hồi sinh                                                      | `test/integration/order-saga.int-spec.ts:106` ("late success requires refund without resurrecting seats") |
| 2   | 50 PaymentSucceeded (trùng hoặc gói lại với message_id mới) chạy đua với sweeper | Chỉ một quyết định cuối cùng                                                                      | `test/concurrency/order-saga.conc-spec.ts:85`                                                             |
| 3   | Hai replica cùng chạy sweeper với 120 đơn                                        | Mỗi đơn chỉ được xử lý một lần; ≤ 100 đơn mỗi transaction                                         | `order-saga.conc-spec.ts:17`                                                                              |
| 4   | PaymentSucceeded đến khi đơn còn PENDING (StockReserved chưa về)                 | Lưu vào `order_saga_work` loại PAYMENT, xử lý khi đơn rời PENDING                                 | `order-saga.ts:39-42, 175-185`                                                                            |
| 5   | Số tiền thanh toán khác số tiền đơn                                              | PermanentError → DLQ. **Không tự hoàn tiền**, khách đã trả mà không có vé cho tới khi admin xử lý | `order-saga.ts:37-38`; ghi 08                                                                             |
| 6   | Một đơn trong lô sweeper ném lỗi (ví dụ "Cannot compensate ticket stock")        | Cả transaction rollback, **100 đơn của lô bị kẹt** và thử lại mỗi giây (poison batch)             | `order-saga.ts:116, 121-145`; ghi 08                                                                      |
| 7   | Checkout bị `uq_seat_active` chặn                                                | Nhả hold trước khi rollback, trả 409                                                              | `checkout.service.ts:193-200`; test `checkout.conc-spec.ts:31`                                            |
| 8   | 50 người tranh vé GA cuối cùng                                                   | Không bán quá                                                                                     | `checkout.conc-spec.ts:74`                                                                                |
| 9   | Sự kiện bị hủy khi có đơn đang mở                                                | Đơn PENDING/AWAITING → CANCELLED, nhả kho, phát OrderCancelled EVENT_CANCELLED                    | `event-lifecycle.handler.ts:82-105`; `test/integration/event-cancel-orders.int-spec.ts`                   |
| 10  | Checkout rollback sau khi `checkout_hold.lua` đã PEXPIREAT ghế                   | Ghế giữ lâu hơn bình thường (tới deadline 15 phút), vẫn thuộc user                                | `checkout.service.ts:152-170` (Redis gọi trong TX); ghi 08                                                |

## Cấu hình và con số

| Tham số                      | Giá trị                                       | Nguồn                                             |
| ---------------------------- | --------------------------------------------- | ------------------------------------------------- |
| ORDER_PAYMENT_WINDOW_SECONDS | 900                                           | `config/env.schema.ts:30`                         |
| ORDER_EXPIRY_GRACE_SECONDS   | 30                                            | `env.schema.ts:31`                                |
| Chu kỳ OrderSagaWorker       | 1 s                                           | `orders/order-saga-worker.service.ts:42`          |
| Lô sweeper / lô drain        | 100 / 100                                     | `order-saga.ts:125, 157`                          |
| Idempotency-Key              | 1–200 ký tự ASCII hiển thị được, không có TTL | `checkout.service.ts:47`; bảng `idempotency_keys` |
| Circuit breaker merch quote  | resetTimeout 10.000 ms                        | `clients/merch-quote.client.ts:44`                |

## Giới hạn

1. Không có API hủy đơn cho người dùng.
2. FAILED là trạng thái chết trong thực tế (không ai đặt).
3. Lệch số tiền rơi vào DLQ mà không có bước bù tự động.
4. Sweeper bị poison batch.
5. Checkout gọi HTTP (merch) và Redis khi transaction đang mở: tốn kết nối DB lúc tải cao.
6. Bảng `idempotency_keys` không được dọn (không TTL). Key là khóa chính toàn cục, nhưng có so user nên không lộ phản hồi của người khác (`checkout.service.ts:75`).
7. Relay outbox của booking chỉ chạy khi `EVENT_CONSUMER_ENABLED` bật (`rehydrate/booking-startup.service.ts:35`; relay khởi động trong `messaging/event-lifecycle.service.ts:109-110`).
8. Comment tiếng Pháp ở `order-saga.ts:152` (lỗi trình bày nhỏ).

## Câu hỏi

**Cơ bản**

1. ⭐ Vì sao dùng Saga mà không dùng 2PC? → Bảng phương án; VNPay không tham gia 2PC được.
2. ⭐ Kể các trạng thái đơn và nguyên nhân chuyển. → Sơ đồ ở trên.
3. Giao dịch bù trong Ventix là gì? → `releaseOrderStock` + OrderCancelled/OrderExpired để merch trả kho + payment hoàn tiền.
4. Idempotency-Key dùng để làm gì? → Khách bấm hai lần, hoặc mạng gửi lại, thì không tạo hai đơn.

**Đào sâu** 5. ⭐ Hai message cùng muốn đổi trạng thái một đơn? → `FOR UPDATE` + `WHERE status AND version`; bên thua nhận 409 và được thử lại; test conc 50 luồng. 6. ⭐ Đây là orchestration hay choreography? → Lai; xem Bản chất. 7. Vì sao không gọi Redis ngay trong transaction xác nhận? → Redis không rollback theo Postgres; dùng `order_saga_work`. 8. Sweeper dùng giờ của ai? → `now()` của DB, tránh lệch đồng hồ giữa các replica. Lưu ý code đang dùng 3 nguồn giờ: Node `Date.now()` khi tính expires lúc checkout, Redis `TIME` trong Lua, và DB `now()`. 9. Vì sao ân hạn 30 s? → IPN thường đến trễ vài giây sau khi khách trả tiền sát hạn. 10. PaymentFailed thì đơn ra sao? → Không đổi, khách thử lại được (ADR-0009 D7).

**Bẫy** 11. ⭐ "Sơ đồ H3.1 có FAILED, demo cho xem đơn FAILED được không?" → Không. Thừa nhận hình chưa cập nhật theo quyết định "PaymentFailed không hủy đơn". 12. "Nếu booking sập giữa lúc xác nhận?" → Transaction rollback, offset chưa commit, Kafka giao lại, Inbox bảo đảm chỉ xử lý một lần. 13. "Saga có bảo đảm nhất quán không?" → Nhất quán sau cùng (eventual consistency). Có những khoảnh khắc payment đã SUCCEEDED mà booking chưa CONFIRMED; người dùng thấy "đang xử lý". 14. "Có voucher không?" → Có thiết kế (bảng, H2.12) nhưng đang chặn ở checkout. Phải nói thật.

## Tự kiểm tra

- [ ] Vẽ lại stateDiagram theo code và chỉ ra 3 chỗ khác H3.1.
- [ ] Giải thích vì sao `enqueueSagaWork(PAYMENT)` dùng `message.message_id` làm id (gợi ý: `ON CONFLICT(id) DO NOTHING`, giao lại thì không nhân đôi).
- [ ] Kể 10 bước của confirmPayment và bước nào rollback được.
- [ ] Nêu 2 test conc quan trọng nhất và chúng chứng minh điều gì.
