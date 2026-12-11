# ADR-0030 — Đối soát quỹ sàn theo cổng, phí cổng (MDR), chênh lệch và thông báo payout

Ngày 2026-12-11. Trạng thái: **Đã chấp nhận** (chủ dự án cho phép tự quyết các chính sách dưới đây, không cần Tuấn duyệt thêm). Liên quan: ADR-0012, ADR-0020, ADR-0022, ADR-0024, ADR-0025, T-406, S-501.

## Quyết định

### 1. Phải thu theo từng cổng

- `ledger_entries.provider` (`VNPAY|MOMO|MOCK`, chỉ cho `PROVIDER_RECEIVABLE`). Finance consume `PaymentSucceeded` (đã có trên `payment.events`) và lưu `payment_providers(payment_id → provider)` (idempotent, bản gửi lại bị bỏ qua).
- `OrderConfirmed` ghi nợ `PROVIDER_RECEIVABLE` đúng cổng của `payment_id`. Nếu cổng chưa về (hai topic khác nhau) handler ném lỗi thường để Inbox thử lại, không ghi sai cổng. Hoàn tiền ghi có đúng cổng của đơn; accrual resale dùng cổng của `payment_id` escrow.
- Dòng cũ (trước migration) và dòng không tìm thấy cổng có `provider = NULL` ("chưa phân bổ"). Đối soát cổng X dùng số dư X trước, phần thiếu mới được bù từ nhóm NULL; **không bao giờ** dùng số dư của cổng khác. Một khoản MOCK không xoá nợ VNPAY.

### 2. Phí cổng (MDR)

- `POST /v1/admin/finance/settlements` nhận thêm `fee_amount_vnd` (chuỗi số nguyên VND ≥ 0, mặc định `"0"`). Bút toán `PROVIDER_SETTLEMENT` cân: Nợ `PLATFORM_CASH` amount + Nợ `PAYMENT_GATEWAY_FEE_EXPENSE` fee / Có `PROVIDER_RECEIVABLE` (đúng cổng) amount + fee. Tài khoản mới `PAYMENT_GATEWAY_FEE_EXPENSE` (chi phí, số dư nợ); trigger cân đối sổ cái giữ nguyên.
- Điều kiện: `amount + fee ≤ phải thu khả dụng của cổng` (409 `EXCEEDS_PROVIDER_RECEIVABLE`). `(provider, bank_reference)` vẫn duy nhất; Idempotency-Key tính cả `fee_amount_vnd`.
- `period_end` không ở tương lai, `period_start ≤ period_end` (400 `INVALID_PERIOD`). Overview thêm `provider_receivable_by_provider`, `provider_receivable_unallocated_vnd`, `payment_gateway_fee_expense_vnd`.

### 3. Bản ghi chênh lệch

- `REFUND_AMOUNT_MISMATCH` vẫn không đảo bút toán tự động, nhưng nay lưu `finance_discrepancies` (khử trùng theo `refund_id`) cùng audit cũ. `GET /v1/admin/finance/discrepancies?kind&cursor&limit` (Admin, cursor theo `(created_at,id)`).

### 4. Payout resale

- Cursor không phải UUID trả 400 `INVALID_CURSOR`; danh sách sắp `created_at DESC, id DESC` (cursor ổn định, có index). `bank_code` của người bán được trim + viết hoa như organizer.
- Người bán chưa có tài khoản khi escrow vào hàng chờ: finance phát `ResalePayoutAccountRequired` (resale.events, đúng một lần cho mỗi payout) → Notification nhắc đăng ký.

### 5. Payout organizer

- `payouts.event_title`: snapshot từ `events_ref` khi tạo payout (backfill migration), trả ở `PayoutResponse.event_title`. Hợp đồng event không mang tên organizer nên **chưa có** `organizer_name`.
- Hợp đồng additive `OrganizerPayoutStatusChanged` (`APPROVED|HELD|HOLD_RELEASED|REJECTED|CANCELLED|PAID`, `transition_id` riêng từng lần, `recipient_user_id` = người yêu cầu payout) và `OrganizerClawbackCreated`, trên `payment.events` (không thêm topic/hạ tầng). Phát qua Outbox cùng transaction (kể cả tạm giữ tự động do hoàn tiền). Không mang lý do hoặc tài khoản. Notification (nay subscribe thêm `payment.events`) dùng 7 mẫu tiếng Việt, khử trùng theo `transition_id`/`clawback_id`.

## Không làm

- Không tự cấp quỹ giả lập `DEMO_SIMULATED`; vẫn chặn `INSUFFICIENT_PLATFORM_CASH`. Không đổi cách giải ngân.
- Không backfill cổng cho dòng cũ (không có dữ liệu để suy ra); chúng nằm ở nhóm chưa phân bổ.
- Chưa có `organizer_name`, và chưa thông báo cho Ban tổ chức khi sự kiện bị huỷ làm payout chuyển trạng thái (đường `EventCancelled`).
- Phí cổng chưa vào báo cáo thuế/VAT; cần kế toán xác nhận.
