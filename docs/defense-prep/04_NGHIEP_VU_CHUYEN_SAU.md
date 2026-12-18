# 04 — Nghiệp vụ chuyên sâu

> **Cần biết trước:** [02 nhóm H](02_NEN_TANG_KIEN_THUC.md) (IPN, bút toán kép, VAT), [02 nhóm C](02_NEN_TANG_KIEN_THUC.md) (idempotency).
> Hội đồng thường hỏi nghiệp vụ trước rồi mới hỏi kỹ thuật. Nếu chỉ trả lời "Redis Lua" mà không nói được "vì sao giữ ghế 10 phút" thì sẽ bị đánh giá là chưa hiểu bài toán.

## 1. Bài toán trong một đoạn

Ventix là nền tảng SaaS B2B2C. Ban tổ chức (BTC) là tenant: tạo sự kiện, sơ đồ ghế, vật phẩm. Khán giả mua vé (chọn ghế hoặc vé GA), mua kèm vật phẩm trong cùng một đơn, và bán lại vé trên sàn chính thức có trần giá. Nhân viên soát vé quét QR động, kể cả khi mất mạng. Nền tảng thu hộ tiền qua VNPay, giữ phí 5%, rồi chi trả cho BTC và người bán lại.

Báo cáo nêu 5 vấn đề ở 1.1.2, tr. 3–4 (PDF 21–22): quá tải khi mở bán, vé sao chép, đầu cơ/chợ đen, dữ liệu rời rạc, soát vé phụ thuộc mạng.

## 2. Vòng đời một đơn hàng, theo góc nhìn nghiệp vụ

| Giai đoạn  | Người dùng thấy gì                        | Quy tắc                                                        | Con số trong code                                                                                                                                                                                                              |
| ---------- | ----------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Phòng chờ  | "Bạn đang ở vị trí 1.234"                 | Ai vào trước được phục vụ trước (FIFO theo số thứ tự tăng dần) | Mỗi giây cho vào `admit_rate` người. Tham số này do BTC đặt trong đợt bán của sự kiện (`services/booking/src/queue/sale-phase.ts:3-8`). Tối đa `ADMISSION_MAX_ACTIVE=1000` người đang hoạt động (`env.schema.ts:72`) (file 10) |
| Giữ ghế    | Ghế A-05, A-06 chuyển sang màu "đang giữ" | Giữ nguyên tử: giữ được cả hai ghế hoặc không ghế nào          | TTL `HOLD_TTL_SECONDS=600` (`services/booking/src/config/env.schema.ts:64`); tối đa `HOLD_MAX_SEATS=6` ghế cho mỗi user (`:65`)                                                                                                |
| Checkout   | Chuyển sang trang VNPay                   | Đơn PENDING, hạn thanh toán được đặt lại                       | `ORDER_PAYMENT_WINDOW_SECONDS=900` (`:30`); ghế được kéo dài tới hạn của đơn (`services/booking/src/checkout/checkout.service.ts:152-170`)                                                                                     |
| Thanh toán | Kết quả trên trang VNPay                  | IPN là nguồn sự thật, Return URL chỉ để hiển thị               | Ân hạn `ORDER_EXPIRY_GRACE_SECONDS=30` (`env.schema.ts:31`)                                                                                                                                                                    |
| Xác nhận   | Email + vé QR                             | Vé được phát khi nhận **OrderConfirmed**                       | `services/ticket/src/messaging/ticket.handler.ts:31-44`                                                                                                                                                                        |
| Hết hạn    | Đơn EXPIRED, ghế trống lại                | Sweeper dùng giờ của DB                                        | `services/booking/src/orders/order-saga.ts:122-126`                                                                                                                                                                            |

**Vì sao giữ ghế 10 phút mà thanh toán lại 15 phút?** Đây là hai giai đoạn khác nhau. 10 phút là thời gian để chọn ghế và điền thông tin. Khi bấm checkout, ghế được "đóng đinh" vào đơn và kéo dài tới hạn thanh toán (`checkout_hold.lua` dùng PEXPIREAT). Lý do: người dùng đang ở trang VNPay mà ghế lại hết hạn thì sẽ xảy ra trường hợp đã trả tiền nhưng không còn ghế.

