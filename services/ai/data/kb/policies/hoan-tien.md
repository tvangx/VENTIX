---
title: Chính sách hoàn tiền
source: adr-0020
source_url: docs/adr/0020-refund-delivery-uncertainty.md
---

# Chính sách hoàn tiền

## Khi nào được hoàn tiền

Nền tảng tự động hoàn tiền trong các trường hợp: ban tổ chức hủy sự kiện, hoặc tiền thanh toán về sau khi đơn đã hết hạn hay đã bị hủy. Người dùng không cần gửi yêu cầu trong các trường hợp này.

## Sự kiện bị hủy

Khi ban tổ chức hủy sự kiện, mọi đơn đã thanh toán của sự kiện được hoàn tiền tự động. Vé của sự kiện đã hủy không còn dùng được để vào cửa. Vé mua lại qua sàn bán lại mà tiền còn đang được nền tảng giữ trung gian cũng được hoàn cho người mua.

## Hoàn toàn bộ, không hoàn một phần

Mỗi khoản thanh toán chỉ được hoàn một lần và hoàn toàn bộ số tiền. Nền tảng hiện chưa hỗ trợ hoàn một phần đơn hàng.

## Thời gian xử lý hoàn tiền

Lệnh hoàn tiền được gửi tới cổng thanh toán VNPay. Đơn chỉ chuyển sang đã hoàn tiền khi cổng thanh toán xác nhận thành công. Nếu cổng thanh toán chưa phản hồi rõ ràng, nền tảng đối soát lại và không gửi lệnh hoàn thứ hai cho cùng khoản tiền; một số trường hợp cần nhân viên đối soát thủ công nên có thể lâu hơn. Thời gian tiền về tài khoản còn phụ thuộc ngân hàng của người dùng.
