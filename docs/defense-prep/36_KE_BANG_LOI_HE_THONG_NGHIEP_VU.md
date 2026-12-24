# 36. Luồng nghiệp vụ bằng lời + sơ đồ + câu hỏi kèm trả lời

> Hội đồng **không hỏi từng dòng code**. Họ hỏi: "khách làm X thì hệ thống xử lý thế nào, tuần tự ra sao, có chỗ nào còn thiếu". File này viết đúng theo kiểu đó.
> Mỗi luồng gồm 4 phần: **sơ đồ** → **các bước bằng lời** → **câu cô hay hỏi + câu trả lời** → **📍 code ở đâu** (chỉ để mở khi cô bảo chỉ chỗ).
> Số liệu đã kiểm ở commit `860bead`. Sơ đồ viết bằng Mermaid, mở file bằng preview Markdown trong VS Code để xem hình.

**Mục lục**

1. Mua vé (luồng chính)
2. Mua vé kèm vật phẩm (merch)
3. Không thanh toán / thanh toán thất bại
4. Mua xong muốn hủy vé
5. Tiền về muộn sau khi đơn hết hạn
6. Ban tổ chức hủy sự kiện
7. Mất tin báo thanh toán (đối soát)
8. Luồng tài chính: tiền vào → về ngân hàng → chi trả ban tổ chức
9. Hoàn tiền sau khi đã chi trả cho ban tổ chức (thu hồi)
10. Bán lại vé (resale, phần của Sơn, nắm ý chính)
11. Những thiếu sót của hệ thống, kèm câu trả lời
12. Câu hỏi tổng quát về hệ thống

---

## 1. Luồng mua vé (luồng chính, quan trọng nhất)

```mermaid
flowchart TD
  A["Khách bấm Mua lúc mở bán"] --> B["Kong: định tuyến, giới hạn tốc độ theo IP"]
  B --> C{"Sự kiện bật phòng chờ?"}
  C -- "Có" --> D["Xếp hàng, nhận số thứ tự"]
  D --> E["Mỗi giây hệ thống cho một nhóm đầu hàng vào<br/>tối đa 1000 người cùng lúc trong khu mua"]
  E --> F["Nhận thẻ ra vào, hạn 10 phút"]
  C -- "Không" --> G
  F --> G["Chọn ghế"]
  G --> H{"Ghế còn trống?<br/>Redis kiểm và giữ trong một bước"}
  H -- "Đã có người giữ" --> H1["Báo ghế vừa có người chọn<br/>khách chọn ghế khác"]
  H -- "Trống" --> I["Giữ ghế 10 phút, tối đa 6 ghế mỗi người<br/>sơ đồ ghế của mọi người cập nhật ngay"]
  I --> J["Bấm Thanh toán"]
  J --> K["Booking tính lại giá từ DB<br/>tạo đơn 'Chờ thanh toán', hạn 15 phút"]
  K --> L{"Postgres: ghế đã thuộc đơn khác?"}
  L -- "Có" --> L1["Hủy thao tác, báo ghế không còn"]
  L -- "Không" --> M["Chuyển sang VNPay"]
  M --> N["Khách trả tiền trên VNPay"]
  N --> O["VNPay gọi IPN vào server Payment"]
  O --> P{"Chữ ký đúng? Số tiền đúng?"}
  P -- "Sai" --> P1["Từ chối, không ghi nhận"]
  P -- "Đúng" --> Q["Payment ghi nhận, báo 'Đã thanh toán' qua Kafka"]
  Q --> R["Booking: ghế thành Đã bán, đơn thành Đã xác nhận"]
  R --> S["Booking báo 'Đơn đã xác nhận' qua Kafka"]
  S --> T1["Ticket: phát vé có QR"]
  S --> T2["Finance: ghi sổ doanh thu + VAT"]
  S --> T3["Notification: gửi email biên nhận"]
```

**Các bước bằng lời (nói khi cô hỏi "quy trình mua vé thế nào")**

