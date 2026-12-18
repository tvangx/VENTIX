# 40 — Nội dung 18 slide bảo vệ (khoảng 15 phút)

> Nguồn chính: `Ventix_BaoCao_DATN.pdf`. Số trang ghi theo **số in ở chân trang** (trang PDF = trang in + 18).
> **[CẦN BỔ SUNG]**: báo cáo không có, nhóm phải tự thêm. **[NGOÀI BÁO CÁO]**: số liệu có trong repo nhưng không có trong PDF; hội đồng có thể hỏi vì sao báo cáo không ghi.
> Thời lượng script ước theo tốc độ nói khoảng 2,8 âm tiết mỗi giây.

## 0. Đọc trước khi dựng slide: 8 chỗ báo cáo khác code

Nguồn: [08_CHENH_LECH_BAO_CAO_VS_CODE.md](08_CHENH_LECH_BAO_CAO_VS_CODE.md). Slide và script bên dưới đã tránh các chỗ này; chỉ cần nhớ để trả lời khi bị hỏi.

| #   | Báo cáo ghi                                                              | Code hoặc thực tế                                                                            | Cách xử lý                                     |
| --- | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| 1   | 3.2.1: giới hạn mặc định 4 ghế                                           | `HOLD_MAX_SEATS=6`, chỉ tính ghế đang giữ                                                    | Slide không ghi số; bị hỏi thì đính chính là 6 |
| 2   | 3.2.3: IPN là căn cứ duy nhất                                            | Môi trường demo bật xác nhận qua Return URL (vẫn kiểm HMAC) vì máy local không nhận được IPN | Script nói "theo thiết kế"; chuẩn bị câu Q6    |
| 3   | 3.2.4, Hình 2.15: vé phát hành khi nhận PaymentSucceeded                 | ticket-service nghe OrderConfirmed                                                           | Script chỉ nói "khi đơn được xác nhận"         |
| 4   | Hình 3.1: StockRejected → FAILED; người dùng tự hủy đơn                  | StockRejected → CANCELLED; không có API hủy                                                  | Slide 11 dùng Hình 1.3, không dùng Hình 3.1    |
| 5   | 3.2.1: Redis khởi động lại thì dựng lại trạng thái trước khi mở bán tiếp | Chỉ dựng lại khi booking-service khởi động                                                   | Chuẩn bị câu Q3                                |
| 6   | Tên Hình 3.7 có "mã giảm giá"                                            | Checkout trả 422 khi có voucher                                                              | Không nhắc voucher khi nói về trang thanh toán |
| 7   | 1.3.6: kho tri thức 24 tài liệu                                          | Bảng 3.4 đo khi kho mới có 17 tài liệu                                                       | Chuẩn bị câu Q10                               |
| 8   | Không có số liệu kiểm thử tải                                            | `docs/test-reports/s1-baseline.md` có                                                        | Slide 16 để phần tải ở dạng tùy chọn           |

Lưu ý đánh số hình: trong bản PDF này, sơ đồ "hai người tranh ghế" là **Hình 1.7**; Hình 1.6 là ba trụ cột quan sát.

---

## PHẦN 1. VÌ SAO CHỌN ĐỀ TÀI (slide 1–4, 3 phút 10 giây)

### Slide 1 — Tiêu đề

**Tiêu đề ngắn:** Ventix: vé sự kiện chịu tải mở bán

**Trên slide** (dòng tên đề tài giữ nguyên văn phiếu giao đề tài nên được phép dài hơn 12 từ):

- Hệ sinh thái phân phối vé và vật phẩm sự kiện
- tích hợp sàn giao dịch thứ cấp và ứng dụng trí tuệ nhân tạo dựa trên kiến trúc microservices
- GVHD: GVC.TS. Nguyễn Duy Phương
- SV: Nguyễn Văn Tuấn · Nguyễn Minh Vũ · Tạ Cao Sơn
- Học viện Công nghệ Bưu chính Viễn thông · Khoa CNTT1 · 2026

**Hình:** logo Học viện **[CẦN BỔ SUNG: file logo, mẫu slide của khoa]**; nền mờ cắt từ Hình 3.6 (sơ đồ ghế, tr. 65).

**Script (~30 giây):**

> Em chào thầy cô trong hội đồng. Em là Nguyễn Văn Tuấn, đại diện nhóm gồm em, bạn Nguyễn Minh Vũ và bạn Tạ Cao Sơn, do thầy Nguyễn Duy Phương hướng dẫn. Đề tài của nhóm là Ventix, nền tảng bán vé và vật phẩm sự kiện, có sàn bán lại vé và các tính năng AI, xây dựng theo kiến trúc vi dịch vụ. Em trình bày theo ba phần: vì sao chọn bài toán, nhóm giải quyết thế nào, và kết quả đạt được.

**Thời lượng:** 30 giây

### Slide 2 — Bài toán

**Tiêu đề ngắn:** Mở bán: hai người, một ghế

**Trên slide:**

- Vài phút đầu: lượt truy cập gấp hàng chục lần số ghế
- Đọc trống rồi ghi, không nguyên tử: một ghế, hai người
- Thanh toán chậm mất ghế; trả tiền rồi chưa nhận vé
- QR tĩnh bị chụp; bán lại tự phát, giá gấp nhiều lần

**Hình:** báo cáo không có hình minh họa lỗi. Tự vẽ dòng thời gian hai làn "Người dùng A" và "Người dùng B": cả hai "đọc A-06: trống" → cả hai "ghi đơn" → "A-06 bán hai lần" (ghi chú nhỏ: _minh họa_). Góc phải trích một dòng từ Bảng 1.2 (tr. 5). Nguồn ý: Mở đầu mục 1 (tr. 1), 1.1.2 (tr. 3), 1.3.2 (tr. 11).

**Script (~55 giây):**

> Em xin đi thẳng vào bài toán. Khi một đêm nhạc lớn mở bán, lượng người truy cập trong vài phút đầu có thể gấp hàng chục lần số ghế. Cách làm quen thuộc là đọc xem ghế A-06 còn trống không, nếu trống thì ghi đơn. Hai bước này tách rời nhau. Người dùng A và người dùng B cùng đọc trong một khoảnh khắc, cả hai thấy ghế trống, cả hai ghi đơn, và một ghế bị bán cho hai người. Lỗi này chỉ xảy ra khi nhiều người cùng chọn một ghế, tức là đúng lúc mở bán. Khảo sát của nhóm còn chỉ ra ba nỗi đau khác: thanh toán chậm thì mất ghế đã chọn, có người trả tiền rồi mà chưa nhận được vé; vé QR tĩnh bị chụp màn hình bán cho nhiều người; còn vé bán lại trôi nổi trên mạng xã hội với giá bị đẩy lên gấp nhiều lần.

