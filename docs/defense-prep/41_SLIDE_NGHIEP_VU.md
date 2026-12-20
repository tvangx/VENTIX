# 41 — 19 slide bảo vệ, bản tập trung nghiệp vụ (khoảng 15 phút)

> Thông điệp chính: **Ventix là giải pháp SaaS khép kín cho phân phối vé sự kiện.** Nền tảng có đủ nghiệp vụ cho bốn vai trò: mở bán, thanh toán, soát vé, bán lại, quản lý tiền, đối soát và kiểm toán. Mỗi nghiệp vụ có chính sách rõ ràng và công nghệ đi kèm.
> Mỗi slide nghiệp vụ trả lời hai câu: **giải quyết gì** (chính sách) và **làm thế nào** (công nghệ).
> **Cụm slide 8–10** là ba bài toán kỹ thuật cốt lõi, ghép từ slide 9, 10, 11 của bản kỹ thuật [40_NOI_DUNG_18_SLIDE.md](40_NOI_DUNG_18_SLIDE.md):
>
> - nhiều người truy cập cùng lúc;
> - chống trùng ghế;
> - nhất quán sự kiện giữa các dịch vụ.
>
> Các slide khác trong tài liệu 40 (UC-07, dữ liệu, VNPay) dùng làm slide dự phòng khi bị hỏi sâu.

## 0. Đọc trước: nguồn số liệu

Số trang ghi theo số in ở chân trang của `Ventix_BaoCao_DATN.pdf`. Có ba loại nhãn:

- Không nhãn: có trong báo cáo.
- **[NGOÀI BÁO CÁO]**: có trong ADR, code hoặc báo cáo test của repo, nhưng không có trong PDF. Hội đồng chỉ cầm PDF nên có thể hỏi "báo cáo ghi ở đâu".
- **[CẦN BỔ SUNG]**: chưa có, nhóm phải làm thêm.

**Phần tiền là chỗ hở lớn nhất.** Báo cáo chỉ nêu ở mức ý:

- sổ cái chỉ ghi thêm và chuỗi băm (Bảng 1.3, 2.19);
- tách tiền vé và tiền vật phẩm (Bảng 1.3, 2.13);
- hoàn tiền theo lô khi hủy sự kiện (1.2.3);
- "giải ngân sau khi trừ phí nền tảng" (UC-13);
- UC-15 "đối soát, hoàn tiền";
- FR-FIN-001…004 "Có" (PL.6).

Các con số và quy trình dưới đây là **[NGOÀI BÁO CÁO]**:

| Nội dung                                                                                                | Nguồn                                               |
| ------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| VAT 10% (giả định của nhóm), phí nền tảng 5% trên doanh thu thuần                                       | ADR-0012, ADR-0022; `services/finance/.env.example` |
| Quyết toán ban tổ chức: lập, duyệt, xác nhận chuyển khoản; công nợ (clawback) khi hoàn tiền sau chi trả | ADR-0022                                            |
| Đối soát với cổng: STATUS_MISMATCH tự sửa, AMOUNT_MISMATCH chờ người xử lý                              | ADR-0031, ADR-0036                                  |
| Ghi nhận tiền về kèm phí cổng                                                                           | ADR-0030                                            |
| Kiểm thử theo vai trò: ORGANIZER 12, ADMIN 17, BUYER 9, STAFF 8, chéo vai trò 6 kịch bản; 0 lỗi P0      | `docs/test-reports/e2e-roles-2026-12-11.md`         |
| Luồng tiền: 7 nhóm kịch bản PASS, sổ cái luôn cân                                                       | `docs/test-reports/money-flow-demo-2026-12-12.md`   |
| Thử tải 5.000 VU tranh 2.000 ghế: oversell 0, nhưng lỗi kết nối cao, **chưa nghiệm thu**                | `docs/test-reports/s1-baseline.md`                  |

**Chỗ báo cáo hoặc slide có thể bị bắt lỗi** (chi tiết: [08](08_CHENH_LECH_BAO_CAO_VS_CODE.md)):

1. Kiểm thử luồng tiền chạy với **cổng giả lập (mock)**, chưa chạy VNPay sandbox thật. Đối soát tự động mặc định tắt và chưa kiểm chứng với sandbox. Hoàn tiền VNPay bị từ chối thì chuyển xử lý thủ công (NEEDS_MANUAL).
2. Báo cáo ghi giới hạn mặc định 4 ghế, code là 6 ghế đang giữ. Slide không ghi số.
3. Báo cáo có "Combo" và "mã giảm giá", nhưng checkout đang chặn voucher và combo. Slide và script không nhắc tới.
4. Hoàn tiền:
   - Hoàn tiền lẻ do quản trị viên làm **đã chặn** đơn có vé đã bán lại (409 `REFUND_BLOCKED_RESOLD_TICKET`, money-flow mục 4d).
   - Hoàn tiền **theo lô khi hủy sự kiện** thì chưa kiểm tra điều này (08 dòng 21).
5. "IPN là căn cứ duy nhất": bản demo bật xác nhận qua Return URL (vẫn kiểm chữ ký) vì máy local không nhận được IPN.
6. Báo cáo (3.2.1) ghi "Redis khởi động lại thì dựng lại trạng thái ghế". Code chỉ dựng lại khi **booking-service khởi động**, nên slide 9 không nói "tự dựng lại khi Redis khởi động lại".
7. Hình 3.1 (StockRejected → FAILED, người dùng tự hủy đơn) khác code. Hình 2.15 cho vé phát hành khi nhận PaymentSucceeded, còn code nghe OrderConfirmed. Vì vậy slide 10 dùng **Hình 1.3** và script chỉ nói "khi đơn được xác nhận".
8. Nhãn 6 lớp trong Hình 1.2 lấy theo ghi chú [06](06_BIEU_DO_ANH_XA_CODE.md); kiểm lại trên bản in trước khi đọc.

---

## PHẦN 1. VÌ SAO CHỌN ĐỀ TÀI (slide 1–4, 3 phút 10 giây)

### Slide 1 — Tiêu đề

**Tiêu đề ngắn:** Ventix: SaaS phân phối vé sự kiện

**Trên slide** (dòng tên đề tài giữ nguyên văn nên được dài hơn 12 từ):

- Hệ sinh thái phân phối vé và vật phẩm sự kiện
- tích hợp sàn giao dịch thứ cấp và ứng dụng trí tuệ nhân tạo dựa trên kiến trúc microservices
- GVHD: GVC.TS. Nguyễn Duy Phương
- SV: Nguyễn Văn Tuấn · Nguyễn Minh Vũ · Tạ Cao Sơn

**Hình:** logo Học viện **[CẦN BỔ SUNG]**; nền mờ cắt từ Hình 3.6 (sơ đồ ghế, tr. 65).

**Script (~30 giây):**