> "Em kể theo khách An mua vé concert:
>
> 1. **Vào cửa.** Mọi request đi qua Kong. Kong chuyển tới đúng service và chặn spam theo IP.
> 2. **Xếp hàng.** Lúc mở bán có hàng nghìn người, nên An được lấy số thứ tự trong phòng chờ. Mỗi giây hệ thống cho một nhóm đầu hàng vào. Trong khu mua vé không quá 1.000 người cùng lúc. An được vào thì nhận thẻ ra vào có hạn.
> 3. **Giữ ghế.** An chọn ghế A-06. Hệ thống kiểm 'ghế còn trống không' và 'giữ cho An' trong **cùng một bước** trên Redis, nên hai người không thể cùng giữ một ghế. Ghế được giữ 10 phút, mỗi người tối đa 6 ghế.
> 4. **Tạo đơn.** An bấm thanh toán. Booking **tính lại giá từ DB**, không tin giá trình duyệt gửi, rồi tạo đơn 'chờ thanh toán', hạn 15 phút. Lúc ghi vào DB còn một chốt cuối: một ghế chỉ được thuộc một đơn đang hoạt động.
> 5. **Trả tiền.** An sang VNPay trả tiền. VNPay **gọi thẳng vào server** của mình (IPN). Payment kiểm chữ ký, kiểm số tiền, đúng hết mới ghi nhận.
> 6. **Xác nhận.** Payment báo booking. Booking chốt ghế thành 'đã bán', đơn thành 'đã xác nhận', rồi báo tiếp cho Ticket phát vé, Finance ghi sổ, Notification gửi email."

**Câu cô hay hỏi**

**H: Hai người bấm cùng một ghế cùng lúc thì sao?**
Đ: "Redis chạy từng thao tác giữ ghế một cách tuần tự. Người đến trước giữ được, người đến sau nhận báo 'ghế vừa có người chọn' ngay lập tức. Nếu Redis có trục trặc thì Postgres vẫn có ràng buộc 'một ghế chỉ thuộc một đơn đang giữ hoặc đã bán', nên **không bao giờ bán trùng**. Kiểm thử tải cho kết quả bán trùng bằng 0."

**H: Khách bấm thanh toán 2 lần (mạng chậm) có ra 2 đơn không?**
Đ: "Không. Mỗi lần bấm, trình duyệt gửi kèm một mã chống trùng. Server gặp lại mã cũ thì trả lại đúng đơn đã tạo, không tạo đơn mới."

**H: Khách sửa giá trên trình duyệt được không?**
Đ: "Không. Giá luôn lấy từ DB phía server, trình duyệt chỉ gửi mã ghế và mã hạng vé."

**H: Vì sao phải có phòng chờ?**
Đ: "Lúc mở bán, lượng truy cập tăng gấp hàng trăm lần trong vài giây. Không có phòng chờ thì DB và Redis bị dồn tải cùng lúc rồi sập, ai cũng lỗi. Có phòng chờ thì hệ thống chỉ phục vụ số người mà nó chịu được, người khác thấy vị trí và thời gian chờ, và công bằng theo thứ tự đến."

**H: Sao không tin trang VNPay chuyển về mà phải chờ IPN?**
Đ: "Trang chuyển về đi qua trình duyệt nên người dùng sửa được. IPN là VNPay gọi thẳng server sang server, có chữ ký. Vì vậy IPN là nguồn sự thật."

**H: Một service phát vé bị chết thì khách có mất vé không?**
Đ: "Không. Tin 'đơn đã xác nhận' được lưu ở outbox và trong Kafka. Ticket sống lại thì đọc tiếp và phát vé. Khách chỉ nhận vé chậm hơn."

📍 phòng chờ `services/booking/src/queue/lua/queue.lua` · giữ ghế `services/booking/src/seat-hold/lua/hold_seats.lua` · tạo đơn `services/booking/src/checkout/checkout.service.ts` · chốt DB `services/booking/prisma/migrations/20261028152531_booking_schema/migration.sql:151` · IPN `services/payment/src/modules/payments/payment.service.ts` · xác nhận `services/booking/src/orders/order-saga.ts:63-100`

---

## 2. Mua vé kèm vật phẩm (merch)

```mermaid
flowchart TD
  A["Khách checkout vé + áo"] --> B["Booking tạo đơn 'Chờ xử lý'"]
  B --> C["Booking gửi yêu cầu giữ kho áo qua Kafka"]
  C --> D{"Merch còn hàng?"}
  D -- "Còn" --> E["Merch báo đã giữ kho"]
  E --> F["Booking chuyển đơn sang 'Chờ thanh toán'"]
  F --> G["Tiếp tục như luồng 1: VNPay, xác nhận"]
  D -- "Hết" --> H["Merch báo từ chối"]
  H --> I["Booking hủy đơn, nhả ghế"]
```

> "Đơn chỉ có vé thì sang 'chờ thanh toán' ngay. Đơn có vật phẩm thì kho nằm ở service merch, nên booking phải **hỏi giữ kho trước**. Merch giữ được thì đơn mới cho thanh toán. Hết hàng thì hủy đơn và trả ghế. Như vậy khách không bao giờ trả tiền cho món đã hết."

**H: Sao không trừ kho merch thẳng từ booking?**
Đ: "Mỗi service một DB, booking không được đụng DB của merch. Hai bên nói chuyện qua Kafka. Đây là một bước của saga."

📍 `services/booking/src/messaging/stock.handler.ts:39` (giữ kho được → chờ thanh toán), `:58` (hết hàng → hủy)