## 3. Dòng tiền bán sơ cấp: ví dụ đơn 450.000đ

Giả định để minh họa: 2 vé A-05, A-06 giá 150.000đ/vé + 1 áo size M 150.000đ = **450.000đ** (giá đã gồm VAT, `PRICES_INCLUDE_VAT=true` trong `services/finance/.env.example:10`).

### 3.1. Tách VAT (`services/finance/src/modules/ledger/vat.ts:3-17`)

Công thức `net = round_half_up(gross × 10000 / (10000 + bps))`, `vat = gross − net`; thuế suất 10% (`VAT_RATE_TICKET`, `VAT_RATE_MERCH` trong `.env.example:7-8`, **giả định của nhóm**).

| Loại   | Gross   | Net     | VAT    |
| ------ | ------- | ------- | ------ |
| TICKET | 300.000 | 272.727 | 27.273 |
| MERCH  | 150.000 | 136.364 | 13.636 |
| Tổng   | 450.000 | 409.091 | 40.909 |

### 3.2. Các bút toán theo thời gian

```mermaid
flowchart LR
  A[OrderConfirmed<br/>finance.handler.ts:285-308] -->|Dr PROVIDER_RECEIVABLE 450.000<br/>Cr REVENUE_TICKET 272.727<br/>Cr VAT_PAYABLE_TICKET 27.273<br/>Cr REVENUE_MERCH 136.364<br/>Cr VAT_PAYABLE_MERCH 13.636| L[(Sổ cái)]
  B[Nhập settlement VNPay<br/>treasury.service.ts:638-641] -->|Dr PLATFORM_CASH<br/>Dr PAYMENT_GATEWAY_FEE_EXPENSE<br/>Cr PROVIDER_RECEIVABLE| L
  C[Admin duyệt payout<br/>payouts.service.ts:1002-1005] -->|Dr REVENUE_TICKET, REVENUE_MERCH 409.091<br/>Cr PLATFORM_FEE_REVENUE 20.455<br/>Cr ORGANIZER_PAYABLE 388.636| L
  D[Admin xác nhận đã chuyển khoản<br/>payouts.service.ts:1511-1513] -->|Dr ORGANIZER_PAYABLE<br/>Cr ORGANIZER_CLAWBACK nếu có<br/>Cr PLATFORM_CASH| L
```

- Phí nền tảng 5% (`PLATFORM_FEE_RATE`, `services/finance/src/config/env.schema.ts:36`) tính trên **net**, làm tròn half-up: (409.091 × 500 + 5.000) / 10.000 = 20.455 (`services/finance/src/modules/ledger/fee.ts:18-27`). Phí được phân bổ xuống từng dòng theo phương pháp phần dư lớn nhất (largest remainder) để tổng các dòng đúng bằng tổng phí (`fee.ts:46-100`).
- Doanh thu được ghi nhận lúc **OrderConfirmed**, không phải lúc PaymentSucceeded (`services/finance/src/messaging/finance.handler.ts:115-118`). Lý do: chỉ khi booking xác nhận thì đơn mới chắc chắn hợp lệ. Thanh toán đến muộn cho một đơn đã EXPIRED thì không phải doanh thu.
- VAT 40.909đ là nghĩa vụ nộp ngân sách, không thuộc BTC và cũng không thuộc nền tảng.

### 3.3. Hoàn tiền

- **Trước payout:** bút toán đảo. Dr REVENUE__, Dr VAT_PAYABLE__, Cr PROVIDER_RECEIVABLE (`finance.handler.ts:379-396`), sau đó đánh dấu `revenue_records.reversed_at`.
- **Sau payout** (BTC đã nhận tiền): sinh khoản **clawback**, tức BTC nợ lại nền tảng. Dr PLATFORM_FEE_REVENUE (hoàn phí), Dr ORGANIZER_CLAWBACK, Cr REVENUE_* (`finance.handler.ts:470-500`). Ở lần payout sau, khoản nợ được trừ dần theo thứ tự cũ trước (FIFO) (`payouts.service.ts:571-596`).