> Em chào thầy cô trong hội đồng. Em là Nguyễn Văn Tuấn, đại diện nhóm gồm em, bạn Nguyễn Minh Vũ và bạn Tạ Cao Sơn, do thầy Nguyễn Duy Phương hướng dẫn. Đề tài của nhóm là Ventix, một giải pháp SaaS phân phối vé và vật phẩm sự kiện. Nền tảng gom toàn bộ nghiệp vụ vào một chỗ, từ mở bán, thanh toán, soát vé, bán lại cho tới quản lý dòng tiền. Em trình bày ba phần: bài toán, giải pháp, và kết quả.

**Thời lượng:** 30 giây

### Slide 2 — Bài toán của các bên

**Tiêu đề ngắn:** Bốn bên, bốn nỗi đau khi bán vé

**Trên slide:**

- Người mua: trang treo khi mở bán, mua lại dễ bị lừa
- Ban tổ chức: công cụ rời rạc, khó đối soát doanh thu
- Nhân viên soát vé: QR tĩnh bị chụp, mất sóng là tắc
- Quản trị viên: thiếu nhật ký tin cậy khi có khiếu nại
- Lợi ích mâu thuẫn: bán nhanh, công bằng, chống gian lận

**Hình:** Bảng 1.2 (nhu cầu và vấn đề của các bên, tr. 5), dựng lại thành 4 thẻ có biểu tượng vai trò. Nguồn ý: 1.1.2 (tr. 3), 1.1.4 (tr. 4–5).

**Script (~55 giây):**

> Bài toán bắt đầu từ bốn bên tham gia bán vé, mỗi bên một nỗi đau. Người mua gặp trang treo đúng lúc mở bán; mua lại vé qua mạng xã hội thì dễ bị lừa, còn giá chợ đen bị đẩy lên nhiều lần. Ban tổ chức bán vé, bán vật phẩm và soát vé bằng các công cụ rời rạc, nên số liệu không khớp và khó đối soát doanh thu. Nhân viên soát vé gặp vé QR tĩnh bị chụp màn hình; ở sân vận động, sóng di động quá tải thì thiết bị cần mạng sẽ làm tắc cổng. Quản trị viên thiếu nhật ký đáng tin cậy để đối chiếu khi có khiếu nại. Khó hơn nữa là lợi ích các bên mâu thuẫn. Ban tổ chức muốn bán hết vé nhanh nhất. Người mua muốn được đối xử công bằng. Quản trị viên cần chống gian lận mà không làm chậm luồng mua.

**Thời lượng:** 55 giây

### Slide 3 — Giải pháp

**Tiêu đề ngắn:** Giải pháp: một nền tảng khép kín

**Trên slide:**

- SaaS B2B: mỗi ban tổ chức là một tenant riêng
- Một luồng: lên sự kiện → bán vé, vật phẩm → soát
- Sàn bán lại chính thức: trần giá, giữ tiền trung gian
- Tiền qua nền tảng: thu hộ, ghi sổ, đối soát, chi trả
- AI hỗ trợ tìm sự kiện và giải đáp chính sách

**Hình:** Hình 1.1 (quy trình nghiệp vụ tổng thể, tr. 7) chiếm cả slide, tô màu 4 cụm: bán vé, vé và soát vé, bán lại, tiền.

**Script (~55 giây):**

> Giải pháp của nhóm là Ventix, một nền tảng SaaS theo mô hình B2B. Mỗi ban tổ chức là một đơn vị thuê bao, tự quản lý sự kiện, vé, vật phẩm và số liệu của mình. Thay vì nhiều công cụ rời rạc, mọi nghiệp vụ nằm trên một luồng liền mạch như hình 1.1:
>
> - ban tổ chức tạo sự kiện và sơ đồ ghế, quản trị viên duyệt;
> - người dùng chọn ghế, mua kèm vật phẩm, thanh toán qua VNPay và nhận vé QR động;
> - vé có thể bán lại trên sàn chính thức có trần giá;
> - nhân viên soát vé được cả khi mất mạng.
>
> Điểm khác với một trang bán vé thông thường là tiền cũng đi qua nền tảng. Hệ thống thu hộ, ghi sổ, đối soát với cổng thanh toán, rồi chi trả cho ban tổ chức và người bán lại. AI được đặt ở vai trò hỗ trợ: giúp tìm sự kiện và giải đáp chính sách.

**Thời lượng:** 55 giây

### Slide 4 — Mục tiêu và đóng góp

**Tiêu đề ngắn:** Mục tiêu và ba đóng góp chính

**Trên slide:**

- Mục tiêu: không bán trùng, chống sao chép vé, rõ sở hữu
- ① Mở bán chịu tải: phòng chờ, giữ ghế, chống bán trùng
- ② Vòng đời vé kiểm soát: QR động, bán lại có escrow
- ③ Tiền minh bạch: sổ cái, đối soát, chi trả, kiểm toán
- Phạm vi: web, PWA, VNPay sandbox; hóa đơn điện tử: thiết kế

**Hình:** ba khối ①②③ kèm biểu tượng. Nguồn mục tiêu: 1.2.1 (tr. 5). Nguồn phạm vi: 1.2.2 và Mở đầu mục 4 (tr. 2).

**Ghi chú (không nói):** phân công theo PDF tr. 6–7:

- Tuấn: ① và ③, cùng AI và giám sát;
- Sơn: ② (vé, soát vé, bán lại);
- Vũ: giao diện.

**Script (~50 giây):**

> Theo báo cáo, nhóm đặt ba mục tiêu cốt lõi: không bán trùng ghế kể cả lúc cao điểm, vé điện tử không sao chép được, và quyền sở hữu vé luôn rõ ràng. Từ đó có ba đóng góp.
>
> - Thứ nhất, quy trình mở bán chịu tải: phòng chờ, giữ ghế, chống bán trùng nhiều lớp.
> - Thứ hai, vòng đời vé có kiểm soát: QR động, soát vé một lần, bán lại có giữ tiền trung gian.
> - Thứ ba, dòng tiền minh bạch: sổ cái chỉ ghi thêm, đối soát, chi trả và nhật ký kiểm toán.
>
> Về phạm vi, thanh toán dùng sandbox của VNPay, còn hóa đơn điện tử mới ở mức thiết kế tích hợp.

**Thời lượng:** 50 giây

---

## PHẦN 2. GIẢI PHÁP VÀ CÁCH LÀM (slide 5–15, 9 phút 5 giây)

Thứ tự trong phần này:

- **Slide 5–7:** tổng quan và chuẩn bị bán.
- **Slide 8–10:** ba bài toán kỹ thuật khi mở bán và thanh toán.
- **Slide 11–15:** vòng đời vé, tiền và AI.

### Slide 5 — Vai trò và chức năng

**Tiêu đề ngắn:** Bốn vai trò, mười sáu ca sử dụng

**Trên slide:**

- Người mua: tìm, giữ ghế, thanh toán, ví vé, bán lại
- Ban tổ chức: sự kiện, sơ đồ ghế, vật phẩm, doanh thu
- Nhân viên: soát vé trực tuyến và ngoại tuyến
- Quản trị: duyệt, hoàn tiền, tranh chấp, đối soát, kiểm toán
- Bên ngoài: VNPay, dịch vụ gửi thư, Gemini API, Polygon Amoy