---

## 3. Không thanh toán / thanh toán thất bại

```mermaid
flowchart TD
  A["Đơn 'Chờ thanh toán', hạn 15 phút"] --> B{"Khách làm gì?"}
  B -- "Trả thất bại: thẻ lỗi, hủy trên VNPay" --> C["Payment ghi nhận thất bại<br/>đơn VẪN giữ, khách thử lại được"]
  C --> B
  B -- "Không trả gì" --> D["Hết 15 phút + 30 giây ân hạn"]
  D --> E["Job quét mỗi giây tìm đơn quá hạn"]
  E --> F["Đơn thành 'Hết hạn'"]
  F --> G["Nhả ghế và kho cho người khác"]
  G --> H["Báo 'Đơn hết hạn' qua Kafka"]
```

> "Thanh toán thất bại thì **không hủy đơn ngay**, vì khách có thể đổi thẻ rồi thử lại trong thời gian còn lại. Hết 15 phút mà chưa trả thì job quét chuyển đơn sang 'hết hạn' và trả ghế lại cho người khác mua."

**H: Sao lại có 30 giây ân hạn?**
Đ: "Để tránh trường hợp khách vừa trả xong ở giây cuối, IPN đang trên đường về mà đơn đã bị đóng. Nếu tiền vẫn về muộn hơn nữa thì có luồng 5 xử lý."

**H: Nhiều server cùng chạy job quét có xử lý trùng một đơn không?**
Đ: "Không. Mỗi lần quét, job khóa các đơn nó lấy và bỏ qua các đơn server khác đang khóa. Việc đổi trạng thái cũng kiểm 'đơn vẫn ở trạng thái cũ' nên không ghi đè lên nhau."

📍 `services/booking/src/orders/order-saga.ts:121-145` · hạn `services/booking/src/config/env.schema.ts:30-31` · thanh toán thất bại không hủy đơn `services/booking/src/messaging/payment.handler.ts:21`

---

## 4. Mua xong muốn hủy vé (câu rất hay bị hỏi)

```mermaid
flowchart TD
  A["Khách đã mua vé, muốn hủy"] --> B{"Lý do?"}
  B -- "Không đi được nữa" --> C["KHÔNG hoàn tiền theo yêu cầu cá nhân"]
  C --> D["Khách đăng bán lại trên sàn resale<br/>giá tối đa 120% giá gốc"]
  D --> E["Có người mua, tiền giữ trung gian"]
  E --> F["Người mua đã quét vé vào cổng<br/>HOẶC sự kiện kết thúc 24 giờ<br/>hệ thống tự giải ngân, người bán nhận tiền trừ phí 5%"]
  B -- "Ban tổ chức hủy sự kiện" --> G["Hoàn tiền TỰ ĐỘNG toàn bộ, xem luồng 6"]
  B -- "Trường hợp đặc biệt: khiếu nại, lỗi hệ thống" --> H["Liên hệ hỗ trợ"]
  H --> I["Admin hoàn tay toàn bộ đơn<br/>có ghi lý do và nhật ký kiểm toán"]
  I --> J["Payment gửi lệnh hoàn sang VNPay"]
  J --> K["VNPay xác nhận thì đơn thành 'Đã hoàn tiền'"]
```

**Câu trả lời mẫu**

> "Thưa cô, theo chính sách hiện tại, **vé đã mua không hoàn theo yêu cầu cá nhân**. Nếu khách không đi được thì khách **đăng bán lại trên sàn resale** của nền tảng. Giá bị giới hạn tối đa 120% giá gốc để chống phe vé. Người mua trả tiền vào tài khoản trung gian. Khi người mua đã quét vé vào cổng, hoặc sau khi sự kiện kết thúc 24 giờ, hệ thống tự giải ngân cho người bán, trừ phí 5%.
> Nền tảng **chỉ hoàn tiền tự động** trong hai trường hợp: ban tổ chức hủy sự kiện, hoặc tiền về sau khi đơn đã hết hạn. Trường hợp đặc biệt như khiếu nại thì **admin hoàn tay** toàn bộ đơn, có ghi lý do và nhật ký kiểm toán."

**H: Sao không cho khách tự hủy?**
Đ: "Ba lý do:

- Bán vé flash sale mà cho tự hủy miễn phí thì phe vé ôm hàng loạt vé rồi hủy những vé không bán được, không mất gì.
- Hoàn tiền qua cổng thanh toán tốn phí và có độ trễ.
- Các nền tảng bán vé thường dùng chuyển nhượng hoặc bán lại thay cho hoàn tiền.