## 4. Dòng tiền bán lại

Ví dụ: vé A-06 giá gốc 150.000đ, người bán (U) niêm yết lại.

| Bước                   | Quy tắc                                                                                                           | Code                                                                                                                                           |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Niêm yết               | Giá ≤ giá gốc × max_percent / 100. Không có quy tắc riêng cho sự kiện thì mặc định **120%**, tức trần 180.000đ    | `services/resale/src/modules/listings/price-cap.ts:3-12`; mặc định 120 ở `listing-operation.repository.ts:231-237`                             |
| Khóa vé                | Resale gọi ticket `POST /v1/internal/tickets/:id/freeze` đồng bộ. Vé bị khóa thì không chuyển, không bán lại được | `ticket-freezes.ts:69`                                                                                                                         |
| Người mua trả 180.000đ | payment thu tiền với purpose=RESALE; escrow chuyển HELD                                                           | resale + payment                                                                                                                               |
| Chuyển quyền sở hữu    | ticket đổi chủ và tăng `secret_version`, nên QR cũ của người bán mất hiệu lực                                     | ticket (Sơn), xem file 20                                                                                                                      |
| Giải ngân escrow       | Khi người mua đã check-in, **hoặc** sau `end_at + 24 h` nếu sự kiện không bị hủy và không có khiếu nại            | `services/resale/src/modules/escrow/escrow.repository.ts:76-95`; `RESALE_ESCROW_RELEASE_DELAY_HOURS=24` (`resale/src/config/env.schema.ts:21`) |
| Ghi sổ                 | Dr PROVIDER_RECEIVABLE 180.000 / Cr SELLER_PAYABLE 171.000 / Cr PLATFORM_FEE_REVENUE 9.000                        | `services/finance/src/modules/resale-payouts/resale-payouts.service.ts:164-215`; `RESALE_PLATFORM_FEE_RATE=0.05` (`finance env.schema.ts:38`)  |
| Chi trả cho người bán  | payout PENDING_APPROVAL, admin duyệt thủ công                                                                     | `resale-payouts.controller.ts`                                                                                                                 |

**Vì sao cần escrow?** Nếu trả tiền ngay cho người bán, vé có thể là vé giả hoặc đã bị dùng, và người mua mất tiền. Giữ tiền tới khi người mua vào cổng thành công là bằng chứng mạnh nhất rằng vé hợp lệ.

**Vì sao trần 120%?** Trần đủ cao để người bán bù phí và chi phí đi lại, nhưng đủ thấp để phe vé không còn lãi. 120% là tham số của nhóm, **không phải con số trích từ luật Việt Nam**. Bảng `price_cap_rules` cho phép đặt riêng từng sự kiện nhưng hiện chưa có API nào ghi vào bảng này (xem 08).

**Sự kiện bị hủy khi vé đã được bán lại:** payment hoàn **toàn bộ** tiền của đơn gốc (vé + vật phẩm) cho mọi payment ORDER đã SUCCEEDED (`services/payment/src/modules/refunds/refund.handler.ts:46-60`). Resale hoàn tiền escrow còn HELD cho người mua lại (`services/resale/src/messaging/order.handler.ts:82-103`). Với các escrow còn HELD thì kết quả công bằng: người bán được hoàn giá gốc, người mua được hoàn giá đã trả. Rủi ro chỉ xuất hiện khi escrow **đã giải ngân** rồi sự kiện mới bị hủy. Khi đó người bán vừa nhận tiền bán lại vừa được hoàn giá gốc. Hoàn theo lô không kiểm tra `resale-guard`; chỉ hoàn tiền lẻ do admin thực hiện mới kiểm tra (`refund.service.ts:24`). Xem 08.

## 5. Chính sách mua vé