**Hình:** Hình 2.2 (biểu đồ ca sử dụng tổng quát, tr. 26). Mỗi tác nhân một màu, khớp với gạch đầu dòng. Danh sách UC: Bảng 2.4 (tr. 26–27).

**Script (~40 giây):**

> Hệ thống phục vụ bốn vai trò chính, cùng khách vãng lai, qua mười sáu ca sử dụng.
>
> - Người mua tìm sự kiện, giữ ghế, thanh toán, quản lý ví vé và bán lại.
> - Ban tổ chức quản lý sự kiện, sơ đồ ghế, vật phẩm và theo dõi doanh thu, chi trả.
> - Nhân viên soát vé trực tuyến và ngoại tuyến.
> - Quản trị viên duyệt, xử lý hoàn tiền, tranh chấp, đối soát và xem nhật ký kiểm toán.
>
> Bên ngoài, hệ thống làm việc với VNPay, dịch vụ gửi thư, Gemini API và mạng Polygon Amoy.

**Thời lượng:** 40 giây

### Slide 6 — Kiến trúc giải pháp

**Tiêu đề ngắn:** Kiến trúc: mỗi nghiệp vụ một dịch vụ

**Trên slide:**

- 9 dịch vụ nghiệp vụ + AI, mỗi dịch vụ một CSDL
- Kong: một cửa vào, giới hạn tần suất
- Kafka + Outbox/Inbox: sự kiện không mất, không trùng
- Redis: phòng chờ, giữ ghế, sơ đồ ghế thời gian thực
- AI hay vật phẩm lỗi không làm dừng bán vé

**Hình:** Hình 2.22 (kiến trúc tổng thể, tr. 51). Gắn nhãn nghiệp vụ cạnh từng dịch vụ theo Bảng 2.12 (tr. 45):

| Dịch vụ | Nghiệp vụ          |
| ------- | ------------------ |
| booking | Đơn và giữ ghế     |
| payment | VNPay và hoàn tiền |
| ticket  | Vé và soát vé      |
| resale  | Niêm yết và escrow |
| finance | Sổ cái và chi trả  |

**Script (~45 giây):**

> Về công nghệ, nhóm tách hệ thống theo miền nghiệp vụ: chín dịch vụ nghiệp vụ và một dịch vụ AI, mỗi dịch vụ một cơ sở dữ liệu.
>
> - booking lo đơn và giữ ghế;
> - payment lo VNPay và hoàn tiền;
> - ticket lo vé và soát vé;
> - resale lo niêm yết và escrow;
> - finance lo sổ cái và chi trả.
>
> Lý do là tải không đều: lúc mở bán, đặt vé và thanh toán chịu tải lớn hơn hẳn, còn lỗi ở dịch vụ gợi ý không được làm dừng việc mua vé. Mọi yêu cầu đi qua cổng Kong. Các dịch vụ báo cho nhau qua Kafka, còn Redis lo phòng chờ và giữ ghế; em sẽ trình bày kỹ ở các slide sau.

**Thời lượng:** 45 giây

### Slide 7 — Nghiệp vụ ban tổ chức

**Tiêu đề ngắn:** Ban tổ chức: từ hồ sơ đến mở bán

**Trên slide:**

- Hồ sơ pháp nhân → quản trị viên duyệt ban tổ chức
- Sơ đồ Khu vực → Khối → Hàng → Ghế, kéo thả
- Hạng vé: giá, hạn mức, đợt mở bán, bật hàng đợi
- Sơ đồ đã công bố bất biến; sửa phải tạo phiên bản
- Sự kiện chỉ công khai sau khi quản trị viên duyệt

**Hình:**

- Hình 3.12 (màn hình phê duyệt sự kiện, tr. 71).
- Hình 2.19 (lược đồ event_db, tr. 49), thu nhỏ.

Nguồn quy tắc: 1.2.3 (tr. 7), 2.5.2 (tr. 49).

**Script (~50 giây):**

> Đi vào nghiệp vụ, bắt đầu từ ban tổ chức. Muốn bán vé, người dùng phải gửi hồ sơ pháp nhân để quản trị viên duyệt thành ban tổ chức. Ban tổ chức nhập thông tin sự kiện, chọn địa điểm và thiết kế sơ đồ theo cấp khu vực, khối, hàng, ghế, bằng kéo thả hoặc nhập JSON. Mỗi sự kiện có nhiều hạng vé, mỗi hạng có giá, hạn mức và thời gian mở bán riêng. Từng đợt mở bán cấu hình được việc có bật hàng đợi hay không, và tốc độ cho vào. Có hai quy tắc quan trọng:
>
> - sơ đồ ghế đã công bố là bất biến; muốn sửa phải tạo phiên bản mới, và chỉ được sửa trước khi mở bán;
> - sự kiện chỉ hiện công khai sau khi quản trị viên duyệt.

**Thời lượng:** 50 giây

### Slide 8 — Bài toán 1: nhiều người truy cập cùng lúc

**Tiêu đề ngắn:** Nhiều người truy cập: phễu nhiều lớp

**Giải quyết gì:**

- Mục tiêu thiết kế là 10.000 người dùng đồng thời, p95 < 300 ms (Bảng 2.3).
- Cơ sở dữ liệu là thành phần khó mở rộng nhất.
- Người đến trước phải được vào trước.

**Trên slide:**

- Kong → phòng chờ → Lua → unique index → Kafka
- Lớp sau đắt hơn, chỉ nhận yêu cầu đã lọc
- Phòng chờ: sorted set Redis, xếp theo thứ tự đến
- Mỗi người một vị trí; đến lượt nhận admission token
- Little: L = λ·W, 2.000 phiên / 300 s ≈ 6–7/giây

**Hình:**

- Hình 1.2 (mô hình phòng thủ nhiều lớp, tr. 11), chiếm nửa trái slide; kiểm lại nhãn 6 lớp trên bản in (mục 0, dòng 8).
- Công thức (1.1) đặt dưới hình.
- Hình 3.5 (màn hình phòng chờ, tr. 64), nửa phải.

**Ghi chú (không nói):**

- Admission token là JWT ngắn hạn 5–10 phút.
- Số N người mỗi giây do ban tổ chức đặt theo từng đợt mở bán (slide 7).
- Không đưa số liệu thử tải lên slide này; xem Q10.

**Script (~55 giây):**

> Bây giờ em đi vào ba bài toán kỹ thuật lớn nhất. Thứ nhất là phút mở bán. Mục tiêu thiết kế là 10.000 người dùng đồng thời, trong khi cơ sở dữ liệu là thành phần khó mở rộng nhất. Nhóm tổ chức hệ thống như một cái phễu: mỗi lớp loại bớt yêu cầu thừa, để lớp sau, vốn đắt hơn, chỉ nhận lượng vừa sức.
>
> - Ngoài cùng, Kong giới hạn tần suất.
> - Tiếp theo là phòng chờ trên sorted set của Redis. Người dùng được xếp theo thứ tự đến, mỗi người một vị trí dù bấm nhiều lần. Đến lượt, người dùng nhận một vé thông hành ngắn hạn để vào trang chọn ghế.
>
> Mỗi giây cho bao nhiêu người vào? Nhóm dùng định luật Little. Nếu hệ thống giữ được khoảng 2.000 phiên và mỗi người mất 5 phút để mua, thì cho vào khoảng 6 đến 7 người mỗi giây.