Đây là hướng phát triển. Phần nền đã có sẵn: trạng thái đơn đã cho phép 'đã xác nhận → đã hoàn tiền', payment đã có luồng gửi lệnh hoàn. Còn thiếu nút hủy cho khách và chính sách cụ thể, ví dụ hủy trước 7 ngày thì hoàn 80%."

**H: Hoàn tiền xong thì vé cũ còn dùng được không?**
Đ: "Không. Sau khi hoàn, vé bị thu hồi, quét QR ở cổng sẽ báo không hợp lệ. Phần thu hồi vé do service ticket của Sơn xử lý."

**H: Có hoàn một phần không, ví dụ hoàn 1 trong 3 vé?**
Đ: "Hiện chưa. Mỗi khoản thanh toán chỉ hoàn một lần và hoàn toàn bộ. Đây là giới hạn em đã ghi nhận."

📍 chính sách `services/ai/data/kb/policies/hoan-tien.md:11-19` · admin hoàn `services/payment/src/modules/refunds/refund.controller.ts:117` (chỉ ADMIN) · trạng thái cho phép hoàn `services/booking/src/orders/order-state.ts:7` · trần giá resale `services/resale/src/modules/listings/price-cap.ts:3-12` · thu hồi vé khi hoàn `services/ticket/src/messaging/ticket.handler.ts:416` (lý do `REFUNDED`, hợp đồng `packages/event-contracts/src/events.ts:318-324`)

---

## 5. Tiền về muộn sau khi đơn đã hết hạn

```mermaid
flowchart TD
  A["Đơn đã 'Hết hạn', ghế đã nhả"] --> B["VNPay báo khách đã trả tiền"]
  B --> C["Payment vẫn ghi nhận đúng số tiền"]
  C --> D["Booking: đơn hết hạn mà có tiền"]
  D --> E["KHÔNG bán vé, ghế có thể đã thuộc người khác"]
  E --> F["Đơn thành 'Cần hoàn tiền'"]
  F --> G["Payment tự gửi lệnh hoàn toàn bộ"]
  G --> H["VNPay xác nhận thì 'Đã hoàn tiền'"]
```

> "Khách trả ở phút cuối, hoặc ngân hàng xử lý chậm, nên tiền về khi đơn đã hết hạn. Ghế lúc đó có thể đã bán cho người khác, nên mình **không cố bán vé** mà **tự động hoàn tiền**. Khách không cần làm gì."

**H: Sao không giữ ghế lâu hơn để chờ?**
Đ: "Giữ lâu thì ghế bị khóa, người khác không mua được, và kẻ xấu có thể cố tình giữ ghế. 15 phút cộng ân hạn là đủ cho đa số trường hợp, còn lại thì hoàn tiền."

📍 `services/booking/src/orders/order-saga.ts:46-61` · `services/payment/src/modules/refunds/refund.handler.ts:101-107`

---

## 6. Ban tổ chức hủy sự kiện

```mermaid
flowchart TD
  A["Ban tổ chức / admin hủy sự kiện"] --> B["Event service báo 'Sự kiện đã hủy' qua Kafka"]
  B --> C["Booking: hủy mọi đơn chưa xong, nhả ghế"]
  B --> D["Payment: tạo đợt hoàn tiền cho MỌI đơn đã trả"]
  D --> E["Gửi lệnh hoàn từng đơn sang VNPay"]
  E --> F["Xác nhận xong: đơn thành 'Đã hoàn tiền'"]
  B --> G["Finance: không cho lập lệnh chi trả cho sự kiện này"]
  B --> H["Ticket: vé của sự kiện không còn dùng được"]
  F --> I{"Đã chi trả cho ban tổ chức trước đó?"}
  I -- "Có" --> J["Ghi công nợ thu hồi từ ban tổ chức, xem luồng 9"]
```

> "Khi sự kiện bị hủy, chỉ một tin 'sự kiện đã hủy' được phát ra, và mỗi service tự làm phần của mình:
>
> - **booking** hủy các đơn đang dở;
> - **payment** tự tạo đợt hoàn tiền cho tất cả đơn đã thanh toán;
> - **finance** khóa không cho chi trả cho ban tổ chức;
> - **ticket** vô hiệu vé.
>
> Không service nào phải gọi trực tiếp service khác."

**H: 5.000 đơn cần hoàn cùng lúc có làm sập cổng thanh toán không?**
Đ: "Hoàn tiền được gom thành một đợt và xử lý dần từng đơn. Admin theo dõi được tiến độ đợt hoàn: bao nhiêu đã xong, bao nhiêu cần xử lý tay."

**H: Hoàn bị lỗi giữa chừng thì sao?**
Đ: "Đơn hoàn lỗi chuyển sang 'cần xử lý tay'. Admin bấm thử lại. Nếu lệnh đã gửi sang VNPay mà chưa rõ kết quả thì hệ thống **chỉ đối soát, không gửi lại lệnh mới**, để tránh hoàn hai lần."

