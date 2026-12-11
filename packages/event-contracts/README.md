# @ticketing/event-contracts

Hợp đồng sự kiện Kafka dùng chung cho mọi service (schema zod + tên topic + registry).

**Trạng thái: BẢN NHÁP v1 — cần chốt tại workshop T-107 (tuần 1).**

## Quy tắc

- Mọi message dùng envelope: `message_id, type, version, occurred_at, trace_id?, tenant_id?, data`.
- Thay đổi schema theo hướng **tương thích ngược** (chỉ thêm field tùy chọn); thay đổi phá vỡ → tăng `version` và giữ schema cũ.
- Producer publish đúng topic theo `topicOf`; key partition theo comment trong `topics.ts`.
- Consumer luôn gọi `parseMessage` rồi kiểm tra Inbox (`processed_events`) trước khi xử lý.
- Tiền: số nguyên VND. ID: UUID (đổi sang UUIDv7 ở T-103).

## Lifecycle v2 (T-203, CONTRACT CHANGE)

`EventApproved` / `EventUpdated` v2 có toàn bộ dữ liệu Approved v1, thêm `seat_map_version`.
`EventCancelled` v2 thêm `event_version`. Hai phiên bản nghiệp vụ là số nguyên không âm;
producer tăng event_version với mỗi thay đổi của cùng event và partition key luôn là event_id.
Tạo message bằng `newMessage(type, data, { version: 2 })` rồi validate trước khi ghi Outbox.

Schema export `EventApprovedV1/V2`, `EventUpdatedV1/V2`, `EventCancelledV1/V2`;
schema tên không có hậu tố và `parseMessage` chấp nhận cả hai phiên bản.
`newMessage` vẫn mặc định envelope version 1 để giữ hành vi hiện có cho các sự kiện khác.

Consumer booking T-203 yêu cầu lifecycle v2: lifecycle v1 đi DLQ ngay vì thiếu dữ liệu
để bảo đảm snapshot. Producer của Sơn cần chuyển sang v2 và phát lại dữ liệu v2 hợp lệ;
không sửa version trên payload v1 thiếu trường. Xem [ADR-0011](../../docs/adr/0011-versioned-event-lifecycle.md).

## TicketRevoked v2 — Issue #72 (CONTRACT CHANGE)

`TicketRevokedV1` giữ bốn reason REFUNDED, TRANSFERRED, ADMIN, EVENT_CANCELLED.
`TicketRevokedV2` thêm USER_CANCELLED, EXPIRED, LATE_PAYMENT, STOCK_REJECTED,
PAYMENT_FAILED. Registry `TicketRevoked` và `parseMessage` đọc cả hai version.
Topic vẫn `ticket.events`, key `ticket_id`.

Producer S-303 dùng version 2 cho năm reason mới, version 1 cho reason cũ.
Trước khi phát version 2, cập nhật thư viện/parser cho tất cả consumer của topic,
đặc biệt notification, finance và resale. Consumer dùng schema cũ từ chối v2.
Sau khi xác nhận consumer đã cập nhật mới bật producer mới. Replay DLQ phải giữ
đúng message ID và version gốc. Tuấn review lựa chọn version/rollout trong PR hợp
đồng liên quan issue #72, triển khai môi trường thật cần một lượt vận hành riêng.

## Dùng

```ts
import { newMessage, parseMessage, Topics, topicOf } from "@ticketing/event-contracts";
const msg = newMessage("PaymentSucceeded", {/* ... */});
await producer.send({
  topic: topicOf.PaymentSucceeded,
  messages: [{ key: orderId, value: JSON.stringify(msg) }],
});
```

## Hoàn tiền đơn resale (đề xuất #82, chờ Tuấn duyệt)

