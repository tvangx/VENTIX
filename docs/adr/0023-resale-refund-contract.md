# ADR-0023 — Hợp đồng hoàn tiền đơn resale (đề xuất, chờ Tuấn duyệt)

Ngày 2026-12-05. Trạng thái: **Đề xuất**. Liên quan: #82, ADR-0009 (C7), ADR-0017, ADR-0020, S-405, S-501.

## Bối cảnh

Resale ghi `REFUND_REQUIRED` cho thanh toán đến muộn, listing không còn bán được, chuyển quyền lỗi và tranh chấp, nhưng chưa có hợp đồng để yêu cầu Payment hoàn tiền. #82 đã đóng với ghi chú "chốt" nhưng không kèm schema và source chưa đổi.

## Đề xuất

1. `ResaleRefundRequested` v1 trên `resale.events`, key `listing_id`. Payload: `resale_order_id`, `listing_id`, `payment_id`, `amount_vnd` (VND nguyên), `reason`. Khóa idempotent `(resale_order_id, payment_id)`.
2. `ResaleRefundCompleted` v1 trên `payment.events`, key `resale_order_id`. Payload: `refund_id`, `payment_id`, `resale_order_id`, `amount_vnd`. Chỉ phát khi adapter hoàn tất.
3. Payment: xử lý yêu cầu qua Inbox, xác minh purpose/ref/payment/amount từ DB của Payment, tạo refund idempotent theo khóa trên, phát kết quả qua Outbox cùng transaction. Không truy cập DB Resale.

## Lệch so với đề nghị trong #82

#82 đề xuất `RefundCompleted` v2 phân biệt purpose ORDER/RESALE. Đề xuất này dùng **sự kiện mới** vì `RefundCompleted` hiện được booking, ticket, finance và payment đọc với `order_id` bắt buộc; v2 dạng union sẽ làm đổi kiểu ở ba service của người khác và buộc sửa đồng thời. Sự kiện mới là thay đổi additive, không consumer hiện có nào bị ảnh hưởng. Nếu Tuấn vẫn muốn v2, cần một PR đổi đồng bộ các consumer đó.

## Câu hỏi còn mở cho Tuấn

- Refund bị từ chối hoặc lỗi tạm: có cần `ResaleRefundFailed` hay chỉ retry/vận hành thủ công như ADR-0020?
- `LISTING_UNAVAILABLE` là reason mới so với danh sách #82 (thanh toán đến khi listing đã bị hủy/vé bị thu hồi). Giữ hay gộp vào `LATE_PAYMENT`?
- Phần Payment (consumer + refund resale) giao ai làm và trước hay cùng lúc với phần resale phát yêu cầu.

## Hệ quả

Sau khi duyệt: (1) Payment xử lý yêu cầu; (2) task resale phát `ResaleRefundRequested` từ đơn `REFUND_REQUIRED` và nhận `ResaleRefundCompleted` để đặt `escrow_holds`/đơn sang `REFUNDED`. Gói contracts này chưa có consumer nào, nên merge không đổi hành vi hệ thống.

## Tiến độ cài đặt

Phía Payment đã cài đặt trên nhánh `feat/payment-s405-resale-refund` (xếp chồng lên #176): consumer xác minh và tạo refund idempotent, phát `ResaleRefundCompleted` khi adapter hoàn tất. Phía Resale đã cài đặt trên nhánh `feat/resale-s405-refund-request` (xếp chồng tiếp): phát `ResaleRefundRequested` cho thanh toán đến muộn, listing không còn bán được và thanh toán thứ hai (reason `LISTING_UNAVAILABLE`); nhận `ResaleRefundCompleted` để đặt đơn/escrow `REFUNDED`. Chưa làm `TRANSFER_FAILED` (Ticket chưa có sự kiện chuyển quyền thất bại, chuyển bằng timeout có thể hoàn tiền trong khi vé vẫn sang người mua) và `ADMIN_DISPUTE`/`EVENT_CANCELLED` (S-501). Refund lỗi/NEEDS_MANUAL hiện chỉ dùng cơ chế vận hành sẵn có của Payment (retry tay), chưa có sự kiện thất bại.

## TRANSFER_FAILED (đề xuất bổ sung, 2026-12-05)

Thêm `TicketTransferFailed` v1 trên `ticket.events` (key `ticket_id`): `resale_order_id`, `listing_id`, `ticket_id`, `reason` ∈ `TICKET_NOT_FOUND | BINDING_MISMATCH | FREEZE_NOT_ACTIVE | NOT_OWNER | TICKET_NOT_TRANSFERABLE`. Ticket phát tối đa một lần mỗi `resale_order_id` (bảng `ticket_transfer_failures`, chỉ INSERT) cho các lỗi nghiệp vụ không thể thành công về sau; sau đó đơn đó không bao giờ được chuyển quyền. Lỗi toàn vẹn dữ liệu (tenant, xung đột khóa nghiệp vụ/trạng thái, người mua = người bán) vẫn vào DLQ. Resale nhận sự kiện: đơn `PAID` → `REFUND_REQUIRED` (`failure_code=TRANSFER_FAILED`), đóng listing đã SOLD, phát `ResaleRefundRequested` reason `TRANSFER_FAILED` cho khoản thanh toán của đơn; escrow giữ `HELD` tới khi `ResaleRefundCompleted` rồi sang `REFUNDED`, không bao giờ giải ngân. Đơn đã `COMPLETED` mà nhận thất bại là mâu thuẫn → DLQ.

Không cần unfreeze tự động sau `TicketTransferFailed` (đã phân tích từng reason và có test): chuyển quyền chỉ thất bại khi không còn tổ hợp "vé FROZEN, chủ là người bán, binding của chính listing này còn FROZEN, sự kiện chưa hủy". `FREEZE_NOT_ACTIVE`: freeze đã được nhả và vé đã ACTIVE; `BINDING_MISMATCH`/`TICKET_NOT_FOUND`: binding hợp lệ của listing khác không được đụng tới (unfreeze sẽ sai); `NOT_OWNER`: vé đã sang người khác; `TICKET_NOT_TRANSFERABLE`: vé đã REVOKED/CHECKED_IN (terminal) hoặc sự kiện đã hủy, trường hợp sau ADR-0016 chủ đích giữ FROZEN và nhả freeze không đổi quy tắc đó. Vì vậy một tự động unfreeze sẽ hoặc không làm gì, hoặc làm sai.
