---
title: Chính sách thanh toán đơn hàng
source: adr-0009
source_url: docs/adr/0009-post-payment-flow.md
---

# Chính sách thanh toán đơn hàng

## Phương thức thanh toán

Người dùng thanh toán qua cổng VNPay. Giá hiển thị là giá cuối cùng, tính bằng VND. Đơn chỉ được xác nhận sau khi nền tảng nhận được kết quả thanh toán thành công từ cổng thanh toán.

## Thanh toán thất bại

Thanh toán thất bại (ví dụ nhập sai OTP) không làm hủy đơn. Đơn vẫn được giữ và người dùng có thể thanh toán lại cho đến khi đơn hết hạn. Mỗi đơn chỉ có tối đa một lượt thanh toán đang xử lý tại một thời điểm.

## Đơn hết hạn

Mỗi đơn có thời điểm hết hạn, trùng với thời gian giữ ghế. Thời hạn này cũng được gửi sang cổng thanh toán để giao dịch không được chấp nhận sau khi đơn hết hạn. Hết hạn mà chưa thanh toán thành công thì đơn bị hủy, ghế được trả lại và người dùng cần đặt đơn mới.

## Tiền về sau khi đơn đã hết hạn

Nếu tiền về sau khi đơn đã hết hạn hoặc đã bị hủy, hệ thống tự động hoàn lại toàn bộ số tiền đó. Đơn không được khôi phục, vì ghế có thể đã được bán cho người khác.

## Sau khi thanh toán thành công

Khi đơn được xác nhận, hệ thống phát vé vào mục "Vé của tôi", xác nhận merch đã đặt kèm, ghi nhận doanh thu và gửi thông báo xác nhận cho người mua. Các bước này chạy tự động và chỉ chạy một lần cho mỗi đơn, kể cả khi thông báo thanh toán đến nhiều lần.

## Trạng thái của đơn

Đơn đi qua các trạng thái: chờ xử lý, chờ thanh toán, đã xác nhận. Đơn có thể kết thúc ở trạng thái hết hạn, thất bại hoặc đã hủy. Đơn đã xác nhận có thể chuyển sang đã hoàn tiền. Đơn hết hạn hoặc đã hủy mà vẫn nhận được tiền sẽ chuyển sang cần hoàn tiền rồi đã hoàn tiền.
