# ADR-0022 — Mua vé bán lại, escrow và chuyển quyền

Ngày 2026-12-05. Liên quan: ADR-0005, ADR-0009 (C7), ADR-0010, ADR-0016, ADR-0017, Issue #148, #82.

## Quyết định

- **Đơn mua** (`resale_orders`): giá và người bán luôn lấy từ listing phía server. Một đơn còn hiệu lực mỗi listing (partial unique); hết hạn sau `RESALE_ORDER_TTL_SECONDS` (mặc định 900 giây) bằng job quét SKIP LOCKED. Listing có đơn hiệu lực bị ẩn khỏi tìm kiếm và không hủy được (`LISTING_RESERVED`). Thứ tự khóa: advisory theo vé → hàng đơn → hàng listing (cùng thứ tự với hủy listing).
- **Escrow** (`escrow_holds`): tạo `HELD` cùng transaction với đơn `PAID`, listing `SOLD` và Outbox `ResaleCompleted`. Điều kiện giải ngân giữ nguyên ADR-0017 (S-501).
- **Chuyển quyền** (Ticket): consumer `ResaleCompleted` qua Inbox; khóa hàng vé rồi binding, đổi owner, `secret_version+1`, secret AES-GCM mới, thu hồi secret cũ, ghi `ticket_transfers` (append-only, unique theo đơn và listing) và phát `TicketTransferred`. Không phát `TicketRevoked` vì vé vẫn hợp lệ với chủ mới; QR cũ vô hiệu do check-in so khớp `secret_version`.
- **Nhãn hạng vé/ghế**: listing chỉ trả `item_type`, `ref_id`, `seat_id` (snapshot từ Ticket). Nhãn người đọc được nằm ở event-service, frontend tra qua API công khai `GET /v1/events/{id}/seats` (ADR-0019). Không thêm gọi đồng bộ sang event-service.

## Thay đổi hợp đồng (additive)

API nội bộ Ticket `freeze`/`unfreeze` trả thêm `item_type`, `ref_id`, `seat_id`; trạng thái binding mới `TRANSFERRED` (409 `FREEZE_TRANSFERRED`). `event-contracts` không đổi.

## Chưa làm / việc theo sau

`event-contracts` trên main chưa có `ResaleRefundRequested` và `RefundCompleted` v2 dù #82 đã đóng. Vì vậy mọi nhánh cần hoàn tiền (thanh toán đến muộn, listing không còn bán được, thanh toán trùng, chuyển quyền thất bại) chỉ ghi `REFUND_REQUIRED` hoặc vào DLQ, **không phát yêu cầu hoàn tiền**. Cần thêm hợp đồng (Tuấn) rồi một task nhỏ phát yêu cầu từ các đơn `REFUND_REQUIRED`.