- `ResaleRefundRequested` (v1, `resale.events`, key `listing_id`): `resale_order_id`, `listing_id`, `payment_id`, `amount_vnd`, `reason` ∈ `LATE_PAYMENT | LISTING_UNAVAILABLE | EVENT_CANCELLED | TRANSFER_FAILED | ADMIN_DISPUTE`. Khóa idempotent `(resale_order_id, payment_id)`.
- `ResaleRefundCompleted` (v1, `payment.events`, key `resale_order_id`): `refund_id`, `payment_id`, `resale_order_id`, `amount_vnd`. Chỉ phát khi adapter đã hoàn tất.
- `TicketTransferFailed` (v1, `ticket.events`, key `ticket_id`, đề xuất): `resale_order_id`, `listing_id`, `ticket_id`, `reason` ∈ `TICKET_NOT_FOUND | BINDING_MISMATCH | FREEZE_NOT_ACTIVE | NOT_OWNER | TICKET_NOT_TRANSFERABLE`. Tối đa một lần cho mỗi `resale_order_id`.
- `RefundCompleted` v1 (ORDER) không đổi. Xem ADR-0023 để biết vì sao dùng sự kiện mới thay vì v2.

- `ResaleEscrowReleased` (v1, `resale.events`, key `listing_id`): `escrow_id`, `resale_order_id`, `listing_id`, `payment_id`, `seller_id`, `amount_vnd`, `reason` ∈ `BUYER_CHECKED_IN | EVENT_ENDED | ADMIN`. Phát đúng một lần cho mỗi escrow được giải ngân (ADR-0024).
- `ResalePayoutPaid` (v1, `resale.events`, key `listing_id`): `payout_id`, `resale_order_id`, `listing_id`, `seller_id`, `amount_vnd`. Finance phát đúng một lần khi Admin ghi nhận đã chuyển khoản payout cho người bán (ADR-0025); Notification báo người bán.
- `ResalePayoutRejected` (v1, `resale.events`, key `listing_id`): `payout_id`, `resale_order_id`, `listing_id`, `seller_id`, `amount_vnd`. Finance phát đúng một lần khi Admin từ chối vĩnh viễn payout (ADR-0025); cố ý không mang lý do (ghi chú nội bộ). Notification báo người bán.
- `ResalePayoutHeld` (v1, `resale.events`, key `listing_id`): `hold_id`, `payout_id`, `resale_order_id`, `listing_id`, `seller_id`, `amount_vnd`. Finance phát đúng một lần cho mỗi lần Admin tạm giữ payout (`hold_id` riêng từng lần, vì một payout có thể bị giữ nhiều lần); cố ý không mang lý do. Notification báo người bán (ADR-0025).
- `ResalePayoutResumed` (v1, `resale.events`, key `listing_id`): `resume_id`, `payout_id`, `resale_order_id`, `listing_id`, `seller_id`, `amount_vnd`. Finance phát đúng một lần cho mỗi lần Admin tiếp tục payout đang tạm giữ (`resume_id` riêng từng lần). Notification báo người bán (ADR-0025).
- `ResalePayoutAccountRequired` (v1, `resale.events`, key `listing_id`): `payout_id`, `resale_order_id`, `listing_id`, `seller_id`, `amount_vnd`. Finance phát đúng một lần khi tạo payout cho người bán chưa có tài khoản nhận tiền; Notification nhắc đăng ký (ADR-0030).
- `OrganizerPayoutStatusChanged` (v1, `payment.events`, key `payout_id`): `transition_id`, `transition` (`APPROVED|HELD|HOLD_RELEASED|REJECTED|CANCELLED|PAID`), `payout_id`, `organizer_id`, `event_id`, `event_title` (nullable), `recipient_user_id` (người yêu cầu payout), `payout_amount_vnd`. Phát cùng transaction với từng lần chuyển trạng thái, không mang lý do/tài khoản (ADR-0030).
- `OrganizerClawbackCreated` (v1, `payment.events`, key `payout_id`): `clawback_id`, `payout_id`, `organizer_id`, `event_id`, `event_title`, `recipient_user_id`, `amount_vnd`. Phát khi phát sinh công nợ thu hồi sau hoàn tiền (ADR-0030).