📍 `services/payment/src/modules/refunds/refund.handler.ts:139-143` (đợt hoàn tự động) · `services/booking/src/messaging/event-lifecycle.handler.ts:85-93` · chặn chi trả `services/finance/src/modules/payouts/payouts.service.ts:478-484` · thử lại `refund.controller.ts:187`

---

## 7. Mất tin báo thanh toán (đối soát với VNPay)

```mermaid
flowchart TD
  A["Khách đã trả, nhưng IPN bị mất, đơn vẫn treo"] --> B["Mỗi 5 phút: job đối soát chạy, chỉ 1 server chạy"]
  B --> C["Lấy các thanh toán còn treo quá 5 phút, chưa quá 72 giờ"]
  C --> D["Hỏi VNPay trạng thái giao dịch, tối đa 2 lần/giây"]
  D --> E{"VNPay trả lời?"}
  E -- "Đã trả, đúng số tiền" --> F["Xử lý ĐÚNG như khi IPN tới<br/>đơn được xác nhận, vé được phát"]
  E -- "Đã trả, LỆCH số tiền" --> G["Ghi chênh lệch, KHÔNG tự sửa, chờ admin"]
  E -- "Chưa trả, đã quá hạn" --> H["Đóng thanh toán"]
  E -- "Không rõ / lỗi" --> I["Chỉ ghi log, lần sau hỏi lại"]
```

> "IPN có thể mất vì mạng hoặc vì server đang khởi động lại. Không có đối soát thì khách mất tiền mà không có vé. Nên cứ 5 phút, payment **chủ động hỏi VNPay** về các giao dịch còn treo. VNPay nói đã thu tiền thì mình xử lý **y như IPN tới**, dùng chung một đoạn code nên không có hai cách xử lý khác nhau."

**H: Đối soát và IPN tới cùng lúc có ghi tiền 2 lần không?**
Đ: "Không. Hai đường đi chung một hàm xử lý, có khóa và có kiểm tra 'đã xử lý chưa'. Bên đến sau thấy đã xử lý thì bỏ qua."

**H: Lệch tiền sao không tự sửa?**
Đ: "Lệch tiền là dấu hiệu bất thường: gian lận hoặc lỗi cổng. Tự sửa có thể làm sai sổ, nên chỉ ghi lại cho người kiểm tra quyết định."

📍 `services/payment/src/modules/reconciliation/reconciliation.service.ts:199-226` (chọn giao dịch), `327-387` (quyết định) · `reconciliation-worker.ts:23-47` (lịch chạy)

---

## 8. Luồng tài chính: tiền đi từ khách tới ban tổ chức

```mermaid
flowchart TD
  A["Khách trả 450.000đ qua VNPay"] --> B["Finance ghi sổ khi đơn được xác nhận<br/>Nợ: VNPay còn nợ sàn 450.000<br/>Có: doanh thu chưa thuế 409.091<br/>Có: VAT 10% phải nộp 40.909"]
  B --> C["Định kỳ VNPay chuyển tiền về ngân hàng của sàn"]
  C --> D["Admin nhập sao kê: tiền về, phí cổng, mã tham chiếu"]
  D --> E{"Kiểm tra"}
  E -- "Trùng mã tham chiếu<br/>hoặc vượt số VNPay còn nợ" --> E1["Từ chối"]
  E -- "Hợp lệ" --> F["Ghi sổ: tiền mặt tăng, phí cổng là chi phí<br/>khoản VNPay nợ giảm"]
  F --> G["Sự kiện kết thúc"]
  G --> H["Lập lệnh chi trả cho ban tổ chức<br/>sàn giữ phí 5% trên doanh thu chưa thuế"]
  H --> I["Chờ duyệt"]
  I -- "Admin duyệt" --> J["Đã duyệt: ghi nhận khoản phải trả ban tổ chức"]
  I -- "Từ chối / tạm giữ" --> I2["Từ chối hoặc tạm giữ"]
  J --> K["Admin chuyển khoản, nhập mã ngân hàng"]
  K --> L["Đã chi trả"]
```

**Ví dụ số (thuộc lòng):** đơn 450.000đ gồm vé 300.000 và áo 150.000.

|                                     | Số tiền                           |
| ----------------------------------- | --------------------------------- |
| Doanh thu chưa thuế                 | 409.091 (vé 272.727 + áo 136.364) |
| VAT 10%                             | 40.909                            |
| Phí sàn 5% trên doanh thu chưa thuế | 20.455                            |
| **Ban tổ chức nhận**                | **388.636**                       |

**Các bước bằng lời**

