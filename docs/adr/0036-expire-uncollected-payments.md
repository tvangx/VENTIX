# ADR-0036: Đóng payment quá hạn mà cổng chưa thu tiền

- **Trạng thái:** Đã chấp nhận — người dùng yêu cầu sửa ngay, agent tự chọn chính sách bảo thủ (phiên sửa lỗi F-4).
- **Ngày:** 2026-12-12
- **Người quyết định:** agent theo ủy quyền; Tuấn xem lại khi review PR.
- **Liên quan:** ADR-0009 (C3, thanh toán đến muộn), ADR-0031 (đối soát, sửa mục 5), ADR-0035 (cổng giả). Không đổi `event-contracts`, OpenAPI hay schema DB.

## Bối cảnh

Đơn hết hạn giữ (booking chuyển `EXPIRED`) mà khách chưa từng mở cổng thì payment vẫn `PENDING` mãi. Đối soát quét lại mỗi chu kỳ và ghi `NOT_FOUND_AT_GATEWAY` / `OPEN` không bao giờ đóng (phát hiện F-4 khi chạy demo luồng tiền 2026-12-12). ADR-0031 cố ý không tự chuyển trạng thái để tránh phát `PaymentFailed` muộn và vì sợ mất đường nhận tiền đến muộn.

## Quyết định

1. **Điều kiện đóng** (đủ cả ba, kiểm tra trong một câu `UPDATE`, dùng đồng hồ DB):
   - payment còn `PENDING` và `expires_at` + `PAYMENT_RECONCILIATION_EXPIRY_GRACE_SEC` (mặc định 1800 s) đã qua;
   - cổng trả lời chắc chắn chưa thu tiền **ngay trong lần đối soát này**: không có giao dịch (`NOT_FOUND`, VNPay mã 91 đúng chữ ký và tham chiếu) hoặc giao dịch chưa hoàn tất (`PENDING`, trạng thái 01);
   - không có chênh lệch `OPEN` loại `AMOUNT_MISMATCH` hoặc `GATEWAY_ATTENTION`.
2. **Trạng thái cuối là `EXPIRED`** (CHECK của `payments.status` đã cho phép, không cần migration). Không dùng `FAILED` để phân biệt "cổng từ chối" với "đã đóng vì quá hạn, tiền vẫn có thể đến".
3. **Không phát event.** Đơn đã tự hết hạn ở booking/resale; không ai cần `PaymentFailed`.
4. **Chênh lệch** `NOT_FOUND_AT_GATEWAY` được ghi (hoặc đổi từ `OPEN`) thành `APPLIED`, `detail.applied_via = "expiry"`, cùng transaction với việc đóng. `EXPIRED` không còn là ứng viên đối soát.
5. **IPN thành công đến muộn** (chữ ký đúng) vẫn được nhận từ `EXPIRED`: → `SUCCEEDED`, ghi `payment_transactions`, phát `PaymentSucceeded` qua Outbox. Booking/resale thấy đơn đã hết hạn và yêu cầu hoàn tiền như ADR-0009/0023; sự kiện đã hủy thì tạo refund ngay. IPN thất bại đến muộn trả `02`, không đổi gì.
6. **IPN thành công nhưng sai số tiền** trên payment `EXPIRED`: trả `04`, mở lại thành `PENDING` để đối soát ghi `AMOUNT_MISMATCH` cho người xử lý (giống hành vi trước đây).
7. Lỗi mạng, timeout, sai chữ ký, mã khác: giữ nguyên. `AMOUNT_MISMATCH` và trạng thái 04/07 vẫn do người xử lý.

## Phương án đã cân nhắc

- **Đóng theo đồng hồ, không hỏi cổng:** bỏ — có thể đóng payment đã bị trừ tiền mà chưa có IPN.
- **Chỉ đóng khi `NOT_FOUND`:** bỏ — payment mở trang cổng rồi bỏ ngỏ vẫn treo `PENDING` mãi. Đóng cả trạng thái 01 không mất tiền vì đường nhận tiền đến muộn vẫn mở.
- **Phát `PaymentFailed`:** bỏ — thông báo muộn, sai nghĩa cho đơn đã hết hạn.

## Hệ quả (tốt / xấu / việc phải làm thêm)

- (+) Payment bỏ ngỏ có trạng thái cuối; lịch sử đối soát hết nhiễu từ `NOT_FOUND_AT_GATEWAY`.
- (−) Sau khi `EXPIRED`, hệ thống không chủ động hỏi cổng nữa: nếu cổng thu tiền **và** IPN không bao giờ tới sau ân hạn thì chỉ phát hiện qua file đối soát của cổng. Ân hạn mặc định 30 phút sau hạn giữ đơn (cổng từ chối thanh toán sau `vnp_ExpireDate`) để giảm rủi ro; tăng biến nếu cổng xử lý chậm.
- (−) Chỉ đóng khi job đối soát chạy (`PAYMENT_RECONCILIATION_ENABLED`). Payment đã cũ hơn `..._MAX_AGE_HOURS` không được quét nên giữ `PENDING`; dữ liệu cũ dạng này cần xử lý tay.
- (−) Ý nghĩa VNPay mã 91/trạng thái 01 chưa kiểm chứng với sandbox thật (cùng danh sách mở của ADR-0031).
- AMOUNT_MISMATCH và REVERSAL (chênh lệch `OPEN` chờ người) vẫn được quét lại mỗi chu kỳ; đánh dấu "đã xử lý" là việc riêng.
