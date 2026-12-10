---
title: Chính sách giữ ghế và phòng chờ
source: adr-0002
source_url: docs/adr/0002-oversell-defense.md
---

# Chính sách giữ ghế và phòng chờ

## Phòng chờ khi mở bán

Với sự kiện đông người mua, người dùng được xếp vào phòng chờ (hàng đợi) trước khi vào trang chọn ghế. Hệ thống cho người dùng vào theo lượt để tránh quá tải. Vị trí trong hàng được cập nhật trực tiếp trên màn hình. Khi tới lượt, người dùng nhận quyền vào trang chọn ghế; không có quyền này thì không giữ ghế được.

## Thời gian giữ ghế

Ghế đã chọn được giữ riêng cho người dùng trong 10 phút. Khi người dùng tạo đơn và chuyển sang bước thanh toán, thời gian giữ được gia hạn một lần thành 15 phút. Hết thời gian mà chưa thanh toán thì ghế được trả lại để người khác mua.

## Giữ nhiều ghế cùng lúc

Khi chọn nhiều ghế trong một lần, hệ thống giữ tất cả hoặc không giữ ghế nào. Nếu chỉ một ghế trong nhóm đã có người khác giữ, cả yêu cầu bị từ chối và người dùng cần chọn lại, để không bao giờ có đơn chỉ giữ được một phần số ghế.

## Không bán trùng ghế

Mỗi ghế của một sự kiện chỉ có thể ở trạng thái đang giữ hoặc đã bán cho đúng một đơn. Cơ sở dữ liệu có ràng buộc duy nhất làm chốt chặn cuối, nên kể cả khi rất nhiều người bấm cùng lúc thì một ghế cũng không bị bán cho hai người.

## Giới hạn số vé mỗi người

Giới hạn số vé khác nhau theo từng đợt mở bán và được ghi trên trang sự kiện. Một số sự kiện yêu cầu xác minh danh tính trước khi mua và giới hạn số vé theo mỗi người đã xác minh.