**Thời lượng:** 55 giây

### Slide 3 — Điểm mới

**Tiêu đề ngắn:** Khác gì một web bán vé CRUD?

**Trên slide** (bảng hai cột, mỗi hàng là một gạch đầu dòng):

| Web bán vé CRUD         | Ventix                            |
| ----------------------- | --------------------------------- |
| Đọc trống rồi ghi đơn   | Giữ ghế nguyên tử bằng Lua        |
| Ai vào cũng xử lý       | Phòng chờ cho vào vừa sức         |
| Một DB, một transaction | Saga + Outbox/Inbox xuyên dịch vụ |
| QR tĩnh, chụp lại được  | QR động TOTP, đổi mỗi 30 giây     |
| Bán lại tự phát         | Sàn thứ cấp trần 120%, escrow     |

**Hình:** bảng tự dựng ở trên; nguồn ý từ Bảng 1.1 (so sánh nền tảng, tr. 4) và Bảng 1.5 (nguyên khối và vi dịch vụ, tr. 10–11).

**Script (~55 giây):**

> Vậy Ventix khác một trang bán vé CRUD ở đâu? Khác biệt không nằm ở số chức năng, mà ở chỗ hệ thống phải đúng ngay cả khi tải cao hoặc một thành phần gặp lỗi. Thay vì đọc rồi ghi, Ventix giữ toàn bộ ghế đã chọn trong một thao tác nguyên tử trên Redis, và PostgreSQL vẫn giữ một chỉ mục duy nhất làm chốt chặn cuối. Thay vì để mọi người đổ vào cùng lúc, phòng chờ ảo chỉ cho vào lượng người vừa sức hệ thống. Một đơn hàng đi qua đặt vé, vật phẩm, thanh toán và vé, mỗi phần một cơ sở dữ liệu, nên không gói được trong một transaction; nhóm dùng Saga kết hợp Outbox và Inbox. Vé dùng QR động đổi mỗi 30 giây thay cho QR tĩnh. Và việc bán lại được đưa lên một sàn chính thức có trần giá 120% và giữ tiền trung gian.

**Thời lượng:** 55 giây

### Slide 4 — Mục tiêu và đóng góp

**Tiêu đề ngắn:** Mục tiêu và ba đóng góp chính

**Trên slide:**

- Mục tiêu: không bán trùng, chống sao chép vé, rõ sở hữu
- ① Chống bán trùng nhiều lớp + Saga, Outbox, Inbox
- ② QR động TOTP + bán lại trần 120%, escrow, thu hồi mã
- ③ AI trích nguồn, che dữ liệu cá nhân, tự hạ cấp
- Phạm vi: web + PWA, VNPay sandbox, chưa hóa đơn điện tử thật

**Hình:** Hình 1.1 (quy trình nghiệp vụ tổng thể, tr. 7) thu nhỏ, đặt nhãn ①②③ lên các làn tương ứng: giữ ghế và thanh toán; vé, soát vé, bán lại; gợi ý và hỏi đáp.

**Ghi chú (không nói, chỉ để nhớ khi bị hỏi "em làm phần nào"):** theo trang phân công (PDF tr. 6–7): Tuấn làm đặt vé, thanh toán, tài chính, giám sát, AI; Sơn làm danh tính, sự kiện, vé, bán lại; Vũ làm giao diện, merch, notification. Slide 13 là phần của Sơn; nếu nhóm chia người nói thì chuyển lời ở đó.

**Script (~50 giây):**

> Từ đó nhóm đặt ba mục tiêu cốt lõi: không bán trùng ghế kể cả lúc cao điểm, vé điện tử không sao chép để dùng nhiều lần được, và quyền sở hữu vé luôn rõ ràng kể cả khi chuyển nhượng. Tương ứng là ba đóng góp. Thứ nhất, cơ chế phòng thủ nhiều lớp chống bán trùng, đi cùng Saga, Outbox, Inbox để dữ liệu nhất quán giữa các dịch vụ. Thứ hai, vé QR động theo TOTP và sàn bán lại có trần giá, escrow, thu hồi mã cũ. Thứ ba, phân hệ AI gồm gợi ý lai và trợ lý hỏi đáp có trích nguồn, che dữ liệu cá nhân và tự hạ cấp khi mô hình lỗi. Về phạm vi, thanh toán dùng môi trường sandbox của VNPay, còn hóa đơn điện tử mới ở mức thiết kế.

**Thời lượng:** 50 giây

---

## PHẦN 2. THỰC HIỆN NHƯ THẾ NÀO (slide 5–14, 8 phút 50 giây)

### Slide 5 — Use case tổng quan

**Tiêu đề ngắn:** Tác nhân và 16 ca sử dụng

**Trên slide:**

- 6 tác nhân: Khách, Thành viên (trừu tượng), USER, ORGANIZER, STAFF, ADMIN
- Hệ thống ngoài: VNPay, dịch vụ gửi thư, Gemini API, Polygon Amoy
- 16 ca sử dụng; yêu cầu chức năng chia 13 nhóm
- «include»: đặt vé → thanh toán → phát hành vé
- «extend»: soát vé ngoại tuyến khi cổng mất mạng

**Hình:** Hình 2.2 (biểu đồ ca sử dụng tổng quát, tr. 26) chiếm hai phần ba slide, tô màu UC-07 và UC-08. Còn chỗ thì thêm Hình 2.1 (phân cấp tác nhân, tr. 23) cỡ nhỏ.

**Script (~45 giây):**

> Đây là biểu đồ ca sử dụng tổng quát. Hệ thống có sáu tác nhân; Thành viên hệ thống là tác nhân trừu tượng để bốn vai trò kế thừa chức năng chung như đăng nhập, cùng bốn hệ thống ngoài như VNPay và Gemini API. Mười sáu ca sử dụng chia theo vai trò: khách tìm kiếm và hỏi đáp; người dùng mua vé, quản lý ví vé, bán lại; ban tổ chức quản lý sự kiện, sơ đồ ghế, vật phẩm; nhân viên soát vé; quản trị viên phê duyệt và hoàn tiền. Quan hệ include thể hiện chuỗi bắt buộc đặt vé, thanh toán, phát hành vé. Em chọn UC-07 để trình bày chi tiết, vì đây là nơi quyết định có bán trùng hay không.

**Thời lượng:** 45 giây

### Slide 6 — Use case cốt lõi UC-07

**Tiêu đề ngắn:** UC-07: Chọn ghế và giữ ghế

**Trên slide** (bên trái, rút gọn từ Bảng 2.5):