| Chính sách              | Báo cáo                                                                                         | Code                                                                                                                                                                                                    |
| ----------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Số ghế tối đa           | 4 ghế/người là mặc định (3.2.1); giới hạn theo tài khoản, chưa có eKYC (3.7.2, tr. 75 (PDF 93)) | `HOLD_MAX_SEATS=6`, tính trên số ghế **đang giữ** của userId (`hold_seats.lua`). Có lưu `per_user_limit` trong sale_window nhưng không nơi nào đọc. Vé GA không bị giới hạn ở tầng giữ chỗ              |
| eKYC                    | Chưa có                                                                                         | identity **có** module KYC bằng OTP và API nội bộ `GET /v1/internal/users/:id/kyc` ("for ticket-limit services") (`services/identity/src/modules/kyc/kyc.controller.ts:93-118`) nhưng booking không gọi |
| Hủy đơn phía người dùng | H3.1 có PENDING → CANCELLED "người dùng hủy"                                                    | ⚠️ KHÔNG TÌM THẤY endpoint hủy đơn trong booking                                                                                                                                                        |
| Voucher                 | FR-BOOK-007 ghi Có                                                                              | Có bảng `vouchers`, nhưng checkout trả 422 `VOUCHER_NOT_SUPPORTED` (`checkout.service.ts:53-54`)                                                                                                        |
| Combo vé + vật phẩm     | Bảng 1.1 ghi "Có (combo, bán kèm)"                                                              | Bán kèm thì có (cùng đơn). Combo bị CHECK `ck_order_items_type` loại bỏ                                                                                                                                 |
| Thanh toán đến muộn     | REFUND_REQUIRED → REFUNDED                                                                      | Có, được test (`services/booking/test/integration/order-saga.int-spec.ts:106`)                                                                                                                          |

## 6. Pháp lý

Báo cáo trích ở Bảng 1.3, tr. 9 (PDF 27):

| Văn bản (báo cáo trích)                  | Yêu cầu                       | Báo cáo nói đáp ứng bằng                                        | Code thực tế                                                                                                                                                                    |
| ---------------------------------------- | ----------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Nghị định 123/2020/NĐ-CP                 | Hóa đơn điện tử               | Tách tiền vé/vật phẩm; kết nối nhà cung cấp là hướng phát triển | Có `invoices`, `invoice_items`; chỉ có `MockAdapter` (`services/finance/src/modules/invoices/invoice-adapter.ts:12-17`). **Trung thực:** báo cáo ghi đúng là "hướng phát triển" |
| Nghị định 70/2025/NĐ-CP                  | Lưu trữ, tra cứu được         | Sổ cái + audit chuỗi băm chỉ ghi thêm                           | Trigger append-only + REVOKE + `GET /v1/admin/audit/verify` (file 15)                                                                                                           |
| Luật Thuế GTGT 48/2024/QH15              | Tách doanh thu theo thuế suất | Đơn lưu loại từng dòng                                          | Có tách TICKET/MERCH; **cả hai đều 10% theo cấu hình**                                                                                                                          |
| Luật An toàn thông tin mạng 86/2015/QH13 | Bảo vệ thông tin cá nhân      | Argon2id, AES-256-GCM, che PII trước khi gửi AI                 | Có (`services/ai/src/modules/guardrail/pii.ts`)                                                                                                                                 |
| PCI-DSS                                  | Không lưu dữ liệu thẻ         | Chuyển hướng sang cổng                                          | Đúng: chỉ lưu mã giao dịch                                                                                                                                                      |

**Câu hỏi có thể gặp: "Còn quy định bảo vệ dữ liệu cá nhân thì sao?"** Báo cáo không trích. Nên trả lời: nhóm áp dụng nguyên tắc tối thiểu hóa dữ liệu (không đưa PII lên chuỗi hay IPFS, che PII trước khi gửi LLM, lưu chat 30 ngày). Văn bản cần tuân thủ là Nghị định 13/2023/NĐ-CP về bảo vệ dữ liệu cá nhân. ⚠️ Trước khi nhắc tới luật mới hơn về dữ liệu cá nhân, hãy tự tra số hiệu và ngày hiệu lực. Tài liệu này không khẳng định thay.

**Bán lại vé có hợp pháp không?** Báo cáo không trích văn bản nào cấm hay cho phép. Câu trả lời an toàn: Ventix không khuyến khích đầu cơ; sàn có trần giá, escrow và lịch sử chuyển nhượng truy vết được. Đây là chính sách của nền tảng, không viện dẫn điều luật cụ thể.

