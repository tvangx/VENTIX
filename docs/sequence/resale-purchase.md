# Mua vé bán lại, escrow và chuyển quyền — S-405

```mermaid
sequenceDiagram
  participant B as Buyer
  participant R as Resale
  participant RD as resale_db
  participant P as Payment (T-405)
  participant T as Ticket
  participant TD as ticket_db
  B->>R: POST /v1/listings/:id/purchase + Idempotency-Key
  R->>RD: Khóa vé, khóa listing, INSERT đơn AWAITING_PAYMENT + ResaleOrderAwaitingPayment Outbox
  R-->>B: 200 {id, amount_vnd, expires_at}
  B->>P: POST /v1/payments {resale_order_id}
  P-->>R: PaymentSucceeded{purpose RESALE} (Inbox)
  R->>RD: Đơn PAID, listing SOLD, escrow HELD, ResaleCompleted Outbox (một transaction)
  R-->>T: ResaleCompleted (Kafka)
  T->>TD: Khóa vé và binding, đổi owner, secret_version+1, thu hồi secret cũ, ticket_transfers, TicketTransferred Outbox
  T-->>R: TicketTransferred (Inbox)
  R->>RD: Đơn COMPLETED
  B->>T: GET /v1/tickets/:id/token (secret_version mới)
```

Nhánh lỗi:

- Đơn quá hạn (job quét, SKIP LOCKED) → `EXPIRED`; thanh toán đến sau đó → `REFUND_REQUIRED` (không hồi sinh đơn, không chuyển quyền).
- Listing đã hủy/vé bị thu hồi hoặc check-in giữa lúc chờ thanh toán → `REFUND_REQUIRED`.
- Số tiền, tenant hoặc `resale_order_id` không khớp → `PermanentError` → DLQ, không đổi trạng thái.
- Ticket không chuyển quyền được → `TicketTransferFailed` → đơn `REFUND_REQUIRED`, `ResaleRefundRequested` reason `TRANSFER_FAILED`.
- Các nhánh `REFUND_REQUIRED` và thanh toán trùng phát `ResaleRefundRequested` cùng transaction; `ResaleRefundCompleted` từ Payment đóng đơn `REFUNDED` (ADR-0023).

## Giải ngân — S-501

```mermaid
sequenceDiagram
  participant K as Kafka
  participant R as Resale
  participant RD as resale_db
  participant A as Admin
  K-->>R: EventApproved/Updated (end_at), TicketCheckedIn
  R->>RD: resale_events.end_at, escrow.buyer_checked_in_at
  loop mỗi RESALE_ESCROW_RELEASE_POLL_MS
    R->>RD: UPDATE escrow HELD→RELEASED nếu COMPLETED, không disputed, (check-in hoặc end_at+24h)
    R->>RD: AuditRecorded Outbox cùng transaction
  end
  R->>RD: Mở khiếu nại → escrow.disputed=true (chặn giải ngân)
  A->>R: resolve RELEASE → escrow RELEASED (ADMIN)
```
