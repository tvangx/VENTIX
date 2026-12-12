# ADR-0031: Đối soát payment với cổng thanh toán

- **Trạng thái:** Đã chấp nhận — chủ dự án cho phép tự quyết các chính sách bên dưới (phiên `feat/payment-gateway-reconcile`, 2026-12-11).
- **Liên quan:** ADR-0005, ADR-0009, ADR-0020; `architecture-v2.md` mục "Reconciliation". Không đổi `event-contracts`.
- **Sửa đổi:** ADR-0036 thay cách xử lý `NOT_FOUND_AT_GATEWAY` của payment đã quá hạn (mục 5).

## Bối cảnh

Payment chỉ chuyển trạng thái khi nhận IPN (hoặc mock worker). Nếu IPN không tới (tunnel rớt, deploy giữa lúc VNPay retry, lỗi mạng), payment kẹt `PENDING`: khách đã trả tiền mà đơn không được xác nhận, hoặc payment chặn lần thanh toán mới. Bảng `reconciliation_runs` có sẵn từ T-302 nhưng chưa có code dùng; kiến trúc hứa đối soát mỗi 5 phút.

## Quyết định

1. **Job định kỳ, bật bằng cờ.** `PAYMENT_RECONCILIATION_ENABLED` (mặc định `false`). Mỗi `PAYMENT_RECONCILIATION_INTERVAL_SEC` (300 s, jitter ±10%) quét payment `PENDING` có `created_at` cũ hơn `..._PENDING_AFTER_SEC` (300 s), mới hơn `..._MAX_AGE_HOURS` (72 h), chưa hỏi lại trong `..._RECHECK_SEC` (900 s). Lô tối đa `..._BATCH_SIZE`; chọn và đánh dấu `last_reconciled_at` trong một câu `UPDATE ... FOR UPDATE SKIP LOCKED` để không hỏi lặp và không bị payment "kẹt mãi" làm đói payment mới.
2. **Một đường ghi duy nhất.** Kết quả cổng (PAID/FAILED) được đưa vào `PaymentService.receive` — đúng hàm IPN và mock worker dùng: khóa dòng, kiểm provider/số tiền, cập nhật có điều kiện `status='PENDING' AND version`, `payment_transactions` unique, Outbox `PaymentSucceeded/PaymentFailed` cùng transaction. IPN và đối soát chạy đua → một bên nhận mã `02`, không phát event thứ hai. Không có `UPDATE payments` nào khác.
3. **Chỉ một leader.** Mỗi lần chạy giành `pg_try_advisory_lock` trên một connection riêng; instance khác bỏ qua (lịch) hoặc trả 409 (thủ công). Giữ khóa nên mọi dòng `RUNNING` còn lại là của instance đã chết và bị đổi thành `ABORTED`.
4. **Giới hạn tốc độ** gọi cổng `PAYMENT_RECONCILIATION_RATE_PER_SEC` (mặc định 2/s, tài liệu VNPay không nêu hạn mức; mã 94 là "trùng yêu cầu trong cửa sổ thời gian" nên không hỏi lại cùng payment trong `RECHECK_SEC`).
5. **Phân loại chênh lệch** (bảng `payment_reconciliation_discrepancies`, UNIQUE `(payment_id, kind)`; phát hiện lại chỉ tăng `seen_count`):
   - `STATUS_MISMATCH` (resolution `APPLIED`): cổng báo thành công/thất bại, local còn PENDING; đã sửa qua đường IPN.
   - `AMOUNT_MISMATCH` (`OPEN`): số tiền cổng ≠ local → **không tự áp dụng**, chờ người xử lý.
   - `NOT_FOUND_AT_GATEWAY` (`OPEN`): cổng không có giao dịch **và** payment đã hết hạn quá ngưỡng. Chưa hết hạn thì tính là khớp (khách chưa mở trang cổng). Không tự chuyển FAILED: tránh phát `PaymentFailed` muộn cho đơn đã hết hạn/huỷ; payment hết hạn dù sao không còn chặn thanh toán mới vì payable đã hết hạn.
   - `GATEWAY_ATTENTION` (`OPEN`): VNPay báo trạng thái 04 (đã trừ tiền khách nhưng giao dịch không thành công) hoặc 07 (nghi gian lận) → cần người xem, không tự áp dụng.
   - Câu trả lời cổng không dùng được (sai chữ ký, sai tham chiếu, mã khác, lỗi mạng/timeout) → đếm `errored`, **không đổi trạng thái**.
   - Thanh toán đến muộn sau khi đơn hết hạn vẫn theo ADR-0009 C3: booking phát `OrderCancelled LATE_PAYMENT` → refund tự động; đối soát không thêm nhánh riêng.