## 7. So sánh với nền tảng khác

Báo cáo 1.1.3 (tr. 4–5, PDF 22–23) chỉ so sánh theo **nhóm** (trong nước / quốc tế), không nêu tên trong bảng. Phần dưới là kiến thức chung về ngành, dùng để trả lời miệng và **không trích từ báo cáo**. Nếu bị hỏi chi tiết về một nền tảng cụ thể, chỉ nói ở mức mô hình, không đưa số liệu.

| Khía cạnh                | Nền tảng trong nước (ví dụ TicketBox) | Ticketmaster                              | StubHub                               | Ventix                          |
| ------------------------ | ------------------------------------- | ----------------------------------------- | ------------------------------------- | ------------------------------- |
| Vai trò                  | Bán sơ cấp                            | Bán sơ cấp + sàn bán lại do mình vận hành | Sàn bán lại thuần                     | Bán sơ cấp + vật phẩm + bán lại |
| Chống quá tải            | Không phải lúc nào cũng có phòng chờ  | Có phòng chờ ảo                           | Ít cần (không mở bán đồng loạt)       | Phòng chờ + Lua + unique index  |
| Chống sao chép vé        | QR thường là tĩnh                     | Mã vạch xoay vòng trong app               | Phụ thuộc vé gốc                      | QR TOTP 30 s + `secret_version` |
| Bán lại                  | Hạn chế hoặc qua hỗ trợ               | Có, trần giá tùy thị trường               | Giá thả nổi, có bảo đảm cho người mua | Trần 120%, escrow               |
| Thanh toán cho người bán | —                                     | Sau khi chuyển vé                         | Thường sau sự kiện                    | Sau check-in hoặc end + 24 h    |

**Điểm Ventix khác biệt, nói được khi bảo vệ:** vé và vật phẩm trong **cùng một đơn, cùng một Saga**; soát vé offline; sàn bán lại có escrow gắn với dữ liệu check-in thật.

## 8. Ngân hàng câu hỏi nghiệp vụ (≥ 25)

⭐ là câu khả năng cao bị hỏi.

