# 33 — Mở code nhanh (khi hội đồng nói "cho xem code")

> Mở sẵn trong IDE theo thứ tự ưu tiên. Ctrl+P rồi gõ tên file, Ctrl+G để nhảy tới dòng.
> Mọi số dòng đã kiểm ngày 17/12 (`git log -1`: `315cd26`). Nếu có commit mới thì kiểm lại.

| #   | Câu hỏi của hội đồng              | File : dòng                                                                                    | Nói gì (1 câu)                                     |
| --- | --------------------------------- | ---------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| 1   | ⭐ Chống tranh ghế                | `services/booking/src/seat-hold/lua/hold_seats.lua:24-57`                                      | Kiểm tất cả rồi mới ghi; PUBLISH trong cùng script |
| 2   | ⭐ Chốt chặn DB                   | `services/booking/prisma/migrations/20261028152531_booking_schema/migration.sql:151-155`       | Partial unique index `uq_seat_active`              |
| 3   | ⭐ Test 100 người / 1 ghế         | `services/booking/test/concurrency/seat-hold.conc-spec.ts:12`                                  | Đúng 1 thắng                                       |
| 4   | Gia hạn ghế khi checkout          | `services/booking/src/checkout/lua/checkout_hold.lua:9-29`                                     | Marker `checkout:` + PXAT theo Redis TIME          |
| 5   | Phòng chờ                         | `services/booking/src/queue/lua/queue.lua:17-58`                                               | INCR + ZADD NX; grant theo admit_rate              |
| 6   | Admission token                   | `services/booking/src/queue/admission-token.ts:17-47`                                          | HS256, 300–600 s                                   |
| 7   | ⭐ Checkout + idempotency         | `services/booking/src/checkout/checkout.service.ts:47-82`                                      | So cả user lẫn hash                                |
| 8   | Checkout ghi đơn + outbox         | `services/booking/src/checkout/checkout.service.ts:226-258`                                    | Cùng một transaction                               |
| 9   | ⭐ Máy trạng thái                 | `services/booking/src/orders/order-state.ts:4-36`                                              | Bảng transitions + UPDATE có điều kiện version     |
| 10  | ⭐ Xác nhận thanh toán / đến muộn | `services/booking/src/orders/order-saga.ts:32-100`                                             | Lệch tiền → DLQ; hết hạn → REFUND_REQUIRED         |
| 11  | Sweeper                           | `services/booking/src/orders/order-saga.ts:121-145`                                            | SKIP LOCKED, giờ DB                                |
| 12  | StockReserved / Rejected          | `services/booking/src/messaging/stock.handler.ts:38-64`                                        |                                                    |
| 13  | Rehydrate                         | `services/booking/src/rehydrate/booking-startup.service.ts:33-37`                              | Chỉ khi khởi động                                  |
| 14  | Redis lỗi → 503                   | `services/booking/src/seat-hold/seat-hold.service.ts:36-46`                                    |                                                    |
| 15  | ⭐ Outbox ghi                     | `packages/outbox-inbox/src/outbox-service.ts:18-38`                                            |                                                    |
| 16  | ⭐ Relay                          | `packages/outbox-inbox/src/outbox-relay.ts:89-167`                                             | SKIP LOCKED → send → published_at                  |
| 17  | ⭐ Inbox                          | `packages/outbox-inbox/src/inbox-consumer.ts:126-166`                                          | processed_events cùng transaction                  |
| 18  | Topic + key                       | `packages/event-contracts/src/topics.ts:2-8`                                                   |                                                    |
| 19  | message_id vs event_id            | `packages/event-contracts/src/envelope.ts:4-28`                                                |                                                    |
| 20  | ⭐ Nhận IPN                       | `services/payment/src/modules/payments/payment.service.ts:224-268`                             | Lock → trạng thái → số tiền → ghi + outbox         |
| 21  | ⭐ Kiểm chữ ký VNPay              | `services/payment/src/modules/payments/vnpay-adapter.ts:104-134`                               | HMAC-SHA512 + timingSafeEqual                      |
| 22  | Mã IPN                            | `services/payment/src/modules/payments/payment.service.ts:18-25`                               |                                                    |
| 23  | Ghi giao dịch (ON CONFLICT)       | `services/payment/src/modules/payments/payment.repository.ts:131-149`                          | (thừa nhận: không lưu nguyên văn)                  |
| 24  | Payable                           | `services/payment/src/messaging/payable.handler.ts:5-19`                                       | ON CONFLICT(purpose, ref_id)                       |
| 25  | Chống SSRF                        | `services/payment/src/modules/payments/vnpay-adapter.ts:40-43`                                 |                                                    |
| 26  | ⭐ Sổ cái cân đối                 | `services/finance/prisma/migrations/20261110120315_finance_ledger_audit/migration.sql:264-316` | CHECK, append-only, DEFERRABLE                     |
| 27  | Tạo bút toán                      | `services/finance/src/modules/ledger/ledger.helper.ts:67-119`                                  |                                                    |
| 28  | Tách VAT / phí                    | `services/finance/src/modules/ledger/vat.ts:3-17`; `fee.ts:5-100`                              |                                                    |
| 29  | Chuỗi băm audit                   | `services/finance/src/modules/audit/audit.service.ts:26-100`                                   |                                                    |
| 30  | Kong rate limit                   | `infra/kong/kong.yml:80-125`                                                                   |                                                    |
| 31  | Kong chặn internal/metrics        | `infra/kong/kong.yml:31-72`                                                                    |                                                    |
| 32  | Xác minh JWT                      | `packages/auth-guard/src/jwt-verifier.ts:12-56`                                                | RS256 + JWKS                                       |
| 33  | Metric HTTP                       | `packages/common/src/http-metrics.ts:26-60`                                                    |                                                    |
| 34  | ⭐ Gợi ý lai                      | `services/ai/src/modules/recommend/scoring.ts:16-45`                                           | Công thức (1.6), (1.9)                             |
| 35  | Ochiai / thịnh hành               | `services/ai/src/modules/recommend/scoring.ts:51-111`                                          |                                                    |
| 36  | TF-IDF                            | `services/ai/src/modules/recommend/text.ts:31-50`                                              |                                                    |
| 37  | ⭐ RRF                            | `services/ai/src/modules/kb/rrf.ts:5-38`                                                       |                                                    |
| 38  | Truy xuất lai + hạ cấp            | `services/ai/src/modules/kb/kb-retriever.ts:103-167`                                           |                                                    |
| 39  | ⭐ Pipeline trả lời + hậu kiểm    | `services/ai/src/modules/chat/chat.service.ts:553-628`                                         |                                                    |
| 40  | Ngưỡng                            | `services/ai/src/modules/chat/chat-policy.ts:132-155`                                          |                                                    |
| 41  | Injection                         | `services/ai/src/modules/guardrail/injection.ts:27-59`                                         |                                                    |
| 42  | Dữ liệu cá nhân không qua LLM     | `services/ai/src/modules/chat/chat.service.ts:639-683`                                         |                                                    |
| 43  | Phát vé (Sơn)                     | `services/ticket/src/messaging/ticket.handler.ts:31-43`                                        | OrderConfirmed                                     |
| 44  | TOTP (Sơn)                        | `services/ticket/src/modules/tickets/totp.ts:3-28`                                             |                                                    |