**Thời lượng:** 55 giây

### Slide 9 — Bài toán 2: chống trùng ghế

**Tiêu đề ngắn:** Chống trùng ghế: Lua và unique index

**Giải quyết gì:** hai người cùng bấm một ghế trong cùng một khoảnh khắc. Hệ thống phải không bán trùng, đồng thời không khóa thừa ghế.

**Trên slide:**

- Giữ ghế 10 phút: đủ các ghế, hoặc không ghế nào
- Một lệnh Lua: kiểm mọi ghế rồi mới giữ, nguyên tử
- Một ghế bận → từ chối cả yêu cầu, không khóa thừa
- Hết TTL chưa trả tiền: tự nhả, SSE cập nhật sơ đồ
- Chốt cuối: uq_seat_active khi HELD/SOLD; Redis không phải nguồn sự thật

**Hình:**

- Hình 1.7 (hai người dùng tranh ghế A-06, tr. 20), đặt giữa slide.
- Hình 3.6 (sơ đồ ghế có đồng hồ giữ ghế, tr. 65), góc phải, cỡ nhỏ.

Chỉ mục: `uq_seat_active (event_id, seat_id) WHERE state IN (HELD, SOLD)`.

**Ghi chú (không nói):**

- Giới hạn ghế mỗi tài khoản: code là 6 ghế đang giữ, báo cáo ghi 4. Không nói số.
- Trạng thái ghế trong Redis được dựng lại từ DB khi booking-service khởi động (mục 0, dòng 6).

**Script (~55 giây):**

> Bài toán thứ hai: hai người cùng bấm một ghế. Chính sách là giữ ghế 10 phút theo nguyên tắc tất cả hoặc không, và mỗi tài khoản chỉ giữ một số ghế giới hạn. Redis xử lý từng lệnh tuần tự, và một kịch bản Lua chạy trọn vẹn như một thao tác, không lệnh nào chen vào giữa. Trên hình:
>
> - người dùng A giữ được A-05 và A-06;
> - người dùng B đến sau chọn A-06 và A-07 thì bị từ chối cả yêu cầu, và A-07 cũng không bị khóa thừa.
>
> Hết 10 phút mà chưa thanh toán thì ghế tự nhả, và sơ đồ ghế của mọi người được cập nhật qua SSE. Redis không phải nguồn sự thật. Nếu Redis mất dữ liệu và hai người cùng giữ được một ghế, người tạo đơn sau sẽ vi phạm chỉ mục duy nhất trong PostgreSQL và nhận lỗi ghế không khả dụng.

**Thời lượng:** 55 giây

### Slide 10 — Bài toán 3: đơn hàng xuyên dịch vụ

**Tiêu đề ngắn:** Đơn hàng xuyên dịch vụ: Saga, Outbox, Inbox

**Giải quyết gì:** một đơn vé kèm vật phẩm đi qua các dịch vụ booking, merch, payment, ticket và finance. Hệ thống phải không mất sự kiện, không xử lý trùng, và mọi ngoại lệ phải có chính sách.

**Trên slide:**

- Một đơn: vé + vật phẩm; xác nhận khi IPN hợp lệ
- Saga điều phối: booking giữ máy trạng thái đơn
- Outbox: ghi sự kiện cùng transaction, relay gửi Kafka
- Inbox: processed_events, nhận lại thì bỏ qua
- Quá hạn, thất bại: nhả ghế, trả kho; tiền muộn: hoàn

**Hình:**

- Hình 1.3 (phát sự kiện thanh toán qua Outbox và Kafka, tr. 13).
- Dải trạng thái tự vẽ theo Bảng 2.13 và mục 3.2.2: PENDING → AWAITING_PAYMENT → CONFIRMED; nhánh EXPIRED / CANCELLED → REFUND_REQUIRED → REFUNDED.
- Không dùng Hình 3.1 (mục 0, dòng 7).
- Bảng 3.1 (mã phản hồi IPN, tr. 58) để ở slide dự phòng.

**Ghi chú (không nói):**

- Relay đọc lô 100 dòng với `FOR UPDATE SKIP LOCKED`, nên nhiều bản sao chạy song song mà không gửi trùng.
- Inbox là bảng `processed_events (message_id, consumer)`.
- Đơn quá hạn do tiến trình quét theo `expires_at`, không dựa vào thông báo hết hạn của Redis.
- Mã giao dịch VNPay `provider_txn_id` là unique, nên IPN gửi lặp không tạo hai giao dịch.

**Script (~60 giây):**

> Bài toán thứ ba: một đơn đi qua nhiều dịch vụ. Người mua có thể mua vé kèm vật phẩm trong một đơn, tiền vé và tiền vật phẩm lưu riêng. Tồn kho vật phẩm được giữ khi tạo đơn, chốt khi thanh toán, trả lại khi hủy. Đơn chỉ được xác nhận khi IPN của VNPay đúng chữ ký và đúng số tiền. Nhóm dùng Saga điều phối: booking-service giữ máy trạng thái của đơn.
>
> - Để không mất sự kiện, mỗi dịch vụ ghi sự kiện vào bảng outbox trong cùng transaction với dữ liệu nghiệp vụ, rồi mới gửi lên Kafka.
> - Kafka có thể gửi lặp, nên bên nhận ghi mã thông điệp vào bảng processed_events; gặp lại thì bỏ qua.
>
> Ngoại lệ đều có chính sách: quá hạn hoặc thất bại thì nhả ghế, trả kho; tiền về sau khi đơn hết hạn thì chuyển sang hoàn tiền.

**Thời lượng:** 60 giây

### Slide 11 — Vé điện tử và soát vé

**Tiêu đề ngắn:** Vé QR động, soát cả khi mất mạng

**Trên slide:**

- Mỗi ghế một vé, khóa TOTP riêng, lưu mã hóa AES-256-GCM
- QR đổi mỗi 30 giây; ảnh chụp chỉ sống 1–2 phút
- Mỗi vé vào cổng một lần; quét lại ghi DUPLICATE
- Vé đang bán lại, đã hoàn, bị thu hồi: từ chối
- Mất mạng: tải trước gói vé mã hóa, đồng bộ theo lô

**Hình:**

- Hình 1.4 (sinh và xác thực QR động, tr. 14).
- Hình 3.9 (ứng dụng soát vé, tr. 68).

Nguồn: 1.3.4, UC-11 (Bảng 2.7), 2.4.2d, 3.2.4.

**Script (~45 giây):**