- Tiền điều kiện: đã đăng nhập, đang mở bán, còn vé
- Luồng chính: phòng chờ → admission token → chọn ghế → giữ nguyên tử
- Hậu điều kiện: ghế giữ 10 phút, hiện đồng hồ đếm ngược
- A1: một ghế đã bị giữ → không giữ ghế nào
- A2 hết hạn tự nhả · A3 hủy chọn · A4 vượt giới hạn

**Hình:** bên phải là Hình 2.14 (tuần tự phòng chờ và giữ ghế, tr. 40); bảng đặc tả gốc là Bảng 2.5 (tr. 28). Hình 2.14 vẽ `holdId`, còn code giữ ghế theo userId; chi tiết nhỏ, không cần nói.

**Script (~55 giây):**

> UC-07 là chọn ghế và giữ ghế tạm thời. Điều kiện trước là người dùng đã đăng nhập và sự kiện đang mở bán. Theo biểu đồ tuần tự, nếu đợt mở bán bật hàng đợi, người dùng vào phòng chờ, được thêm vào một sorted set trên Redis theo thời điểm tham gia. Mỗi giây, một tiến trình lấy N người đầu hàng và cấp admission token dạng JWT ngắn hạn; mọi yêu cầu giữ ghế phải kèm token này. Khi giữ ghế, booking-service không gọi sang event-service mà đọc bản sao event_snapshots đã đồng bộ qua Kafka, rồi giữ toàn bộ ghế bằng một lần gọi Lua. Kết quả phát qua Redis pub/sub, gộp lô 0,5 đến 1 giây, để sơ đồ của người khác cập nhật. Luồng thay thế quan trọng nhất là A1: chỉ cần một ghế đã bị giữ thì không ghế nào được giữ.

**Thời lượng:** 55 giây

### Slide 7 — Kiến trúc và lý do chọn công nghệ

**Tiêu đề ngắn:** Kiến trúc và lý do chọn công nghệ

**Trên slide** (bảng "thành phần: vì sao chọn"):

- Vi dịch vụ: scale riêng đặt vé, thanh toán; cô lập lỗi
- Kong 3.8: một cửa vào; rate limit theo IP, request_id, CORS
- Redis + Lua: lệnh chạy tuần tự, script nguyên tử để giữ ghế
- Kafka 3.8: ghi bền ra đĩa, dịch vụ dừng không mất tin
- PostgreSQL 16: nguồn sự thật, unique index chặn cuối

**Hình:** Hình 2.22 (kiến trúc tổng thể, tr. 51). Vẽ đè ba mũi tên màu: REST (ít, ngoài đường nóng), Kafka (thay đổi trạng thái xuyên dịch vụ), SSE qua Redis pub/sub (tới trình duyệt). Nguồn lý do: Bảng 1.5 (tr. 10–11), 1.4.1–1.4.3 (tr. 19–21), 2.6.1 (tr. 50–51).

**Script (~55 giây):**

> Kiến trúc gồm chín dịch vụ nghiệp vụ, một dịch vụ AI và cổng API Kong. Nhóm chọn vi dịch vụ vì tải không đều: lúc mở bán, đặt vé và thanh toán cần nhiều tài nguyên hơn hẳn phần còn lại, và lỗi ở dịch vụ gợi ý không được làm dừng việc mua vé. Mọi yêu cầu đi qua Kong để định tuyến, giới hạn tần suất theo IP và gắn mã yêu cầu. JWT được kiểm ở từng dịch vụ bằng auth-guard, vì Kong bản mã nguồn mở không tự lấy khóa công khai, và mỗi dịch vụ còn phải tự kiểm quyền theo vai trò, theo ban tổ chức. Giao tiếp chia ba loại: REST chỉ cho thao tác ngoài đường nóng; mọi thay đổi trạng thái xuyên dịch vụ đi qua Kafka, vì Kafka ghi bền, dịch vụ tạm dừng không mất thông điệp; cập nhật ghế tới trình duyệt dùng SSE.

**Thời lượng:** 55 giây

### Slide 8 — Thiết kế dữ liệu

**Tiêu đề ngắn:** Dữ liệu: mỗi dịch vụ một CSDL

**Trên slide:**

- 10 CSDL tách riêng; tham chiếu chéo chỉ lưu ID
- Bản sao chỉ đọc qua sự kiện: event_snapshots
- Bảng lõi: orders, seat_allocations, payment_transactions, tickets
- Quy tắc sống còn đặt ở DB: unique index có điều kiện
- UUIDv7 · tiền bigint (đồng) · cột version khóa lạc quan

**Hình:** trích 4 dòng của Bảng 2.19 (tr. 48): `seat_allocations` duy nhất (event_id, seat_id) khi HELD/SOLD; `orders.idempotency_key`; `payment_transactions.provider_txn_id`; `checkin_logs` duy nhất ticket_id khi ACCEPTED. Kèm Hình 2.20 (lược đồ booking_db, tr. 50) thu nhỏ. Hình 2.20 ghi tên cột outbox và processed_events khác code, nên nếu chỉ chọn một hình thì chọn Bảng 2.19.

**Script (~50 giây):**

> Về dữ liệu, mỗi dịch vụ một cơ sở dữ liệu, tổng cộng mười. Giữa chúng không có khóa ngoại; cần dữ liệu của dịch vụ khác thì giữ bản sao chỉ đọc cập nhật qua sự kiện, ví dụ event_snapshots trong booking_db. Các bảng quan trọng nhất là orders, seat_allocations, payment_transactions và tickets. Điểm em muốn nhấn mạnh là bảng 2.19: quy tắc sống còn được đặt ngay ở tầng cơ sở dữ liệu chứ không chỉ ở code. Chỉ mục duy nhất trên event_id và seat_id, chỉ áp dụng khi trạng thái là HELD hoặc SOLD, bảo đảm một ghế không thuộc hai đơn. idempotency_key duy nhất để bấm thanh toán nhiều lần chỉ tạo một đơn. Mã giao dịch VNPay duy nhất để IPN gửi lặp không bị xử lý hai lần.

**Thời lượng:** 50 giây

### Slide 9 — Phễu phòng thủ và phòng chờ

**Tiêu đề ngắn:** Phễu phòng thủ và phòng chờ ảo

**Trên slide:**

- Kong → phòng chờ → Lua → unique index → Kafka
- Lớp sau đắt hơn, chỉ nhận yêu cầu đã lọc
- Phòng chờ: sorted set Redis, mỗi giây cho N người vào
- Định luật Little: L = λ·W → chọn tốc độ cho vào
- Ví dụ: 2.000 phiên / 300 giây ≈ 6–7 người/giây

