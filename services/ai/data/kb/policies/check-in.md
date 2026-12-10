---
title: Chính sách vé điện tử và check-in
source: adr-0007
source_url: docs/adr/0007-offline-checkin-plan-a.md
---

# Chính sách vé điện tử và check-in

## Vé điện tử và mã QR động

Vé nằm trong mục "Vé của tôi". Mỗi vé có mã QR tự đổi sau mỗi 30 giây, nên ảnh chụp màn hình không dùng được để vào cửa. Người dùng mở ứng dụng và đưa mã QR đang hiển thị cho nhân viên soát vé.

## Soát vé khi mất mạng

Thiết bị của nhân viên soát vé tải trước danh sách vé của đúng sự kiện và cổng được phân công. Danh sách này được mã hóa và chỉ dùng được trong thời gian ngắn. Nhờ vậy nhân viên vẫn soát vé được khi khu vực sự kiện mất mạng. Khi có mạng trở lại, thiết bị tự đồng bộ kết quả soát vé.

## Vé đã dùng hoặc dùng trùng

Mỗi vé chỉ vào cửa được một lần. Nếu cùng một vé được quét ở hai cổng khác nhau trong lúc mất mạng, hệ thống phát hiện khi các thiết bị đồng bộ và ghi nhận để ban tổ chức xử lý.

## Nhân viên soát vé

Chỉ nhân viên được ban tổ chức phân công vào cổng của sự kiện mới tải được danh sách vé để soát. Khi bị thu hồi phân công, nhân viên không tải được danh sách mới.