> Khi đơn được xác nhận, mỗi ghế sinh một vé điện tử với khóa bí mật riêng, lưu ở dạng mã hóa. Ví vé hiển thị QR đổi mỗi 30 giây theo thuật toán TOTP, nên ảnh chụp màn hình chỉ còn giá trị khoảng một đến hai phút. Mỗi vé chỉ được vào cổng một lần; hai cổng quét cùng một vé thì một lượt hợp lệ, lượt kia ghi trùng. Vé đang niêm yết bán lại, đã hoàn tiền hoặc bị thu hồi thì không soát được. Trước giờ mở cổng, ứng dụng tải trước gói dữ liệu vé đã mã hóa để vẫn soát được khi mất mạng, rồi đồng bộ theo lô khi có mạng lại.

**Thời lượng:** 45 giây

### Slide 12 — Sàn bán lại

**Tiêu đề ngắn:** Sàn bán lại: chính sách chống phe vé

**Trên slide:**

- Chỉ vé chưa soát; giá tối đa 120% giá gốc
- Đóng băng vé, ẩn QR trước khi niêm yết
- Tiền người mua vào escrow; chuyển chủ, cấp khóa mới
- Giải ngân khi người mua soát vé, hoặc sau 24 giờ
- Có khiếu nại: dừng giải ngân, quản trị viên quyết định

**Hình:**

- Hình 2.18 (tuần tự giao dịch vé thứ cấp, tr. 44).
- Hình 3.10 (niêm yết và mua vé bán lại, tr. 69).

Nguồn: UC-13 (Bảng 2.8, tr. 30–31), 3.2.5 (tr. 59).

**Script (~50 giây):**

> Sàn bán lại là cách nhóm dẹp chợ đen bằng chính sách. Người bán chỉ niêm yết được vé chưa soát, giá không quá 120% giá gốc. Vé bị đóng băng và ẩn QR trước khi tin niêm yết xuất hiện, nên người bán không thể vừa bán vừa mang vé vào cổng. Khi có người mua, tiền được giữ ở tài khoản trung gian. Hệ thống chuyển chủ sở hữu, thu hồi khóa cũ và cấp khóa mới cho người mua. Người bán chỉ nhận tiền, sau khi trừ phí nền tảng, khi người mua đã soát vé thành công hoặc 24 giờ sau khi sự kiện kết thúc. Nếu có khiếu nại, việc giải ngân tạm dừng để quản trị viên quyết định hoàn tiền hay giải ngân.

**Thời lượng:** 50 giây

### Slide 13 — Dòng tiền

**Tiêu đề ngắn:** Dòng tiền: thu hộ, ghi sổ, chi trả

**Trên slide:**

- Thu hộ qua VNPay; không lưu dữ liệu thẻ
- Ghi doanh thu khi đơn xác nhận; tách vé, vật phẩm, VAT
- Sổ cái kép chỉ ghi thêm: Nợ luôn bằng Có
- Quyết toán ban tổ chức: yêu cầu → duyệt → chuyển khoản
- Hoàn tiền sau khi đã chi: ghi công nợ, trừ kỳ sau

**Hình:** tự vẽ sơ đồ dòng tiền của một đơn 450.000đ (2 vé 150.000đ + 1 áo 150.000đ, giá đã gồm VAT) **[NGOÀI BÁO CÁO: ADR-0012, ADR-0022; tham số VAT 10% là giả định của nhóm]**:

| Khoản                                | Số tiền  |
| ------------------------------------ | -------- |
| Khách trả                            | 450.000đ |
| VAT 10% (vé 27.273 + áo 13.636)      | 40.909đ  |
| Doanh thu thuần                      | 409.091đ |
| Phí nền tảng 5% trên doanh thu thuần | 20.455đ  |
| Ban tổ chức nhận                     | 388.636đ |

Góc dưới ghi nguồn có trong báo cáo: Bảng 1.3 (tr. 9), Bảng 2.12 (finance_db: ledger_entries, revenue_records, payouts, audit_logs), PL.6 FR-FIN-001…004.

**Script (~55 giây):**

> Phần nghiệp vụ tiền. Nền tảng thu hộ qua VNPay và không lưu dữ liệu thẻ. Doanh thu chỉ được ghi khi đơn đã xác nhận, tách riêng vé, vật phẩm và thuế giá trị gia tăng. Mọi đồng tiền được ghi vào sổ cái kép: mỗi nghiệp vụ có tổng Nợ bằng tổng Có. Sổ chỉ được ghi thêm; sai thì ghi bút toán đảo chứ không sửa. Lấy ví dụ một đơn 450.000 đồng gồm hai vé và một áo. Với cấu hình hiện tại là VAT 10% và phí nền tảng 5% trên doanh thu thuần:
>
> - thuế là 40.909 đồng;
> - phí nền tảng là 20.455 đồng;
> - ban tổ chức nhận 388.636 đồng.
>
> Ban tổ chức yêu cầu quyết toán, quản trị viên duyệt rồi xác nhận chuyển khoản. Nếu khán giả được hoàn tiền sau khi đã chi, hệ thống ghi công nợ và trừ vào kỳ sau.

**Thời lượng:** 55 giây

### Slide 14 — Đối soát, hoàn tiền, tuân thủ

**Tiêu đề ngắn:** Đối soát, hoàn tiền và tuân thủ

**Trên slide:**

- Đối soát: IPN thất lạc tự sửa, lệch tiền chờ người
- Ghi nhận tiền về tài khoản sàn kèm phí cổng
- Hủy sự kiện: dừng bán, thu hồi niêm yết, hoàn theo lô
- Nhật ký kiểm toán chuỗi băm SHA-256: sửa là phát hiện
- Bám NĐ 123/2020, NĐ 70/2025, Luật GTGT, PCI-DSS

**Hình:**

- Bên phải: Bảng 1.3 (ràng buộc pháp lý và cách đáp ứng, tr. 9).
- Bên trái: **[CẦN BỔ SUNG]** một ảnh màn hình theo money-flow-demo mục 3.3 và 3.6:
  - `/admin/reconciliation`: tab đối soát, có dòng "Quét 2 · lệch 2 · đã áp dụng 1";
  - hoặc `/admin/money-flow`: bảng cân đối thử "Sổ cái cân".

Nguồn có trong báo cáo: 1.2.3 (hủy sự kiện, tr. 8), Bảng 2.19 (audit_logs, tr. 48). Quy trình đối soát và ghi nhận tiền về là **[NGOÀI BÁO CÁO: ADR-0030, ADR-0031]**.

**Script (~50 giây):**

> Tiền thì phải đối soát được. Một tiến trình định kỳ hỏi lại cổng thanh toán các giao dịch còn treo:
>
> - cổng đã thu mà hệ thống chưa nhận IPN thì sửa qua đúng đường xử lý IPN;
> - lệch số tiền hoặc giao dịch bất thường thì không tự sửa, mà ghi thành chênh lệch chờ quản trị viên.
>
> Khi ban tổ chức hủy sự kiện, hệ thống dừng mở bán, thu hồi tin bán lại và tạo đợt hoàn tiền theo lô cho mọi đơn đã thanh toán. Mọi thao tác nhạy cảm được ghi vào nhật ký kiểm toán liên kết bằng chuỗi băm SHA-256; sửa một dòng là phát hiện được. Thiết kế bám theo Nghị định 123 và 70 về hóa đơn, Luật thuế giá trị gia tăng và PCI-DSS.

