---
title: Chính sách tài khoản, phân quyền và bảo mật phiên
source: adr-0004
source_url: /account
---

# Chính sách tài khoản, phân quyền và bảo mật phiên

## Phân quyền tài khoản trên hệ thống

Tài khoản trên VENTIX được phân nhóm quyền theo vai trò sử dụng: khách hàng mua vé và quản lý vé điện tử trong mục "Vé của tôi", đơn vị tổ chức sự kiện truy cập cổng quản trị (`/organizer`), nhân viên soát vé sử dụng ứng dụng kiểm tra tại cổng, và quản trị viên thực hiện phê duyệt, đối soát. Mỗi vai trò chỉ được thao tác trong phạm vi dữ liệu được cấp phép.

## Bảo mật phiên đăng nhập và khóa tài khoản

Phiên đăng nhập được xác thực bằng token ngắn hạn kết hợp cơ chế làm mới phiên an toàn. Người dùng có thể chủ động đăng xuất bất kỳ lúc nào trên trình duyệt. Nếu tài khoản vi phạm điều khoản sử dụng hoặc phát hiện hành vi gian lận, quản trị viên có quyền tạm khóa; tài khoản bị khóa sẽ không thể đăng nhập hay thực hiện giao dịch mới.

## Hồ sơ cá nhân và mã hóa dữ liệu nhạy cảm

Người dùng quản lý thông tin hồ sơ trong trang tài khoản (`/account`). Các dữ liệu định danh (như số CCCD phục vụ xác thực chống đầu cơ) và thông tin ngân hàng lưu trong hồ sơ đều được mã hóa trên máy chủ; chỉ chủ sở hữu tài khoản mới có quyền xem hoặc cập nhật.