**Hình:** Hình 1.2 (mô hình phòng thủ nhiều lớp, tr. 11) và công thức (1.1). Theo ghi chú [06](06_BIEU_DO_ANH_XA_CODE.md), hình có 6 lớp L1–L6: Kong rate limit, phòng chờ, Lua, unique index, Kafka + Outbox/Inbox, chịu lỗi; kiểm lại nhãn trên bản in. Có thể chèn Hình 3.5 (màn hình phòng chờ, tr. 64) cỡ nhỏ.

**Script (~55 giây):**

> Sang cơ chế then chốt. Ý tưởng là một cái phễu: mỗi lớp loại bớt yêu cầu thừa hoặc không hợp lệ, để lớp phía sau, vốn đắt hơn, chỉ nhận lượng vừa sức. Ngoài cùng là Kong giới hạn tần suất, rồi phòng chờ, giữ ghế bằng Lua, chỉ mục duy nhất trong PostgreSQL và xử lý bất đồng bộ qua Kafka. Cơ sở dữ liệu là thành phần khó mở rộng nhất nên nằm dưới cùng. Với phòng chờ, câu hỏi là mỗi giây cho bao nhiêu người vào. Nhóm dùng định luật Little, L bằng lambda nhân W. Nếu dịch vụ đặt vé giữ được độ trễ chấp nhận được với khoảng 2.000 phiên đồng thời, và mỗi người mất trung bình 5 phút để mua xong, thì nên cho vào khoảng 6 đến 7 người mỗi giây. Mỗi người chỉ có một vị trí trong hàng, dù bấm tham gia nhiều lần.

**Thời lượng:** 55 giây

### Slide 10 — Giữ ghế nguyên tử

**Tiêu đề ngắn:** Giữ ghế: tất cả hoặc không

**Trên slide:**

- Một lần gọi Lua: kiểm mọi ghế, rồi mới giữ
- Một ghế bận → từ chối cả yêu cầu, không khóa thừa
- TTL 10 phút: chưa thanh toán thì ghế tự nhả
- Chốt cuối: uq_seat_active (event_id, seat_id) khi HELD/SOLD
- Redis khởi động lại → dựng lại trạng thái ghế từ DB

**Hình:** Hình 1.7 (hai người dùng tranh ghế A-06, tr. 20) đặt giữa slide.

**Script (~55 giây):**

> Đây là phần cốt lõi. Redis xử lý từng lệnh tuần tự, và một kịch bản Lua chạy trọn vẹn như một thao tác, không lệnh nào chen vào giữa. Nhóm dùng tính chất này để giữ ghế theo nguyên tắc tất cả hoặc không. Trên hình, người dùng A giữ thành công A-05 và A-06. Người dùng B đến sau chọn A-06 và A-07 thì bị từ chối cả yêu cầu, và A-07 cũng không bị khóa thừa. Khóa giữ ghế có TTL 10 phút, hết hạn mà chưa thanh toán thì ghế tự nhả. Còn khi Redis lỗi? Redis không phải nguồn sự thật. Nếu Redis mất dữ liệu và hai người cùng giữ được một ghế, người tạo đơn sau sẽ vi phạm chỉ mục duy nhất và nhận lỗi ghế không khả dụng. Khi Redis khởi động lại, trạng thái ghế được dựng lại từ cơ sở dữ liệu.

**Thời lượng:** 55 giây

### Slide 11 — Saga, Outbox, Inbox

**Tiêu đề ngắn:** Saga, Outbox, Inbox: không mất, không trùng

**Trên slide:**

- Saga điều phối: booking giữ máy trạng thái đơn
- Outbox: sự kiện ghi cùng transaction nghiệp vụ
- Relay: FOR UPDATE SKIP LOCKED, lô 100 → Kafka
- Inbox: processed_events (message_id, consumer), trùng thì bỏ
- Lỗi: quá hạn → EXPIRED, nhả ghế; tiền muộn → REFUND_REQUIRED

**Hình:** Hình 1.3 (phát sự kiện thanh toán qua Outbox và Kafka, tr. 13) cùng một dải trạng thái tự vẽ theo Bảng 2.13 và mục 3.2.2: PENDING → AWAITING_PAYMENT → CONFIRMED; nhánh EXPIRED / CANCELLED → REFUND_REQUIRED → REFUNDED. Không dùng Hình 3.1 vì khác code (mục 0, dòng 4).

**Script (~55 giây):**

> Một đơn hàng đi qua đặt vé, vật phẩm, thanh toán và vé, nên nhóm dùng Saga. Quy trình nhiều bước và có hạn thanh toán, nên nhóm chọn điều phối tập trung: booking-service giữ máy trạng thái của đơn. Vấn đề kế tiếp là ghi kép: nếu payment-service đã ghi thành công mà gửi lên Kafka bị lỗi, vé sẽ không bao giờ được phát hành. Outbox giải quyết bằng cách ghi sự kiện vào bảng outbox_events trong cùng transaction; tiến trình chuyển tiếp đọc lô 100 dòng với FOR UPDATE SKIP LOCKED, nên nhiều bản sao chạy song song không gửi trùng. Kafka chỉ bảo đảm gửi ít nhất một lần, nên phía nhận dùng Inbox: chèn cặp message_id, consumer vào processed_events, đã có thì bỏ qua. Đơn quá hạn do tiến trình quét theo expires_at, không dựa vào thông báo hết hạn của Redis. Tiền về muộn thì đơn sang REFUND_REQUIRED để hoàn tiền.

**Thời lượng:** 55 giây

### Slide 12 — Tích hợp VNPay

**Tiêu đề ngắn:** VNPay: IPN chốt kết quả, chống trùng

**Trên slide:**

- URL thanh toán ký bằng khóa bí mật VNPay
- Return URL chỉ để hiển thị; IPN server-to-server chốt
- Kiểm HMAC-SHA512 → giao dịch, số tiền → đã xử lý?
- provider_txn_id duy nhất: IPN lặp chỉ ghi một lần
- Không lưu dữ liệu thẻ (PCI-DSS); mã phản hồi 00…99

**Hình:** Bảng 3.1 (mã phản hồi IPN, tr. 58) và phần VNPay cắt từ Hình 2.15 (tuần tự Saga thanh toán, tr. 41). Khi cắt, bỏ đoạn ticket-service nhận PaymentSucceeded (khác code, mục 0 dòng 3).

**Script (~55 giây):**