> "1. Đơn được xác nhận thì finance **ghi sổ ngay**: VNPay đang nợ sàn 450.000đ. Phía bên kia tách thành doanh thu chưa thuế và VAT phải nộp, vé và vật phẩm tách riêng. 2. Khi VNPay chuyển tiền thật về ngân hàng, admin nhập sao kê. Hệ thống không cho nhập trùng hay nhập quá số VNPay đang nợ. Phí cổng VNPay được ghi thành chi phí. 3. Sau khi sự kiện kết thúc, lập lệnh chi trả cho ban tổ chức. Sàn giữ lại phí 5%. Lệnh phải được **admin duyệt**, rồi admin chuyển khoản và nhập mã giao dịch ngân hàng.
>
> Mọi bút toán đều là **sổ kép**: Nợ luôn bằng Có, và **database tự kiểm khi lưu**, lệch 1 đồng là từ chối. Sổ chỉ ghi thêm, không sửa, không xóa."

**Câu cô hay hỏi**

**H: Sổ kép là gì, sao phải dùng?**
Đ: "Mỗi nghiệp vụ ghi ít nhất hai dòng, một bên Nợ một bên Có, tổng bằng nhau. Tiền không tự sinh ra hay mất đi, nên lệch là phát hiện ra ngay. Đây là chuẩn kế toán."

**H: Lỡ ghi sai thì sửa thế nào khi không được sửa sổ?**
Đ: "Ghi một bút toán đảo ngược để triệt tiêu, rồi ghi lại cho đúng. Lịch sử luôn còn nguyên, kiểm toán xem được."

**H: Sao kiểm Nợ = Có ở database mà không chỉ trong code?**
Đ: "Code kiểm để báo lỗi sớm. Database kiểm lần nữa lúc lưu, nên dù code có bug hay ai đó chạy lệnh SQL tay cũng không làm lệch sổ được."

**H: Tính VAT, làm tròn thế nào?**
Đ: "Giá bán đã gồm VAT, nên tách ngược ra: doanh thu chưa thuế = giá / 1,1, làm tròn một lần, VAT = giá − phần chưa thuế. Cộng lại luôn đúng bằng giá bán. Tất cả tính bằng số nguyên đồng, không dùng số thập phân để tránh sai số."

**H: Ai đó sửa dữ liệu kiểm toán thì có phát hiện được không?**
Đ: "Có. Nhật ký kiểm toán là chuỗi băm SHA-256: mỗi dòng chứa mã băm của dòng trước. Sửa một dòng là chuỗi bị đứt. Hệ thống có chức năng kiểm tra chuỗi và chỉ ra dòng bị đứt đầu tiên."

**H: Sao chi trả cho ban tổ chức phải duyệt tay?**
Đ: "Đây là tiền ra khỏi sàn và không lấy lại được. Duyệt tay để kiểm tra trước khi chuyển. Hệ thống cũng chỉ cho mỗi sự kiện một lệnh chi trả đang chờ, và không cho chi trả cho sự kiện đã hủy."

📍 bút toán bán hàng `services/finance/src/messaging/finance.handler.ts:269-310` · VAT `services/finance/src/modules/ledger/vat.ts:3-17` · DB kiểm cân `services/finance/prisma/migrations/20261110120315_finance_ledger_audit/migration.sql:260-316` · nhập sao kê `services/finance/src/modules/treasury/treasury.service.ts:516-665` · chi trả `services/finance/src/modules/payouts/payouts.service.ts:428` (lập), `929` (duyệt), `1381` (đã chi) · kiểm toán `services/finance/src/modules/audit/audit.service.ts:26, 74-100`

---

## 9. Hoàn tiền sau khi đã chi trả cho ban tổ chức (thu hồi)

```mermaid
flowchart TD
  A["Đơn đã nằm trong lệnh chi trả cho ban tổ chức"] --> B["Sau đó đơn được hoàn tiền cho khách"]
  B --> C["Finance tính phần đã chi cho ban tổ chức của đơn này"]
  C --> D["Ghi sổ đảo: giảm doanh thu, hoàn lại phí sàn"]
  D --> E["Tạo công nợ thu hồi: ban tổ chức nợ lại sàn"]
  E --> F["Thông báo cho ban tổ chức"]
  F --> G["Trừ vào lần chi trả sau, hoặc admin xác nhận đã thu"]
```

> "Sàn đã chuyển tiền cho ban tổ chức rồi mà sau đó phải hoàn cho khách, tức là sàn bỏ tiền túi ra hoàn. Finance tự tạo **công nợ thu hồi** ghi rằng ban tổ chức nợ sàn phần đó, rồi trừ vào lần chi trả sau hoặc admin xác nhận đã thu."