**Thời lượng:** 50 giây

### Slide 15 — AI phục vụ nghiệp vụ

**Tiêu đề ngắn:** AI phục vụ người mua và vận hành

**Trên slide:**

- Gợi ý lai: sự kiện tương tự, thịnh hành, vật phẩm kèm
- Tìm bằng câu tự nhiên: "rock Hà Nội cuối tuần dưới 500k"
- Trợ lý chính sách có trích nguồn; tra vé, đơn của mình
- Thiếu căn cứ thì từ chối; che dữ liệu cá nhân
- AI lỗi, bán vé vẫn chạy bình thường

**Hình:**

- Hình 3.13 (khung trò chuyện có trích nguồn, tr. 72).
- Hình 3.4 (trang chủ có khu vực gợi ý, tr. 64).

Nguồn: 1.2.3 "Hỗ trợ thông minh" (tr. 8), 3.3 (tr. 59–62).

**Script (~40 giây):**

> AI được dùng ở chỗ phục vụ nghiệp vụ.
>
> - Hệ gợi ý lai kết hợp nội dung, hành vi đồng mua và độ thịnh hành để đề xuất sự kiện tương tự và vật phẩm bán kèm.
> - Người dùng có thể gõ một câu như "đêm nhạc rock ở Hà Nội cuối tuần này dưới 500k"; LLM chỉ tách câu thành bộ lọc.
> - Trợ lý trả lời về giữ ghế, hoàn tiền, bán lại từ kho chính sách đã duyệt, kèm trích nguồn. Trợ lý cũng tra cứu vé và đơn của chính người hỏi mà không đưa dữ liệu cá nhân qua LLM.
>
> Thiếu căn cứ thì từ chối; AI lỗi thì việc bán vé vẫn chạy bình thường.

**Thời lượng:** 40 giây

---

## PHẦN 3. KẾT QUẢ (slide 16–19, 2 phút 40 giây)

### Slide 16 — Màn hình theo vai trò

**Tiêu đề ngắn:** Kết quả: đủ màn hình cho bốn vai trò

**Trên slide:**

- Người mua: phòng chờ, sơ đồ ghế, ví vé QR động
- Nhân viên: soát vé báo xanh, vàng, đỏ
- Người bán lại: thấy giá gốc và giá tối đa
- Ban tổ chức: doanh thu vé, vật phẩm, lượt vào cổng
- Quản trị: duyệt sự kiện, chi trả, đối soát

**Hình** (lưới 3×2, mỗi ảnh một chú thích ngắn):

1. Hình 3.6, sơ đồ ghế và đồng hồ giữ ghế (tr. 65).
2. Hình 3.8, ví vé QR động (tr. 67).
3. Hình 3.9, ứng dụng soát vé (tr. 68).
4. Hình 3.10, niêm yết bán lại (tr. 69).
5. Hình 3.11, bảng doanh thu của Ban tổ chức (tr. 70).
6. **[CẦN BỔ SUNG]** màn hình tài chính của Quản trị viên; báo cáo chưa có ảnh này. Gợi ý chụp:
   - `/admin/payouts`: khoản chờ duyệt, số tài khoản đã che `****`;
   - hoặc `/admin/resale-payouts`: 330.000 − phí 16.500 = 313.500 (e2e-roles A11).

   Nếu không kịp thì dùng Hình 3.12 (duyệt sự kiện, tr. 71).

**Script (~45 giây):**

> Phần kết quả. Mỗi vai trò đều có màn hình làm việc hoàn chỉnh.
>
> - Người mua có phòng chờ hiển thị vị trí, sơ đồ ghế thời gian thực với đồng hồ giữ ghế, và ví vé có QR động.
> - Nhân viên có ứng dụng soát vé báo kết quả bằng màu: xanh là hợp lệ, vàng là đã soát, đỏ là không hợp lệ.
> - Người bán lại thấy giá gốc và mức giá tối đa khi niêm yết.
> - Ban tổ chức xem doanh thu vé và vật phẩm tách riêng, lượt vào cổng theo thời gian thực.
> - Quản trị viên duyệt sự kiện, duyệt chi trả và đối soát.

**Thời lượng:** 45 giây

### Slide 17 — Kiểm chứng

**Tiêu đề ngắn:** Kiểm chứng: nghiệp vụ, tiền, AI

**Trên slide:**

- Theo vai trò: 52 kịch bản, 0 lỗi nghiêm trọng (P0)
- Luồng tiền: IPN trùng, trễ, lệch tiền, hoàn, chi trả: PASS
- Sổ cái luôn cân sau mọi kịch bản
- Gợi ý lai HR@10 17,47% (theo độ phổ biến 3,87%)
- Trợ lý trung thực 1,94/2; tìm kiếm khớp 6,7% → 90%

**Hình:**

1. Bảng nhỏ "Vai trò | Số kịch bản": ORGANIZER 12 · ADMIN 17 · BUYER 9 · STAFF 8 · chéo vai trò 6 **[NGOÀI BÁO CÁO: e2e-roles mục 2]**.
2. Ảnh bảng cân đối thử "Sổ cái cân" **[CẦN BỔ SUNG, NGOÀI BÁO CÁO: money-flow-demo mục 3.3]**.
3. Ba ô số AI từ Bảng 3.3, 3.4, 3.5 (tr. 73–74).

**Ghi chú:**

- "52 kịch bản" là tổng số kịch bản được ghi trong e2e-roles.
- Báo cáo test ghi "phần lớn PASS"; một số mục chưa chạy (camera, Google) và có 2 lỗi P1. Khi nói thì dùng chữ "phần lớn đạt", không nói "đạt hết".
- Toàn bộ kiểm thử luồng tiền chạy với cổng giả lập.
- Kết quả thử tải **không** đưa lên slide; chỉ trả lời khi được hỏi (Q10).

**Script (~45 giây):**

> Về kiểm chứng. Nhóm chạy kiểm thử đầu cuối theo từng vai trò, tổng cộng năm mươi hai kịch bản; phần lớn đạt và không có lỗi nghiêm trọng. Luồng tiền được kiểm riêng với cổng thanh toán giả lập. Thanh toán thành công, thất bại, IPN trùng, IPN đến trễ, lệch số tiền, hoàn tiền và chi trả đều cho kết quả đúng, và sổ cái luôn cân. Về AI:
>
> - hệ gợi ý đạt HR@10 17,47%, so với 3,87% của cách gợi ý theo độ phổ biến;
> - trợ lý đạt độ trung thực 1,94 trên 2;
> - tìm kiếm tự nhiên khớp đủ bộ lọc 90%, so với 6,7%.

**Thời lượng:** 45 giây

### Slide 18 — Đánh giá

**Tiêu đề ngắn:** Đánh giá: đạt, hạn chế, hướng đi