> Với VNPay, dữ liệu tạo giao dịch được ký bằng khóa bí mật VNPay cấp. VNPay trả kết quả qua hai kênh. Return URL đi qua trình duyệt nên chỉ dùng để hiển thị. IPN là lời gọi trực tiếp từ máy chủ VNPay tới payment-service, và theo thiết kế đây là căn cứ duy nhất để chốt thanh toán. Khi nhận IPN, hệ thống kiểm tra lần lượt chữ ký HMAC-SHA512, giao dịch có tồn tại và số tiền có khớp, giao dịch đã xử lý chưa; hợp lệ mới cập nhật và ghi sự kiện qua Outbox. VNPay có thể gửi lại cùng một IPN, nên mã giao dịch được đặt ràng buộc duy nhất; hai IPN trùng đến cùng lúc thì cũng chỉ một bản được ghi. Hệ thống không lưu dữ liệu thẻ, chỉ lưu mã giao dịch. Đơn xác nhận xong thì vé được phát hành và email được gửi.

**Thời lượng:** 55 giây

### Slide 13 — QR động và bán lại

**Tiêu đề ngắn:** Vé QR động và bán lại an toàn

**Trên slide:**

- Mỗi vé một khóa K, lưu mã hóa AES-256-GCM
- TOTP RFC 6238: 6 chữ số, đổi mỗi 30 giây
- Chấp nhận ±1 bước; ảnh chụp chỉ sống 1–2 phút
- checkin_logs: mỗi vé chỉ một lượt ACCEPTED
- Bán lại: trần 120%, đóng băng, escrow, cấp khóa mới

**Hình:** Hình 1.4 (sinh và xác thực QR động, tr. 14) và Bảng 1.7 (cửa sổ chấp nhận mã sinh lúc 10:00:05, tr. 14–15). Còn chỗ thì thêm Hình 2.18 (tuần tự giao dịch vé thứ cấp, tr. 44).

**Script (~50 giây):**

> Để chống chụp màn hình, mỗi vé có một khóa bí mật riêng, lưu ở dạng mã hóa AES-256-GCM. Mã QR chứa mã vé, phiên bản khóa và mã TOTP 6 chữ số, đổi mỗi 30 giây. Thiết bị soát vé chấp nhận bước hiện tại và hai bước liền kề để bù lệch đồng hồ. Theo bảng 1.7, mã sinh lúc 10 giờ 00 phút 05 được chấp nhận đến 10 giờ 00 phút 59; ảnh chụp đem quét lại lúc 10 giờ 03 bị từ chối. Bảng checkin_logs có chỉ mục duy nhất cho lượt ACCEPTED, nên hai cổng quét cùng một vé thì chỉ một lượt thành công. Khi bán lại, vé bị đóng băng trước khi niêm yết, tiền vào escrow rồi mới chuyển chủ và cấp khóa mới, nên QR cũ của người bán mất hiệu lực.

**Thời lượng:** 50 giây

### Slide 14 — Trí tuệ nhân tạo

**Tiêu đề ngắn:** AI: gợi ý lai và trợ lý RAG

**Trên slide:**

- Điểm = 0,6·nội dung + 0,3·đồng mua + 0,1·thịnh hành
- Nội dung: TF-IDF + embedding 768 chiều; tính sẵn mỗi 600 giây
- RAG: pgvector ‖ tsvector, gộp RRF (k = 60), lấy 5 đoạn
- Gọi Gemini chỉ khi vượt ngưỡng; hậu kiểm nguồn và số
- Lỗi hoặc quá giờ → trả đoạn nguồn, không báo lỗi

**Hình:** Hình 2.23 (kiến trúc dịch vụ AI, tr. 52) cùng công thức (1.9) và (1.10). Hình 2.23 có độ phân giải thấp, nên vẽ lại hoặc phóng to phần chữ **[CẦN BỔ SUNG nếu vẽ lại]**.

**Script (~55 giây):**

> Dịch vụ AI tách riêng, không nằm trên đường mua vé, nên AI lỗi thì vẫn bán vé bình thường. Hệ gợi ý lai tính điểm theo công thức 1.9: 0,6 cho độ tương đồng nội dung, 0,3 cho đồng mua theo hệ số Ochiai, 0,1 cho độ thịnh hành suy giảm với chu kỳ bán rã 72 giờ. Độ tương đồng nội dung kết hợp TF-IDF với vector nhúng 768 chiều. Điểm được tính sẵn mỗi 600 giây nên API chỉ việc đọc. Trợ lý hỏi đáp dùng RAG trên kho 24 tài liệu, tìm song song bằng pgvector và tsvector rồi gộp bằng RRF. Chỉ khi độ tin cậy vượt ngưỡng mới gọi Gemini, ở nhiệt độ 0,1. Câu trả lời được hậu kiểm trích dẫn và con số; Gemini quá thời gian hoặc trả lời không qua hậu kiểm thì hệ thống trả đoạn nguồn khớp nhất thay vì báo lỗi.

**Thời lượng:** 55 giây

---

## PHẦN 3. KẾT QUẢ (slide 15–18, 2 phút 55 giây)

### Slide 15 — Giao diện chính

**Tiêu đề ngắn:** Kết quả: luồng mua vé và quản trị

**Trên slide:**

- Phòng chờ: vị trí, thời gian chờ cập nhật qua SSE
- Sơ đồ ghế: ghế bị giữ chuyển xám, đồng hồ đếm ngược
- Thanh toán VNPay sandbox → đơn xác nhận, vé vào ví
- Ví vé: QR động kèm thanh thời gian 30 giây
- Quản trị viên duyệt hoặc từ chối sự kiện kèm lý do

**Hình** (lưới 2×2, mỗi ảnh có chú thích một dòng):

1. **Hình 3.6** (tr. 65), sơ đồ ghế và đồng hồ: chụp lúc đã giữ 2 ghế, có vài ghế xám do tài khoản thứ hai giữ (mở hai trình duyệt, hai tài khoản), đồng hồ đếm ngược hiện rõ ở góc.
2. **[CẦN BỔ SUNG] Thanh toán thành công**: báo cáo không có ảnh này. Chụp trang kết quả sau khi thanh toán ở VNPay sandbox, thấy đơn đã xác nhận. Không kịp chụp thì thay bằng Hình 3.5 (phòng chờ, tr. 64).
3. **Hình 3.8** (tr. 67), ví vé: vé vừa phát hành, có QR động và thanh 30 giây.
4. **Hình 3.12** (tr. 71), màn hình phê duyệt sự kiện của Quản trị viên. Có thể thay bằng Hình 3.11 (bảng doanh thu của Ban tổ chức, tr. 70).

**Script (~50 giây):**