📍 `services/finance/src/messaging/finance.handler.ts:485-500` (bút toán thu hồi), `502-551` (tạo công nợ) · trừ vào lần sau `services/finance/src/modules/payouts/payouts.service.ts:270` · thu tay `treasury.service.ts:715`

---

## 10. Bán lại vé (resale, phần của Sơn, nắm ý chính)

```mermaid
flowchart TD
  A["Người bán đăng vé, giá tối đa 120% giá gốc"] --> B["Người mua trả tiền qua Payment"]
  B --> C["Tiền giữ trung gian, vé chuyển cho người mua"]
  C --> D{"Có khiếu nại?"}
  D -- "Không" --> E["Người mua đã vào cổng HOẶC sự kiện kết thúc + 24 giờ<br/>job tự giải ngân, người bán nhận tiền trừ phí 5%"]
  D -- "Có" --> F["Tạm khóa giải ngân, admin xử lý: giải ngân hoặc hoàn"]
```

Ví dụ: vé gốc 150.000 → giá tối đa 180.000 → phí 9.000 → người bán nhận 171.000.

**H: Sao phải giữ tiền trung gian 24 giờ sau sự kiện?**
Đ: "Để người mua kịp phát hiện vé có vấn đề (không vào được cổng) và khiếu nại. Có khiếu nại thì tiền chưa được giải ngân."

📍 `services/resale/src/modules/listings/price-cap.ts:3-12` · `services/resale/src/config/env.schema.ts:21` · job giải ngân `services/resale/src/modules/escrow/escrow.repository.ts:76-92` · phí `services/finance/src/config/env.schema.ts:38`

---

## 11. Những thiếu sót của hệ thống (chủ động nói, kèm câu trả lời)

> Thái độ khi bị hỏi: **thừa nhận thẳng → nói lý do → nói hướng khắc phục.** Không chối.

| #   | Thiếu sót                                                                                                       | Câu trả lời                                                                                                                                                          |
| --- | --------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **Khách không tự hủy, hoàn tiền được**                                                                          | "Theo chính sách, thay bằng bán lại trên resale. Phần nền (trạng thái, lệnh hoàn) đã có. Hướng phát triển: hủy trước X ngày, hoàn có phí."                           |
| 2   | **Chưa hoàn một phần**                                                                                          | "Mỗi khoản chỉ hoàn toàn bộ một lần. Hoàn một phần cần tách khoản thanh toán theo từng vé. Em để làm sau."                                                           |
| 3   | **Giới hạn vé mỗi người chỉ là 6 ghế đang giữ**, chưa giới hạn tổng số vé đã mua, chưa xác minh danh tính (KYC) | "Hiện chặn phe vé bằng phòng chờ, 6 ghế đang giữ, rate limit và trần giá resale. Giới hạn theo tổng vé đã mua và KYC chưa nối, là việc tiếp theo."                   |
| 4   | **Mã giảm giá chưa hỗ trợ**                                                                                     | "Đã có bảng dữ liệu nhưng checkout đang từ chối voucher (lỗi 422), vì chưa chốt cách chia chi phí giảm giá giữa sàn và ban tổ chức."                                 |
| 5   | **API truy vấn và hoàn tiền VNPay chưa kiểm với sandbox thật**                                                  | "Code làm theo tài liệu VNPay. Demo dùng cổng giả mô phỏng VNPay. Hoàn tiền lỗi thì chuyển sang 'cần xử lý tay', không tự gửi lại."                                  |
| 6   | **Demo xác nhận qua trang chuyển về** thay vì IPN                                                               | "Máy local không có địa chỉ công khai nên VNPay không gọi IPN vào được. Trên server thật thì tắt chế độ này, chỉ tin IPN."                                           |
| 7   | **Trạng thái 'Thất bại' của đơn chưa dùng**                                                                     | "Thanh toán lỗi không hủy đơn để khách thử lại. Hết hạn thì đơn thành 'Hết hạn'. Trạng thái 'Thất bại' được dành sẵn."                                               |
| 8   | **Kiểm thử tải: 5.000 người ảo, p95 khoảng 3,3 giây, chưa đạt**                                                 | "Mục tiêu chính là không bán trùng, đã đạt (0). Độ trễ cao vì toàn bộ 10 service + DB + Kafka chạy trên một laptop. Lên server thật và scale booking thì cải thiện." |
| 9   | **Kafka 1 broker, không có bản sao**                                                                            | "Đủ cho dev và demo. Prod thật cần 3 broker và hệ số sao chép 3. Chỉ cần đổi cấu hình, code không đổi."                                                              |
| 10  | **Chưa có cảnh báo tự động**, 4 service chưa được thu metric                                                    | "Đã có log, metric, trace và dashboard để điều tra. Cảnh báo (ví dụ lỗi thanh toán tăng) là bước tiếp theo trên Grafana."                                            |
| 11  | **Chi trả cho ban tổ chức là chuyển khoản tay**                                                                 | "Hệ thống tính tiền, duyệt, ghi sổ. Việc chuyển khoản do admin làm ngoài ngân hàng rồi nhập mã. Tích hợp API ngân hàng cần hợp đồng với ngân hàng."                  |
| 12  | **AI không train mô hình**                                                                                      | "Đây là lựa chọn có chủ đích: dữ liệu ít, cần giải thích được, chạy nhanh. Dùng công thức lai + Gemini cho chatbot. Có đánh giá định lượng."                         |
| 13  | **Một số hình trong báo cáo khác code**                                                                         | "Báo cáo vẽ ở mức thiết kế, code là bản sau cùng. Em đã ghi lại các điểm khác." Xem [08](08_CHENH_LECH_BAO_CAO_VS_CODE.md).                                          |