**Trên slide:**

- Đạt: trọn vòng đời từ lên sự kiện tới chi trả
- Đạt: chính sách cho từng ngoại lệ thanh toán, hoàn tiền
- Hạn chế: một máy, sandbox, chưa nối hóa đơn điện tử
- Hạn chế: chưa eKYC; AI chưa có dữ liệu thật
- Hướng: hóa đơn điện tử, MoMo, Kubernetes

**Hình:** bảng ba cột Đạt / Hạn chế / Hướng phát triển. Nguồn: 3.7 (tr. 74–75) và Kết luận (tr. 76–77).

**Script (~50 giây):**

> Đối chiếu với mục tiêu, nhóm đã hiện thực trọn vòng đời, từ lên sự kiện, mở bán, thanh toán, soát vé, bán lại tới chi trả, và mỗi ngoại lệ đều có chính sách xử lý. Hạn chế:
>
> - hệ thống mới chạy trên một máy, nên khả năng mở rộng ngang chưa được kiểm chứng;
> - thanh toán mới ở sandbox, hóa đơn điện tử chưa nối nhà cung cấp;
> - chống một người nhiều tài khoản mới dựa vào xác minh email, chưa có eKYC;
> - AI chưa có dữ liệu người dùng thật.
>
> Hướng tiếp theo là kết nối hóa đơn điện tử theo Nghị định 123, thêm ví điện tử như MoMo, và chuyển lên Kubernetes để loại bỏ điểm lỗi đơn.

**Thời lượng:** 50 giây

### Slide 19 — Kết thúc

**Tiêu đề ngắn:** Em xin cảm ơn hội đồng

**Trên slide:**

- Mở bán công bằng, vé không sao chép, tiền minh bạch
- Mong nhận câu hỏi và góp ý của thầy cô

**Hình:** Hình 1.1 thu nhỏ làm nền mờ.

**Script (~20 giây):**

> Tóm lại, Ventix là một nền tảng khép kín cho bán vé sự kiện: mở bán công bằng, vé không sao chép được, bán lại có kiểm soát và tiền minh bạch. Em xin cảm ơn thầy cô đã lắng nghe và mong nhận được câu hỏi, góp ý của hội đồng.

**Thời lượng:** 20 giây

---

## Bảng tóm tắt 19 slide

| STT | Tiêu đề                                     | Phần                    | Thời lượng | Mốc cộng dồn |
| --- | ------------------------------------------- | ----------------------- | ---------- | ------------ |
| 1   | Ventix: SaaS phân phối vé sự kiện           | 1. Vì sao chọn          | 30 s       | 0:30         |
| 2   | Bốn bên, bốn nỗi đau khi bán vé             | 1. Vì sao chọn          | 55 s       | 1:25         |
| 3   | Giải pháp: một nền tảng khép kín            | 1. Vì sao chọn          | 55 s       | 2:20         |
| 4   | Mục tiêu và ba đóng góp chính               | 1. Vì sao chọn          | 50 s       | 3:10         |
| 5   | Bốn vai trò, mười sáu ca sử dụng            | 2. Giải pháp            | 40 s       | 3:50         |
| 6   | Kiến trúc: mỗi nghiệp vụ một dịch vụ        | 2. Giải pháp            | 45 s       | 4:35         |
| 7   | Ban tổ chức: từ hồ sơ đến mở bán            | 2. Giải pháp            | 50 s       | 5:25         |
| 8   | Nhiều người truy cập: phễu nhiều lớp        | 2. Giải pháp (kỹ thuật) | 55 s       | 6:20         |
| 9   | Chống trùng ghế: Lua và unique index        | 2. Giải pháp (kỹ thuật) | 55 s       | 7:15         |
| 10  | Đơn hàng xuyên dịch vụ: Saga, Outbox, Inbox | 2. Giải pháp (kỹ thuật) | 60 s       | 8:15         |
| 11  | Vé QR động, soát cả khi mất mạng            | 2. Giải pháp            | 45 s       | 9:00         |
| 12  | Sàn bán lại: chính sách chống phe vé        | 2. Giải pháp            | 50 s       | 9:50         |
| 13  | Dòng tiền: thu hộ, ghi sổ, chi trả          | 2. Giải pháp            | 55 s       | 10:45        |
| 14  | Đối soát, hoàn tiền và tuân thủ             | 2. Giải pháp            | 50 s       | 11:35        |
| 15  | AI phục vụ người mua và vận hành            | 2. Giải pháp            | 40 s       | 12:15        |
| 16  | Kết quả: đủ màn hình cho bốn vai trò        | 3. Kết quả              | 45 s       | 13:00        |
| 17  | Kiểm chứng: nghiệp vụ, tiền, AI             | 3. Kết quả              | 45 s       | 13:45        |
| 18  | Đánh giá: đạt, hạn chế, hướng đi            | 3. Kết quả              | 50 s       | 14:35        |
| 19  | Em xin cảm ơn hội đồng                      | 3. Kết quả              | 20 s       | 14:55        |

Phần 1 dài 3 phút 10 giây, phần 2 dài 9 phút 5 giây, phần 3 dài 2 phút 40 giây.

- **Nếu bị nhắc giờ:** rút slide 5, 6 và 15 xuống 30 giây mỗi slide.
- **Nếu khoa bắt buộc đúng 18 slide:** gộp slide 5 vào slide 6, đặt Hình 2.2 và Hình 2.22 cạnh nhau. Script là bốn vai trò một câu, rồi đến kiến trúc.

---

## 10 câu hội đồng có thể hỏi (thiên về nghiệp vụ)

Câu hỏi kỹ thuật sâu (Outbox relay, RAG, TOTP offline) xem bản 40 và [30_NGAN_HANG_CAU_HOI.md](30_NGAN_HANG_CAU_HOI.md).

**Q1. Nền tảng kiếm tiền từ đâu? Tiền của khách nằm ở đâu trước khi tới ban tổ chức?**

- Nền tảng thu hộ qua một tài khoản merchant VNPay và ghi khoản "phải thu từ cổng". Khoản này chuyển thành tiền của sàn khi cổng quyết toán về.
- Doanh thu của nền tảng là phí: 5% doanh thu thuần với vé sơ cấp, 5% giá bán lại với vé bán lại **[NGOÀI BÁO CÁO: ADR-0022, ADR-0025]**. Báo cáo chỉ ghi "sau khi trừ phí nền tảng" (UC-13), không ghi tỷ lệ.
- Phí cổng do nền tảng chịu.

**Q2. Vì sao trần bán lại là 120%? Có căn cứ pháp lý không?**

- 120% là tham số chính sách của nền tảng, không phải con số trích từ luật. Mức này đủ để người bán bù chi phí, nhưng không còn lãi cho đầu cơ.
- Thiết kế có bảng `price_cap_rules` để cấu hình theo sự kiện (3.2.5); hiện mọi sự kiện dùng mặc định 120%.
- Báo cáo không trích văn bản nào cho phép hay cấm bán lại vé. Nền tảng chọn cách kiểm soát bằng trần giá, escrow và truy vết chuyển nhượng.