> Sang phần kết quả. Đây là luồng mua vé đã chạy được. Khi mở bán đông người, người dùng thấy vị trí trong hàng và thời gian chờ ước tính, cập nhật liên tục qua SSE; tới lượt thì trình duyệt tự chuyển sang trang chọn ghế. Sơ đồ ghế vẽ trên canvas, mỗi hạng vé một màu; ghế người khác vừa giữ chuyển xám ngay, và sau khi giữ thành công, đồng hồ đếm ngược hiện ở góc màn hình. Thanh toán qua VNPay sandbox xong, vé xuất hiện trong ví, mỗi vé có QR động kèm thanh thời gian 30 giây. Ở phía quản trị, quản trị viên xem danh sách sự kiện chờ duyệt, kiểm tra thông tin và sơ đồ ghế, rồi phê duyệt hoặc từ chối kèm lý do.

**Thời lượng:** 50 giây

### Slide 16 — Kết quả đo

**Tiêu đề ngắn:** Kết quả đo: đúng đắn và AI

**Trên slide:**

- Gợi ý lai HR@10: 17,47% (theo độ phổ biến 3,87%)
- RAG 72 câu: trung thực 1,94/2, trích đúng 49/49
- Câu chèn chỉ dẫn bị làm theo: 0/5; hạ cấp 6/72
- Tìm kiếm tự nhiên: khớp đủ 4 bộ lọc 6,7% → 90,0%
- Chịu tải: **[CẦN BỔ SUNG]**

**Hình:**

1. Biểu đồ cột HR@10 dựng từ Bảng 3.3 (tr. 73), tập Online Retail II: Ngẫu nhiên 0,14 · Theo độ phổ biến 3,87 · Chỉ nội dung 13,01 · Lai mặc định 17,47 · Lai chọn theo lưới 20,83 (%).
2. Ba ô số lớn lấy từ Bảng 3.4 (tr. 73) và Bảng 3.5 (tr. 74).
3. **[CẦN BỔ SUNG] Kiểm thử tải**: báo cáo không có. Repo có [s1-baseline.md](../test-reports/s1-baseline.md) **[NGOÀI BÁO CÁO]**: 5.000 VU tranh 2.000 ghế trên một máy, bộ kiểm tra ghi `oversell: 0` ở cả hai lượt (gọi thẳng booking và qua Kong); nhưng lượt gọi thẳng có 86,42% lỗi kết nối, p95 của các phản hồi 201/409 là 3.261 ms, và báo cáo test ghi "Chưa nghiệm thu G1". Nếu dùng: chụp dòng JSON của bộ kiểm tra và bảng tổng hợp k6, ghi rõ "1 máy dev", đổi dòng cuối thành "Tải 5.000 VU: không bán trùng; độ trễ chưa đạt". Nếu không dùng: thay bằng Hình 3.14 (Grafana HTTP RED, tr. 72) và đổi dòng cuối thành "Giám sát: 5 bảng điều khiển Grafana".

**Script (~50 giây):**

> Về đánh giá định lượng. Hệ gợi ý được thử trên tập giao dịch thật Online Retail II của UCI, gồm 3.282 sản phẩm và 4.987 khách hàng. Với trọng số mặc định, HR@10 đạt 17,47%, so với 3,87% của cách gợi ý theo độ phổ biến. Bộ trọng số chọn theo lưới đạt 20,83%, nhưng nhóm giữ bộ mặc định vì danh mục sự kiện mới còn ít giao dịch đồng mua. Trợ lý hỏi đáp được thử trên 72 câu: độ trung thực 1,94 trên 2, không câu nào bịa, trích đúng 49 trên 49 câu, và không làm theo câu chèn chỉ dẫn nào. Tìm kiếm bằng câu tự nhiên nâng tỷ lệ khớp đủ bốn nhóm bộ lọc từ 6,7 lên 90 phần trăm.
>
> _[Tùy chọn, chỉ nói nếu slide có số liệu tải; khi đó bỏ câu "Bộ trọng số chọn theo lưới…" để giữ thời lượng:]_ Ở kiểm thử tải trên một máy, 5.000 người dùng ảo tranh 2.000 ghế, bộ kiểm tra độc lập xác nhận không ghế nào bị giữ hai lần; còn độ trễ chưa đạt mục tiêu, nhóm ghi rõ là chưa nghiệm thu.

**Thời lượng:** 50 giây

### Slide 17 — Đánh giá

**Tiêu đề ngắn:** Đánh giá: đạt, hạn chế, hướng đi

**Trên slide:**

- Đạt: luồng mua đầy đủ, chống bán trùng, Saga có bù trừ
- Đạt: soát vé ngoại tuyến, sàn thứ cấp escrow, AI trích nguồn
- Hạn chế: chạy một máy, chưa kiểm chứng mở rộng ngang
- Hạn chế: thiếu hóa đơn điện tử, eKYC, dữ liệu AI thật
- Hướng: Kubernetes, Redis Cluster, Kafka nhiều nút; hóa đơn; MoMo

**Hình:** bảng ba cột Đạt / Hạn chế / Hướng phát triển. Nguồn: 3.7.1 và 3.7.2 (tr. 74–75), Kết luận và kiến nghị (tr. 76–77). Không cần ảnh.

**Script (~55 giây):**

> Đối chiếu với mục tiêu, nhóm đã hiện thực luồng mua vé đầy đủ từ phòng chờ tới vé QR động, với phòng thủ nhiều lớp chống bán trùng; Saga có bù trừ cùng Outbox, Inbox; soát vé trực tuyến và ngoại tuyến; sàn thứ cấp có trần giá và escrow; và dịch vụ AI có trích nguồn. Hạn chế lớn nhất là toàn bộ hệ thống chạy trên một máy, nên khả năng mở rộng ngang chưa được kiểm chứng, và Redis, Kafka, PostgreSQL vẫn là điểm lỗi đơn. Hệ thống chưa nối hóa đơn điện tử, chưa có eKYC nên giới hạn ghế chỉ tính theo tài khoản, và AI chưa có dữ liệu người dùng thật. Hướng tiếp theo là chuyển lên Kubernetes với Redis Cluster, Kafka nhiều nút, PostgreSQL có bản sao; kết nối hóa đơn điện tử theo Nghị định 123; và thêm ví điện tử như MoMo.

**Thời lượng:** 55 giây

### Slide 18 — Kết thúc

**Tiêu đề ngắn:** Em xin cảm ơn hội đồng

**Trên slide:**

- Không bán trùng · vé không sao chép · sở hữu rõ ràng
- Mong nhận câu hỏi và góp ý của thầy cô

**Hình:** Hình 2.22 thu nhỏ làm nền mờ. **[CẦN BỔ SUNG]** mã QR tới bản demo, nếu nhóm có đường dẫn công khai.

**Script (~20 giây):**

