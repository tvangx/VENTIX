---
title: Chính sách sàn bán lại vé
source: adr-0017
source_url: docs/adr/0017-escrow-release-policy.md
---

# Chính sách sàn bán lại vé

## Đăng bán lại vé

Người dùng không đi được có thể bán lại vé qua sàn bán lại chính thức của nền tảng. Mỗi vé chỉ có một tin đăng bán đang hoạt động. Trong lúc đăng bán, vé bị tạm khóa: người bán không dùng vé đó để vào cửa và không đăng bán vé đó ở tin khác. Người bán có thể hủy tin đăng khi chưa có người mua giữ chỗ; hủy xong thì vé được mở khóa.

## Giá bán lại tối đa

Giá bán lại tối đa bằng 120% giá gốc của vé. Giá gốc lấy từ dữ liệu vé của nền tảng, người bán không tự khai.

## Mua vé bán lại

Giá và người bán luôn lấy từ tin đăng phía hệ thống. Khi người mua đặt mua, tin đăng được giữ cho người đó và ẩn khỏi tìm kiếm. Người mua có 15 phút để thanh toán; quá thời gian thì đơn hết hạn và tin đăng mở lại cho người khác.

## Chuyển quyền sở hữu vé

Sau khi người mua thanh toán thành công, vé được chuyển sang tài khoản người mua và có mã mới. Mã QR cũ của người bán hết hiệu lực, nên ảnh chụp mã cũ không vào cửa được.

## Giữ tiền trung gian và giải ngân

Tiền của người mua được nền tảng giữ trung gian. Tiền chỉ được giải ngân cho người bán khi người mua check-in thành công tại sự kiện, hoặc 24 giờ sau khi sự kiện kết thúc, tùy điều kiện nào đến trước. Sự kiện bị hủy thì không giải ngân mà hoàn tiền cho người mua.

## Khiếu nại

Người mua có thể mở khiếu nại về giao dịch bán lại. Khi khiếu nại đang mở, tiền không được giải ngân cho người bán cho đến khi quản trị viên xử lý xong. Nếu quản trị viên quyết định hoàn tiền cho người mua, vé bị thu hồi và không trả lại cho người bán (trừ vé đã check-in hoặc đã được bán tiếp).

## Phí và chi trả cho người bán

Nền tảng thu phí 5% trên giá bán lại; người bán nhận số tiền sau khi trừ phí. Người bán cần đăng ký tài khoản ngân hàng nhận tiền trong hồ sơ. Quản trị viên duyệt và chuyển khoản thủ công, sau đó người bán nhận thông báo đã chi trả. Khoản chi trả có thể bị tạm giữ để kiểm tra; khi đó người bán nhận thông báo và có thể liên hệ bộ phận hỗ trợ.
