# ADR-0034 — Chặn hoàn tiền đơn gốc khi vé đã bán lại (B-02)

Ngày 2026-12-11. Trạng thái: **Đã chấp nhận** (người giao việc chọn hướng 1). Liên quan: ADR-0010, ADR-0023, ADR-0024, ADR-0025; báo cáo `docs/test-reports/e2e-roles-2026-12-11.md` mục B-02.

## Bối cảnh

Admin hoàn tiền đơn gốc (`POST /v1/admin/refunds`) sau khi một vé đã bán lại: ticket-service thu hồi cả vé đã sang tên (người mua resale mất vé), đơn resale vẫn `COMPLETED` và payout cho người bán vẫn được chi → người bán nhận cả hoàn tiền lẫn payout.

## Quyết định

1. `POST /v1/admin/refunds` trả **409 `REFUND_BLOCKED_RESOLD_TICKET`** nếu có vé của đơn đã sang tên qua resale (`ticket_transfers`) hoặc đang đóng băng cho một tin đăng (`ticket_freezes.status=FROZEN`, tức tin ACTIVE/RESERVED). Không tạo refund, không phát sự kiện.
2. Payment không có dữ liệu vé nên hỏi ticket-service qua API nội bộ mới `GET /v1/internal/orders/{orderId}/resale-state` (khóa `X-Internal-Key`, ADR-0010). Lỗi mạng hoặc phản hồi lạ → **503 `REFUND_CHECK_UNAVAILABLE`** (fail closed). Không đổi `packages/event-contracts`.
3. Kiểm tra chỉ chạy khi chưa có refund cho đơn; gọi lại cùng `Idempotency-Key` hoặc khóa khác sau khi đã có refund thì trả bản ghi cũ, không hỏi lại.
4. **Hoàn tiền cả sự kiện (`refund-batches` và `EventCancelled` tự động) không bị chặn**: sự kiện hủy buộc hoàn mọi vé; ADR-0024 mục 2 đã hoàn escrow resale cho người mua resale, nên người bán không nhận payout song song (trừ escrow đã `RELEASED` trước khi hủy, đã chấp nhận trong ADR-0024). Đây là **giả định**, đổi bằng ADR mới nếu cần.

## Hệ quả và rủi ro còn lại

- Tin đăng ACTIVE chưa ai mua cũng chặn hoàn tiền (bảo thủ, vì ticket không phân biệt ACTIVE/RESERVED); người bán gỡ tin là hết chặn.
- Còn cửa sổ đua rất nhỏ giữa lúc kiểm tra và lúc ghi refund (một đơn resale hoàn tất đúng lúc đó). Phòng thủ sâu phía ticket (không thu hồi vé đã sang tên khi nhận `RefundCompleted`) là việc theo sau.
- Hoàn theo từng vé và hủy/hoàn đơn resale tương ứng: làm sau.