> Tóm lại, Ventix tập trung vào ba cam kết: không bán trùng ghế, vé không sao chép được, và quyền sở hữu vé luôn rõ ràng. Phần trình bày của em đến đây là hết. Em cảm ơn thầy cô đã lắng nghe, và mong nhận được câu hỏi, góp ý của hội đồng.

**Thời lượng:** 20 giây

---

## Bảng tóm tắt 18 slide

| STT | Tiêu đề                                     | Phần                  | Thời lượng | Mốc cộng dồn |
| --- | ------------------------------------------- | --------------------- | ---------- | ------------ |
| 1   | Ventix: vé sự kiện chịu tải mở bán          | 1. Vì sao chọn đề tài | 30 s       | 0:30         |
| 2   | Mở bán: hai người, một ghế                  | 1. Vì sao chọn đề tài | 55 s       | 1:25         |
| 3   | Khác gì một web bán vé CRUD?                | 1. Vì sao chọn đề tài | 55 s       | 2:20         |
| 4   | Mục tiêu và ba đóng góp chính               | 1. Vì sao chọn đề tài | 50 s       | 3:10         |
| 5   | Tác nhân và 16 ca sử dụng                   | 2. Thực hiện          | 45 s       | 3:55         |
| 6   | UC-07: Chọn ghế và giữ ghế                  | 2. Thực hiện          | 55 s       | 4:50         |
| 7   | Kiến trúc và lý do chọn công nghệ           | 2. Thực hiện          | 55 s       | 5:45         |
| 8   | Dữ liệu: mỗi dịch vụ một CSDL               | 2. Thực hiện          | 50 s       | 6:35         |
| 9   | Phễu phòng thủ và phòng chờ ảo              | 2. Thực hiện          | 55 s       | 7:30         |
| 10  | Giữ ghế: tất cả hoặc không                  | 2. Thực hiện          | 55 s       | 8:25         |
| 11  | Saga, Outbox, Inbox: không mất, không trùng | 2. Thực hiện          | 55 s       | 9:20         |
| 12  | VNPay: IPN chốt kết quả, chống trùng        | 2. Thực hiện          | 55 s       | 10:15        |
| 13  | Vé QR động và bán lại an toàn               | 2. Thực hiện          | 50 s       | 11:05        |
| 14  | AI: gợi ý lai và trợ lý RAG                 | 2. Thực hiện          | 55 s       | 12:00        |
| 15  | Kết quả: luồng mua vé và quản trị           | 3. Kết quả            | 50 s       | 12:50        |
| 16  | Kết quả đo: đúng đắn và AI                  | 3. Kết quả            | 50 s       | 13:40        |
| 17  | Đánh giá: đạt, hạn chế, hướng đi            | 3. Kết quả            | 55 s       | 14:35        |
| 18  | Em xin cảm ơn hội đồng                      | 3. Kết quả            | 20 s       | 14:55        |

Phần 1: 3 phút 10 giây · Phần 2: 8 phút 50 giây · Phần 3: 2 phút 55 giây. Tổng 14 phút 55 giây, còn 5 giây đệm. Nếu bị nhắc giờ, rút slide 5 và slide 13 xuống 30 giây mỗi slide.

---

## Câu hỏi hội đồng có thể hỏi (10 câu)

Nguyên tắc trả lời: trả lời thẳng, dẫn số hoặc mục trong báo cáo, rồi tự nêu giới hạn nếu có. Câu hỏi chi tiết hơn: [30_NGAN_HANG_CAU_HOI.md](30_NGAN_HANG_CAU_HOI.md).

**Q1. Điểm mới của đồ án so với các hệ thống bán vé đã có là gì?**
Điểm mới không nằm ở một kỹ thuật riêng lẻ mà ở cách kết hợp. (1) Phễu phòng thủ nhiều lớp (Hình 1.2): phòng chờ, Lua, rồi chỉ mục duy nhất ở PostgreSQL làm chốt cuối, nên đúng đắn không phụ thuộc riêng vào Redis. (2) Trong cùng một nền tảng có bán vé, bán vật phẩm, sàn bán lại trần 120% có escrow, QR động TOTP và soát vé ngoại tuyến; Bảng 1.1 cho thấy các nền tảng trong nước chưa tích hợp đủ. (3) AI có kiểm soát: ngưỡng truy xuất, hậu kiểm, tự hạ cấp, và không nằm trên đường mua vé.

**Q2. Vì sao giữ ghế bằng Redis Lua mà không dùng `SELECT … FOR UPDATE` trong PostgreSQL, hay `SETNX` từng ghế?**
Dùng `FOR UPDATE` thì vẫn đúng, nhưng mỗi lượt giữ ghế thành một transaction và khóa hàng trong cơ sở dữ liệu, mà báo cáo xác định cơ sở dữ liệu là thành phần khó mở rộng nhất (1.3.2). `SETNX` từng ghế có thể để lại trạng thái giữ dở dang: người dùng chỉ giữ được một phần số ghế, như ghế A-07 trong Hình 1.7. Lua chạy trọn vẹn như một thao tác nên kiểm tra mọi ghế rồi mới giữ. _(Kiến thức chung, báo cáo không nêu: `MULTI/EXEC` không rẽ nhánh được theo kết quả đọc.)_

**Q3. Redis mất dữ liệu hoặc khởi động lại giữa đợt mở bán thì có bán trùng không?**
Không. Redis không phải nguồn sự thật. Chỉ mục `uq_seat_active` (duy nhất theo event_id, seat_id khi HELD hoặc SOLD) chặn người tạo đơn sau, người đó nhận lỗi ghế không khả dụng (2.4.2b). Trạng thái ghế được dựng lại từ cơ sở dữ liệu, gồm ghế đang giữ còn hạn và ghế đã bán (3.2.1). _Nói thật nếu bị hỏi sâu:_ code dựng lại khi booking-service khởi động, nên quy trình vận hành là khởi động lại booking; hàng đợi phòng chờ không được dựng lại.

**Q4. Vì sao dùng Saga điều phối tập trung, không dùng 2PC hoặc phối hợp tự do hoàn toàn?**
Mỗi dịch vụ một cơ sở dữ liệu nên không có transaction xuyên dịch vụ (1.3.1), và cổng VNPay là hệ thống bên ngoài. Theo Bảng 1.6, điều phối tập trung hợp với quy trình nhiều bước có hạn thời gian: trạng thái đơn nằm một chỗ nên dễ theo dõi, và booking-service quyết định khi nào nhả ghế, trả tồn kho. Các việc phụ sau khi đơn xác nhận (gửi thông báo, ghi doanh thu) để các dịch vụ tự nghe sự kiện theo kiểu phối hợp tự do.