1. ⭐ **Hai người cùng bấm ghế A-06 thì sao?** Lua kiểm tra và đặt ghế trong một bước nguyên tử. Người đến sau nhận 409 kèm danh sách ghế bị trùng. Tầng cuối là partial unique index `uq_seat_active` ở DB (file 10, 11).
2. ⭐ **Giữ ghế rồi bỏ đi thì sao?** Sau 600 s key hết hạn, sweeper gửi thông báo ghế trống lại qua SSE.
3. ⭐ **Đã thanh toán nhưng đơn đã hết hạn thì sao?** Đơn chuyển REFUND_REQUIRED, phát OrderCancelled với lý do LATE_PAYMENT, payment tạo refund (`order-saga.ts:32-63`, `refund.handler.ts:101-112`). Ghế **không** được trả lại cho người trả muộn, vì có thể đã bán cho người khác.
4. ⭐ **VNPay gửi IPN hai lần thì sao?** Lần thứ hai: payment đã không còn PENDING nên trả `02` (đã xác nhận). Không có sự kiện mới. Nếu có trùng thì Inbox ở booking chặn tiếp (file 14).
5. **Vì sao không giữ ghế ngay trong DB?** 10.000 người cùng UPDATE một bảng sẽ gây tranh chấp khóa. Redis xử lý đơn luồng trong RAM. DB chỉ được ghi khi checkout (H2.14 có ghi chú này).
6. ⭐ **Phí nền tảng tính thế nào?** 5% trên doanh thu thuần sau VAT, tính lúc lập payout (mục 3).
7. **Vì sao ghi doanh thu lúc OrderConfirmed mà không phải lúc tiền về?** Mục 3.2. Đây là ghi nhận dồn tích (accrual); tiền thật về khi đối soát settlement.
8. **BTC nhận tiền khi nào?** Khi admin lập payout, duyệt rồi xác nhận đã chuyển khoản (`bank_reference`). Chưa có lịch tự động.
9. **BTC đã nhận tiền rồi mà khán giả được hoàn thì sao?** Clawback, trừ vào lần payout sau.
10. ⭐ **Vì sao cần sàn bán lại chính thức?** Để dẹp chợ đen. Có trần giá, escrow, và QR cũ bị vô hiệu sau khi đổi chủ.
11. **Người bán đăng bán rồi vẫn mang vé đi vào cổng được không?** Không. Vé bị freeze lúc niêm yết.
12. **Người mua lại có bị lừa không?** Escrow chỉ giải ngân khi người mua check-in hoặc hết hạn +24 h mà không có khiếu nại.
13. **Sự kiện bị hủy thì sao?** event phát EventCancelled. payment tạo lô hoàn tiền cho mọi payment ORDER đã SUCCEEDED. booking hủy các đơn đang mở (lý do EVENT_CANCELLED). resale hoàn tiền các escrow còn HELD.
14. **Giới hạn mỗi người mấy vé?** Code: tối đa 6 ghế đang giữ trên mỗi tài khoản. Báo cáo ghi 4. Phải nói rõ và thừa nhận chưa có giới hạn tổng theo người hay theo KYC (08).
15. ⭐ **Một người tạo 10 tài khoản thì sao?** Thừa nhận hạn chế (3.7.2): chỉ xác minh email bằng OTP. Hướng phát triển: identity đã có KYC hash, nối vào booking bằng key `limit:{evt}:<kycHash>`.
16. **Vì sao gộp vé và vật phẩm vào một đơn?** Một lần thanh toán, một hóa đơn. Nếu kho vật phẩm thiếu thì cả đơn bị hủy (StockRejected → CANCELLED), không có chuyện trả tiền vé mà thiếu áo.
17. **Áo hết hàng giữa chừng thì sao?** merch phát StockRejected. booking chuyển đơn sang CANCELLED và phát OrderCancelled với lý do STOCK_REJECTED (`services/booking/src/messaging/stock.handler.ts:58-64`).
18. **Có voucher không?** Có bảng và có trong thiết kế, nhưng checkout đang chặn (422). Phải nói thẳng.
19. **VAT vé và vật phẩm có khác nhau không?** Code cho phép cấu hình riêng hai thuế suất; giá trị hiện tại đều là 10% (giả định). Thuế suất thật thì kế toán quyết định.
20. **Hóa đơn điện tử?** Đã có cấu trúc dữ liệu và adapter giả; kết nối nhà cung cấp thật là hướng phát triển.
21. **Phí cổng VNPay ai chịu?** Nền tảng. Ghi vào PAYMENT_GATEWAY_FEE_EXPENSE lúc nhập settlement (`treasury.service.ts:638-641`).
22. **Vì sao thanh toán 15 phút?** Đủ để chuyển sang app ngân hàng và xác thực OTP. Cộng thêm 30 s ân hạn để IPN đến sát giờ không bị xử lý như thanh toán muộn.
23. **Đối soát với VNPay thế nào?** Có job querydr nhưng mặc định tắt. Đối soát tiền về là nhập settlement thủ công (08).
24. **Người dùng bấm "Thanh toán" hai lần thì sao?** `Idempotency-Key`: cùng key và cùng nội dung thì trả lại kết quả cũ; cùng key mà khác nội dung thì 422 (`checkout.service.ts:47-81`).
25. **Nhân viên soát vé mất mạng?** Tải trước gói offline (mã hóa, hiệu lực 4 giờ), quét cục bộ, đồng bộ sau. Trùng thì lô nào tới trước thắng (file 20).
26. **Dashboard BTC xem được gì?** Thống kê, doanh thu theo ngày, đơn của sự kiện (`finance.controller.ts:49-70`). Chỉ xem được sự kiện của tenant mình (`assertSameOrganizer`).
27. **Tranh chấp bán lại?** Escrow có cờ `disputed` để chặn giải ngân (`escrow.repository.ts:76-95`). Quy trình xử lý khiếu nại do admin thực hiện thủ công.
28. **Tiền hoàn cho người mua đi đâu?** Về đúng cổng đã thu (`finance.handler.ts:383-384`, theo `providerOfPayment`).