6. **Số liệu run:** `scanned`, `matched` (cổng đồng ý trạng thái PENDING), `mismatched` (mọi chênh lệch phát hiện, gồm đã sửa), `applied` (đã sửa qua đường IPN), `errored`. `details.by_kind` đếm theo loại.
7. **Kích hoạt thủ công** `POST /v1/admin/payment-reconciliation/run`: `202` bất đồng bộ, `Idempotency-Key` bắt buộc (bảng `reconciliation_requests`, cùng key → cùng phản hồi; khác người dùng → 422), cooldown `..._MANUAL_COOLDOWN_SEC` (429 + `retry_after_seconds`), 409 nếu đang có lần chạy, ghi `AuditRecorded` qua Outbox. Hoạt động cả khi cờ lịch đang tắt. Chỉ **ADMIN toàn hệ thống**: ADMIN có `organizer_id` bị 403 vì payments không có tenant.
8. **Adapter.** `IPaymentAdapter.queryPayment` mới. VNPay dùng `querydr` (cùng endpoint JSON và chữ ký `|` như refund), `vnp_TransactionDate` = `vnp_CreateDate` của lần tạo link (đọc từ `redirect_url` đã lưu). Mock trả kết quả định sẵn trong `mock_data` (chưa đến hạn → PENDING).
9. **Refund view / audit.** Danh sách refund trả thêm `purpose`, `order_id`, `resale_order_id`, lọc `order_id`; sắp xếp mới nhất trước (cursor là `id` cuối trang, trang sau lấy `id` nhỏ hơn; cursor kiểu cũ vẫn hợp lệ). Bỏ `AuditRecorded` cho thao tác đọc thuần (`refund.list`, `refund.batch.read`) vì mỗi lần mở trang sinh một event trong Outbox; thao tác ghi (create, batch.create, retry, reconciliation.run) vẫn audit.

## Chưa xác minh với sandbox thật

Đọc tài liệu chính thức ngày 2026-12-11. Còn mở: (a) thuật toán băm querydr (đang dùng HMAC-SHA512 như refund; tài liệu ghi `hashWithSecureType`), (b) `vnp_Amount` trong phản hồi có ×100 hay không (đang giả định ×100 như IPN; lệch thì thành `AMOUNT_MISMATCH` mở, không áp dụng sai), (c) merchant có quyền gọi querydr trên endpoint `merchant_webapi`, (d) hạn mức gọi. Mọi phản hồi sai chữ ký/sai tham chiếu đều bị bỏ. Cần Tuấn chạy thử với credential sandbox trước khi bật cờ ở môi trường thật.

## Hệ quả

- (+) IPN rớt không còn làm kẹt đơn; chênh lệch số tiền/không tồn tại được ghi lại cho Admin thay vì im lặng.
- (+) Không thêm đường ghi, không đổi hợp đồng Kafka.
- (−) Crash giữa `receive` và ghi dòng chênh lệch (cửa sổ rất ngắn) làm mất bản ghi `STATUS_MISMATCH` dù trạng thái đã đúng; số liệu run vẫn đúng với lần chạy hoàn tất, payment đã `SUCCEEDED` nên không bị quét lại.
- (−) Payment PENDING hết hạn không có ở cổng ghi một dòng `NOT_FOUND_AT_GATEWAY` mở, nhiễu nếu khách bỏ giỏ hàng hàng loạt; Admin lọc theo run. Có thể thêm trạng thái "đã xem" sau.
- Đề xuất sự kiện mới (không thêm trong PR này): `PaymentReconciled`/cảnh báo cho finance/notification khi có chênh lệch `OPEN`.