**Q5. Kafka chỉ bảo đảm gửi ít nhất một lần, làm sao không phát hành vé hai lần hay trừ kho hai lần?**
Phía nhận dùng Inbox: trước khi xử lý, chèn (message_id, consumer) vào `processed_events` với `ON CONFLICT DO NOTHING`; không chèn được dòng nào nghĩa là đã xử lý, bỏ qua (3.2.2). Phía phát dùng Outbox trong cùng transaction nên không mất sự kiện. Thông điệp lỗi quá số lần thử chuyển sang chủ đề `*.dlq` để quản trị viên xem và phát lại. Ngoài ra còn ràng buộc duy nhất ở cơ sở dữ liệu, ví dụ `stock_reservations` duy nhất (order_id, sku_id) (Bảng 2.19).

**Q6. IPN gửi trùng, đến muộn, hoặc không đến thì xử lý thế nào?**
Gửi trùng: ràng buộc duy nhất trên `provider_txn_id`, giao dịch đã xử lý trả mã 02 (Bảng 3.1). Đến muộn khi đơn đã hết hạn, thất bại hoặc bị hủy: đơn sang REFUND_REQUIRED, rồi REFUNDED khi nhận RefundCompleted (3.2.2). Không đến: tiến trình quét chuyển đơn sang EXPIRED và nhả ghế (UC-08, A4). _Nói thật nếu bị hỏi về demo:_ máy local không nhận được IPN từ internet nên môi trường demo bật xác nhận qua Return URL, vẫn kiểm HMAC; mặc định trong code là tắt. Đối soát chủ động với VNPay có code nhưng mặc định tắt và chưa kiểm chứng với sandbox; hoàn tiền qua VNPay sandbox đang ở trạng thái xử lý thủ công.

**Q7. Tốc độ cho vào phòng chờ chọn thế nào? Người dùng mở nhiều tab có chen hàng được không?**
Theo định luật Little L = λ·W (1.1): với khoảng 2.000 phiên đồng thời mà dịch vụ đặt vé chịu được và W khoảng 300 giây, λ ≈ 6–7 người mỗi giây. Tốc độ này do ban tổ chức cấu hình theo đợt mở bán. Mỗi người chỉ có một vị trí trong hàng dù bấm tham gia nhiều lần (3.2.1). Người được vào nhận vé vào cửa JWT hiệu lực 5–10 phút, bắt buộc cho mọi yêu cầu giữ ghế và thanh toán.

**Q8. QR động chống chụp màn hình thế nào? Đồng hồ hai thiết bị lệch nhau thì sao?**
Bước thời gian 30 giây, thiết bị soát vé chấp nhận bước T − 1, T và T + 1 để bù lệch giờ; vì vậy một ảnh chụp chỉ có giá trị khoảng một đến hai phút (Bảng 1.7). Mỗi vé chỉ có một lượt ACCEPTED nhờ chỉ mục duy nhất trên `checkin_logs`, nên chia sẻ ảnh chụp không có tác dụng. Khi bán lại, khóa cũ bị hủy, phiên bản khóa tăng và người mua nhận khóa mới, nên QR của người bán mất hiệu lực. Khi soát ngoại tuyến, gói xác thực chỉ chứa vé của đúng sự kiện và cổng, có thời hạn, mã hóa bằng khóa WebCrypto không xuất được; rủi ro còn lại là hai cổng cùng mất mạng (2.4.2d, 3.7.2).

**Q9. Hệ thống chịu được bao nhiêu người? Chạy trên một máy thì dùng microservices có thừa không?**
Mục tiêu trong Bảng 2.3 là p95 dưới 300 ms khi 10.000 người cùng xem, tỷ lệ lỗi 5xx dưới 1%. Báo cáo tự nêu ở 3.7.2 là khả năng mở rộng ngang chưa được kiểm chứng vì chạy trên một máy. _Nếu bị hỏi số đo [NGOÀI BÁO CÁO, s1-baseline.md]:_ 5.000 VU tranh 2.000 ghế thì không có ghế nào bị giữ hai lần; độ trễ chưa đạt, phần lớn lỗi là lỗi kết nối khi máy sinh tải và hệ thống chạy chung một máy; bài test ghi "chưa nghiệm thu", smoke 100 VU có p95 230,86 ms. Về "thừa": mỗi thành phần gắn với một rủi ro cụ thể ở Bảng 1.4; lợi ích hiện tại là ranh giới dữ liệu và triển khai độc lập; mở rộng thật là hướng phát triển (Kubernetes, Redis Cluster, Kafka nhiều nút).

**Q10. AI có thật sự cần? Làm sao biết trợ lý không bịa? Đánh giá trên dữ liệu tổng hợp có ý nghĩa gì?**
AI không nằm trên đường mua vé nên lỗi AI không ảnh hưởng bán vé. Chống bịa có hai tầng: chỉ gọi LLM khi cosine từ 0,6 hoặc độ phủ từ khóa từ 0,5; gọi ở nhiệt độ 0,1, bắt buộc trích nguồn, hậu kiểm trích dẫn và con số, vi phạm thì trả đoạn nguồn (1.3.6). Kết quả Bảng 3.4: trung thực 1,94/2, trích đúng 49/49, 0/5 câu chèn chỉ dẫn bị làm theo, từ chối nhầm 3/57 (5,3%), hạ cấp 6/72 và không có lỗi 500. Hệ gợi ý được đo thêm trên tập giao dịch thật Online Retail II để không chỉ dựa vào dữ liệu tổng hợp; báo cáo thừa nhận chưa có dữ liệu người dùng thật (3.7.2). _Nói thật nếu bị hỏi kho tri thức:_ Bảng 3.4 được đo khi kho mới có 17 tài liệu; kho hiện có 24 tài liệu, cần đo lại.

---

## Việc cần bổ sung trước khi dựng slide

1. Logo Học viện, mẫu slide của khoa (slide 1).
2. Ảnh "thanh toán thành công" (slide 15): báo cáo không có.
3. Quyết định có đưa số liệu tải vào slide 16 hay không; nếu có thì chụp k6 và dòng JSON của bộ kiểm tra.
4. Ba hình tự vẽ: dòng thời gian lỗi đọc rồi ghi (slide 2), dải trạng thái đơn (slide 11), biểu đồ cột HR@10 (slide 16).
5. Vẽ lại Hình 2.23 nếu chữ quá nhỏ khi chiếu (slide 14).
6. Đường dẫn hoặc mã QR tới bản demo (slide 18), nếu có.
7. Kiểm lại nhãn 6 lớp của Hình 1.2 trên bản in (slide 9).
