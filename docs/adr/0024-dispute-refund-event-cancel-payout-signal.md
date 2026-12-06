# ADR-0024 — Hoàn tiền khiếu nại, sự kiện hủy và tín hiệu giải ngân resale

Ngày 2026-12-06. Trạng thái: **Đã chấp nhận** (người giao việc ủy quyền quyết định và yêu cầu triển khai ngày 2026-12-06; phương án dưới là phương án được khuyến nghị, đổi được bằng ADR mới). Liên quan: ADR-0016, ADR-0017, ADR-0023, S-501.

## Quyết định

1. **Khiếu nại kết thúc bằng hoàn tiền người mua → vé bị thu hồi, không trả lại người bán.** Admin chọn `REFUND`: đơn sang `REFUND_REQUIRED` (`ADMIN_DISPUTE`), Resale phát `ResaleRefundRequested` cho khoản thanh toán của đơn; escrow giữ `HELD` và `disputed` nên không giải ngân được. Khi Payment hoàn xong (`ResaleRefundCompleted`): đơn và escrow `REFUNDED`; **Ticket** nhận chính sự kiện đó, nếu đơn đã chuyển quyền và vé còn thuộc người mua ở trạng thái `ACTIVE`/`FROZEN` thì đặt `REFUNDED`, thu hồi secret và phát `TicketRevoked` (reason `REFUNDED`); Resale hủy listing còn mở của vé (đường `TicketRevoked` sẵn có). Vé đã check-in hoặc đã bán tiếp cho người khác giữ nguyên. Không cần hợp đồng mới.
2. **Sự kiện hủy → hoàn tiền escrow còn giữ.** Khi nhận `EventCancelled`, mọi escrow `HELD` của sự kiện (đơn `PAID`/`COMPLETED`) chuyển đơn sang `REFUND_REQUIRED` (`EVENT_CANCELLED`) và phát `ResaleRefundRequested`. Cờ hủy được ghi cả khi chưa từng thấy sự kiện; job giải ngân không giải ngân theo thời gian cho sự kiện đã hủy; thanh toán đến sau khi sự kiện hủy bị hoàn. Escrow đã `RELEASED` trước khi biết sự kiện hủy không bị đụng tới (cửa sổ đua giữa job và message hủy là chấp nhận được và nhỏ).
3. **Tín hiệu giải ngân:** hợp đồng mới `ResaleEscrowReleased` (v1, `resale.events`, key `listing_id`: `escrow_id`, `resale_order_id`, `listing_id`, `payment_id`, `seller_id`, `amount_vnd`, `reason` ∈ `BUYER_CHECKED_IN | EVENT_ENDED | ADMIN`), phát đúng một lần cùng transaction với `RELEASED` (job và quyết định ADMIN). Đây là điểm nối cho finance/payout.

## Cập nhật: chi trả đã làm (ADR-0025)

Chi trả cho người bán đã được triển khai ở finance theo ADR-0025 (Admin duyệt và chuyển khoản thủ công, phí 5%).

## Đã từng treo (nay đã chốt)

Chi trả thực tế cho người bán. Finance (T-406) hiện chỉ chi trả cho Organizer. Chi trả cho người bán cần: tài khoản nhận tiền của người dùng (PII, mã hóa như `organizer_payout_accounts`), phí nền tảng trên resale (kiến trúc nhắc `platform_fee_vnd`, hiện bằng 0), sổ cái và quy trình duyệt/chuyển khoản. Tín hiệu `ResaleEscrowReleased` đã sẵn để nối khi chốt các điểm này.
