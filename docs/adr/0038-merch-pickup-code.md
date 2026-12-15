# ADR-0038: Nhận merch tại quầy bằng mã theo đơn

- **Trạng thái:** Đề xuất (Vũ chọn cách làm ngày 2026-12-13, chờ Tuấn xem)

## Bối cảnh

Merch nhận tại quầy của sự kiện, nhưng khách chưa có gì để chứng minh đã mua và quầy không biết phải đưa món nào. Vé đã có QR riêng; đơn chỉ mua merch thì không có vé.

## Quyết định

1. Mỗi đơn có merch được cấp **một mã ngẫu nhiên** 10 ký tự, tách khỏi QR vé. QR chứa `VENTIX-MERCH:<mã>`; dưới QR có mã để gõ tay. Máy soát vé và quầy merch nhận ra mã của nhau và báo đúng lý do từ chối.
2. Quầy phát **cả đơn một lần**. Chuyển trạng thái bằng cập nhật có điều kiện nên hai quầy cùng quét chỉ một quầy thành công.
3. Đơn hoàn tiền thì mã bị hủy, kể cả khi sự kiện hoàn tiền đến trước sự kiện thanh toán.
4. Người phát là `ORGANIZER` của sự kiện hoặc `STAFF` được phân công cổng ở sự kiện đó. Dùng lại phân công cổng, chưa có phân công riêng cho quầy merch.
5. Phát merch luôn cần mạng.

## Hệ quả

- Không đổi hợp đồng Kafka: merch đọc `OrderConfirmed` và `RefundCompleted` có sẵn.
- Mã không đổi theo thời gian, nên ảnh chụp màn hình vẫn dùng được và ai có mã đều nhận được hàng. Giao diện có nhắc khách không gửi cho người khác.
- Chưa có phát từng phần, hoàn tác khi bấm nhầm, hay chặn hoàn tiền sau khi đã nhận hàng.