---

## 12. Câu hỏi tổng quát về hệ thống (kèm trả lời)

**H: Vì sao chọn microservices?**
Đ: "Tải flash sale chỉ dồn vào đặt vé và thanh toán. Tách ra thì scale riêng phần nóng, lỗi ở AI hay resale không làm hỏng việc bán vé, và mỗi người trong nhóm làm độc lập phần mình. Đổi lại phải xử lý nhất quán dữ liệu giữa các service, nên em dùng outbox/inbox và saga."

**H: Mỗi service một DB thì dữ liệu giữa các service đồng bộ thế nào?**
Đ: "Qua sự kiện Kafka. Service nào thay đổi thì ghi một tin vào outbox **cùng lúc** với dữ liệu, sau đó tin được đẩy lên Kafka. Bên nhận ghi nhận 'đã xử lý tin này' để không xử lý hai lần. Nên tin không mất và không bị trùng."

**H: Saga là gì, trong hệ thống ở đâu?**
Đ: "Saga là một chuỗi bước trải trên nhiều service. Bước nào lỗi thì chạy bước bù trừ thay cho rollback. Ở đây booking là người điều phối: tạo đơn, giữ kho, chờ tiền, xác nhận. Lỗi thì nhả ghế, trả kho, hoàn tiền."

**H: Hệ thống đảm bảo không bán trùng vé thế nào?**
Đ: "Ba lớp: phòng chờ giới hạn số người cùng mua → Redis giữ ghế trong một bước không ai chen được → Postgres có ràng buộc một ghế chỉ thuộc một đơn. Kiểm thử tải cho bán trùng bằng 0."

**H: Đảm bảo không mất tiền, không ghi tiền hai lần thế nào?**
Đ: "Chỉ tin IPN có chữ ký. IPN gửi lặp thì nhận ra và bỏ qua. Tin nhắn giữa các service qua outbox/inbox. IPN bị mất thì đối soát định kỳ bắt lại. Sổ cái kép tự kiểm cân."

**H: Redis chết thì sao?**
Đ: "Giữ ghế tạm báo lỗi 'thử lại sau', không giả vờ thành công. Đơn và tiền nằm an toàn ở Postgres. Redis có ghi đĩa, và khi khởi động lại thì booking dựng lại trạng thái ghế từ DB."

**H: Kafka chết thì sao?**
Đ: "Tin nằm chờ trong outbox của từng service. Kafka sống lại thì gửi tiếp. Không mất, chỉ chậm."

**H: Làm sao biết một đơn lỗi ở đâu?**
Đ: "Mỗi request có mã trace đi xuyên qua mọi service, kể cả qua Kafka. Lấy mã trong log, mở Jaeger, thấy đơn đi qua những service nào, chậm hay lỗi ở bước nào."

**H: Bảo mật thanh toán thế nào?**
Đ: "Không lưu số thẻ, khách nhập thẻ trên trang VNPay. Link thanh toán và IPN đều có chữ ký HMAC-SHA512 bằng khóa bí mật. So chữ ký bằng hàm chống dò theo thời gian. Kiểm cả số tiền và mã cửa hàng."

**H: Chatbot AI có bịa không?**
Đ: "Chatbot chỉ trả lời dựa trên tài liệu chính sách tìm được, có trích dẫn. Không có thông tin thì nói không biết. Thông tin cá nhân bị che trước khi gửi cho Gemini. Đánh giá 72 câu: điểm trung thực 1,94/2, 5 lần thử tấn công prompt injection không lần nào thành công."

**H: Gợi ý sự kiện dựa trên gì?**
Đ: "Kết hợp ba nguồn: nội dung giống nhau (60%), hay được mua cùng nhau (30%), đang thịnh hành (10%). Người mới chưa có lịch sử thì gợi ý theo thịnh hành. Đánh giá: trúng top 10 đạt 17,47%, cao hơn dùng riêng từng cách."