**Q3. Người bán lại nhận tiền khi nào? Người mua bị lừa thì sao?**

- Tiền nằm ở escrow cho tới khi người mua soát vé thành công, hoặc 24 giờ sau khi sự kiện kết thúc, tùy điều kiện nào đến trước. Khiếu nại đang mở sẽ chặn giải ngân (3.2.5).
- Vé bị đóng băng trước khi niêm yết và khóa cũ bị thu hồi khi chuyển chủ, nên người bán không thể bán một vé cho hai người.
- Ví dụ đã chạy thật: bán lại giá 330.000đ, trừ phí 5% là 16.500đ, người bán nhận 313.500đ sau khi quản trị viên duyệt và xác nhận chuyển khoản **[NGOÀI BÁO CÁO: e2e-roles A11]**.

**Q4. Khách trả tiền khi đơn đã hết hạn thì xử lý thế nào?**

- Không giao vé, vì ghế có thể đã bán cho người khác.
- Đơn chuyển REFUND_REQUIRED để hoàn tiền, rồi sang REFUNDED khi nhận RefundCompleted (3.2.2).
- Doanh thu không được ghi, vì doanh thu chỉ ghi khi đơn đã xác nhận.

**Q5. Ban tổ chức hủy sự kiện thì tiền xử lý ra sao? Nếu vé đã bán lại thì sao?**

- Hệ thống dừng mở bán, thu hồi tin bán lại và tạo đợt hoàn tiền theo lô cho mọi đơn đã thanh toán. Vé chuyển REFUNDED và không soát được (1.2.3).
- Escrow bán lại còn giữ được hoàn cho người mua lại **[NGOÀI BÁO CÁO: ADR-0024]**.
- _Nói thật nếu bị hỏi sâu:_ hoàn tiền lẻ đã chặn đơn có vé đã bán lại, còn hoàn theo lô chưa kiểm tra trường hợp escrow đã giải ngân trước khi hủy. Trường hợp này hiếm, vì giải ngân thường diễn ra sau khi soát vé hoặc sau sự kiện.

**Q6. Ban tổ chức nhận tiền khi nào? Đã chi rồi mà khán giả được hoàn thì sao?**

- Quy trình **[NGOÀI BÁO CÁO: ADR-0022; money-flow 5f, 5g]**:
  1. Ban tổ chức gửi yêu cầu quyết toán.
  2. Hệ thống tính doanh thu thuần, phí nền tảng và phần ban tổ chức được nhận.
  3. Quản trị viên duyệt, rồi xác nhận đã chuyển khoản kèm mã giao dịch.
- Không đủ tiền thực về tài khoản sàn thì không chi được.
- Hoàn tiền sau khi đã chi sẽ sinh công nợ (clawback) và trừ vào kỳ sau.
- Số tài khoản ngân hàng được mã hóa AES-256-GCM và chỉ hiện dạng đã che; xem số đầy đủ thì bị ghi nhật ký kiểm toán.

**Q7. Đối soát với VNPay thế nào? IPN không tới thì sao?**

- Tiến trình đối soát định kỳ hỏi lại cổng các giao dịch còn treo **[NGOÀI BÁO CÁO: ADR-0031]**:
  - cổng báo đã thu thì sửa qua đúng đường xử lý IPN;
  - lệch số tiền hoặc giao dịch bất thường thì không tự sửa, mà ghi thành chênh lệch chờ quản trị viên.
- Theo báo cáo, đơn không có IPN sẽ được tiến trình quét chuyển sang EXPIRED và nhả ghế (UC-08, A4).
- _Nói thật:_ đối soát đã kiểm bằng cổng giả lập; với VNPay sandbox thì chưa kiểm chứng, và tính năng mặc định tắt.

**Q8. Thuế và hóa đơn điện tử xử lý thế nào?**

- Đơn tách riêng tiền vé và tiền vật phẩm vì hai loại có thể khác thuế suất; báo cáo doanh thu cũng tách riêng (Bảng 1.3).
- VAT được tách ra từ giá đã gồm thuế. Thuế suất là tham số cấu hình, hiện để 10% làm giả định; thuế suất thật do kế toán quyết định **[NGOÀI BÁO CÁO: ADR-0012]**.
- Hóa đơn điện tử chưa kết nối nhà cung cấp (FR-FIN-005, 006 "Chưa"). Đây là hướng phát triển theo Nghị định 123/2020.

**Q9. Làm sao chống phe vé gom vé bằng nhiều tài khoản?**

- Có ba lớp:
  - phòng chờ: mỗi người một vị trí;
  - giới hạn số ghế giữ cùng lúc mỗi tài khoản;
  - sàn bán lại có trần 120%, khiến gom vé không còn lãi.
- _Thừa nhận_ (3.7.2): mới xác minh email bằng OTP, chưa có eKYC, nên giới hạn chỉ tính theo tài khoản.
- Nếu bị hỏi con số: code giới hạn 6 ghế đang giữ; báo cáo ghi 4, cần đính chính.

**Q10. Đã thử tải chưa? Có đạt 10.000 người đồng thời không?**

- _Nói thật:_ báo cáo không có số liệu thử tải, và mục tiêu 10.000 người với p95 < 300 ms (Bảng 2.3) **chưa được nghiệm thu**.
- Nhóm đã chạy một lượt trên máy local: 5.000 người ảo tranh 2.000 ghế, mỗi người gửi một yêu cầu giữ ghế **[NGOÀI BÁO CÁO: s1-baseline]**.
  - Kết quả: 597 lượt giữ thành công, 82 lượt bị từ chối vì ghế bận, 0 lỗi 5xx, và **không ghế nào bị giữ trùng**.
  - Lỗi kết nối lên tới 86%, p95 khoảng 3,3 giây. Nguyên nhân gốc chưa xác định; giả thuyết là giới hạn kết nối khi chạy tải và hệ thống trên cùng một máy.
  - Lượt nhỏ 100 người ảo có p95 230,86 ms.
- Kết luận: tính đúng đắn (không bán trùng) đã có bằng chứng; năng lực chịu tải cần đo lại trên môi trường tách máy.

---

## Việc cần bổ sung trước khi dựng slide

1. Logo Học viện, mẫu slide của khoa.
2. Ảnh màn hình tài chính của quản trị viên:
   - `/admin/payouts` hoặc `/admin/resale-payouts` (slide 16);
   - `/admin/reconciliation` hoặc `/admin/money-flow` (slide 14, 17).
3. Hình tự vẽ:
   - sơ đồ dòng tiền đơn 450.000đ (slide 13);
   - dải trạng thái đơn (slide 10).
4. Kiểm lại nhãn 6 lớp của Hình 1.2 trên bản in (slide 8).
5. Thống nhất trong nhóm có nói số liệu [NGOÀI BÁO CÁO] không. Nếu có, nên chuẩn bị một trang phụ lục in kèm (hoặc slide dự phòng) liệt kê ADR và báo cáo test làm nguồn.
