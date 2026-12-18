# 14 — payment-service và VNPay

## Cần biết trước

- [02 nhóm H](02_NEN_TANG_KIEN_THUC.md): cổng thanh toán, Return URL và IPN, HMAC, timing attack, đối soát.
- [02 nhóm C](02_NEN_TANG_KIEN_THUC.md): idempotency.
- File [05](05_TRACE_MOT_DON_HANG.md) mục 5–6 và các biến thể A, C.

**Ba câu tự kiểm:**

1. Vì sao không được tin Return URL để xác nhận thanh toán?
2. HMAC khác hàm băm SHA-512 thường ở điểm nào?
3. Vì sao so sánh chữ ký phải dùng `timingSafeEqual` thay vì `===`?

## Tóm tắt 30 giây

payment-service nhận `OrderAwaitingPayment` và tạo **payable**, tức "khoản phải thu" của đơn. Khi người dùng bấm Thanh toán (`POST /v1/payments` + Idempotency-Key), service kiểm tra payable, tạo payment PENDING và trả về URL VNPay đã ký **HMAC-SHA512**. VNPay gọi **IPN** (GET, server tới server). payment verify chữ ký bằng `timingSafeEqual`, rồi trong một transaction: khóa theo sự kiện, kiểm tra tồn tại / số tiền / trạng thái, ghi `payment_transactions` (unique `provider_txn_id`), chuyển trạng thái, ghi outbox `PaymentSucceeded`/`PaymentFailed`, và trả một trong 6 mã 00/01/02/04/97/99. Hoàn tiền (lẻ, theo lô khi hủy sự kiện, thanh toán muộn) chạy qua worker có lease và backoff. Ở môi trường dev, một **cổng giả** mô phỏng đầy đủ giao thức VNPay (cùng ký HMAC) để demo không cần internet.

## Bản chất

**Vì sao cần IPN?** Người dùng có thể đóng trình duyệt ngay sau khi trả tiền, nên Return URL không bao giờ được gọi. Kẻ xấu cũng có thể tự gõ URL return `?vnp_ResponseCode=00`. IPN là lời gọi trực tiếp từ server VNPay, kèm chữ ký mà chỉ người giữ `vnp_HashSecret` mới tạo được.

**Vì sao HMAC mà không SHA-512 thường?** `SHA512(dữ liệu)` thì ai cũng tính được, nên kẻ tấn công sửa `vnp_Amount` rồi tính lại hash là xong. `HMAC-SHA512(secret, dữ liệu)` cần khóa bí mật.

| Phương án xác nhận                     | Ưu                                                      | Nhược                                          | Ventix                                                                                                             |
| -------------------------------------- | ------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Chỉ Return URL                         | Đơn giản                                                | Mất khi đóng tab; dễ giả nếu không kiểm chữ ký | Không                                                                                                              |
| **IPN là căn cứ chính**                | Tin cậy, có chữ ký, VNPay gửi lại khi chưa nhận được 00 | Cần URL công khai (tunnel khi demo)            | **Có**                                                                                                             |
| Return URL có kiểm chữ ký làm dự phòng | Xác nhận nhanh khi IPN chưa tới                         | Thêm một đường ghi                             | Có, qua cờ `VNPAY_CONFIRM_ON_RETURN` (mặc định false trong `.env.example` của payment, nhưng compose đặt **true**) |
| Polling querydr                        | Bắt được IPN bị mất                                     | Tốn request; cần API merchant                  | Có (job đối soát), bật/tắt bằng cờ                                                                                 |

## Vận dụng trong Ventix

| Khái niệm                | Vị trí code (`services/payment/src/`)                                     | Vai trò                                                                                                              |
| ------------------------ | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Payable                  | `messaging/payable.handler.ts:5-19`                                       | Tạo từ OrderAwaitingPayment / ResaleOrderAwaitingPayment; chỉ tạo payment khi payable READY và còn hạn               |
| Tạo payment              | `modules/payments/payment.service.ts:137-222`                             | Idempotency-Key (SHA-256 của user + order + provider), kiểm chủ sở hữu, không cho hai payment đang hoạt động         |
| Chuỗi chuẩn hóa          | `modules/payments/vnpay-adapter.ts:15-21`                                 | Sắp key theo thứ tự, `encodeURIComponent`, đổi `%20` thành `+` (theo demo Node của VNPay 2.1.0)                      |
| Ký                       | `vnpay-adapter.ts:72-76`                                                  | `HMAC-SHA512(secret, canonicalQuery)` dạng hex                                                                       |
| Tham số gửi đi           | `vnpay-adapter.ts:84-98`                                                  | `vnp_Amount = VND × 100`; `vnp_TxnRef` = paymentId bỏ dấu `-`; Create/ExpireDate theo GMT+7 (`:22-24`)               |
| Verify                   | `vnpay-adapter.ts:104-114`                                                | Chỉ lấy tham số `vnp_*`, bỏ `vnp_SecureHash(Type)`, kiểm tra định dạng 128 hex, `timingSafeEqual`                    |
| Kiểm định dạng IPN       | `vnpay-adapter.ts:115-134`                                                | TmnCode khớp, TxnRef 32 hex, Amount chia hết cho 100, thành công khi ResponseCode = 00 **và** TransactionStatus = 00 |
| Endpoint IPN             | `modules/payments/payment.controller.ts:153-160`                          | `@Public()` (VNPay không có JWT)                                                                                     |
| handleIpn                | `payment.service.ts:108-120`                                              | Mặc định `97`; lỗi bất ngờ → `99`                                                                                    |
| receive                  | `payment.service.ts:224-268`                                              | Xem bảng mã bên dưới                                                                                                 |
| Unique giao dịch         | `payment_transactions.provider_txn_id`                                    | Hai IPN trùng chỉ ghi được một                                                                                       |
| Payment muộn             | `payment.service.ts:234-235`; `payment.repository.ts:168-190`             | `lateSuccess`: payment EXPIRED mà tiền vẫn về thì vẫn ghi nhận (ADR-0036)                                            |
| Hoàn tiền khi đơn đã hủy | `payment.service.ts:265-266`; `modules/refunds/refund.handler.ts:101-112` | Tiền về cho đơn của sự kiện đã hủy hoặc đơn LATE_PAYMENT → tạo refund                                                |
| Hoàn theo lô             | `refund.handler.ts:114-150`                                               | EventCancelled v2 → `refund_batches` + `refunds` (unique theo payment_id)                                            |
| Worker hoàn tiền         | `modules/refunds/refund.repository.ts:64, 106-112`                        | Lease, tối đa 5 lần (`REFUND_MAX_ATTEMPTS`), backoff mũ, hết lượt → NEEDS_MANUAL                                     |
| Chống SSRF               | `vnpay-adapter.ts:40-43, 159-165`                                         | API refund/querydr chỉ gọi tới 2 URL cố định của VNPay                                                               |
| Cổng giả                 | `modules/mock-gateway/*`                                                  | Cùng giao thức, cùng đường IPN, phân biệt bằng `vnp_TmnCode` (`payment.service.ts:94-106`)                           |

### Bảng mã IPN: báo cáo và code

| Mã  | Báo cáo (Bảng 3.1, tr. 58 (PDF 76)) | Code `IPN_CODES` (`payment.service.ts:18-25`) | Khi nào trả                                                                    |
| --- | ----------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------ |
| 00  | Xử lý thành công                    | Confirm Success                               | Ghi nhận xong (thành công hoặc thất bại)                                       |
| 01  | Không tìm thấy giao dịch            | Order not found                               | Không có payment hoặc sai provider (`:233`)                                    |
| 02  | Đã xử lý trước đó                   | Order already confirmed                       | Payment không còn PENDING (`:241`)                                             |
| 04  | Số tiền không khớp                  | Invalid amount                                | `:236-240`                                                                     |
| 97  | Chữ ký không hợp lệ                 | Invalid signature                             | **Mọi** lỗi kiểm tra trong `verifyIpn`: sai chữ ký, sai TmnCode, sai định dạng |
| 99  | Lỗi khác, VNPay gửi lại             | Unknown error                                 | Ngoại lệ, hoặc không ghi được transaction (`:244`)                             |

**Thứ tự kiểm tra:** báo cáo ghi (1) chữ ký → (2) tồn tại + số tiền → (3) đã xử lý → (4) ghi. Code làm đúng thứ tự này: số tiền ở dòng 236 được kiểm **trước** trạng thái ở dòng 241. Hệ quả: IPN trùng nhưng sai số tiền sẽ nhận `04` chứ không phải `02`.

```mermaid
sequenceDiagram
  participant V as VNPay
  participant C as PaymentController (@Public)
  participant S as PaymentService
  participant DB as payment_db
  V->>C: GET /v1/payments/vnpay/ipn?vnp_*&vnp_SecureHash
  C->>S: handleIpn(query)
  S->>S: verifyIpn: lọc vnp_*, HMAC-SHA512, timingSafeEqual, kiểm định dạng
  alt chữ ký/định dạng sai
    S-->>V: {RspCode:"97"}
  else hợp lệ
    S->>DB: BEGIN; advisory lock(event_id); SELECT payment FOR UPDATE
    alt không có payment
      S-->>V: 01
    else số tiền lệch
      S-->>V: 04
    else không còn PENDING
      S-->>V: 02
    else
      S->>DB: INSERT payment_transactions (unique provider_txn_id)
      S->>DB: UPDATE payments … WHERE status=$5 AND version=$4
      S->>DB: INSERT outbox_events(PaymentSucceeded|PaymentFailed, key=order_id)
      S->>DB: COMMIT
      S-->>V: {RspCode:"00"}
    end
  end
```

## Liên hệ báo cáo

| Báo cáo                                                         | Vị trí                 | Code                                                                                                                                                                                                                                                                       | Khớp?                     |
| --------------------------------------------------------------- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| Dữ liệu gửi VNPay được ký                                       | 3.2.3, tr. 57 (PDF 75) | HMAC-SHA512                                                                                                                                                                                                                                                                | ✅                        |
| Return URL "chỉ dùng để hiển thị"; IPN là "căn cứ **duy nhất**" | 3.2.3                  | Return URL **cũng ghi nhận** khi `VNPAY_CONFIRM_ON_RETURN=true`, và cả hai compose đều đặt true (`infra/compose/docker-compose.dev-apps.yml:164`, `docker-compose.apps.yml:144`). Có kiểm chữ ký và idempotent nên an toàn, nhưng khác câu chữ                             | ❌ ghi 08                 |
| "Mỗi IPN nhận được đều được lưu lại để phục vụ đối soát"        | 3.2.3                  | Chỉ IPN hợp lệ, đúng payment, đúng tiền, còn PENDING mới được lưu vào `payment_transactions`. `raw_payload` chỉ là `{response, succeeded, provider_txn_id}` và `signature_valid` luôn true (`payment.repository.ts:131-149`). IPN sai chữ ký hoặc trùng **không** được lưu | ❌ ghi 08                 |
| Unique trên mã giao dịch                                        | 3.2.3                  | `provider_txn_id` unique                                                                                                                                                                                                                                                   | ✅                        |
| Bảng 3.1 sáu mã                                                 | tr. 58                 | Khớp                                                                                                                                                                                                                                                                       | ✅                        |
| Bảng 2.15 payment_transactions                                  | tr. 47                 | Có `raw_payload jsonb`, `signature_valid`                                                                                                                                                                                                                                  | ✅ cấu trúc / ⚠️ nội dung |
| "Xử lý IPN: X VNPay" (thừa chữ X)                               | tr. 58                 | —                                                                                                                                                                                                                                                                          | Lỗi trình bày             |

## Kịch bản lỗi

| #   | Tình huống                                                 | Kết quả                                                                                                                                                                                     |
| --- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Kẻ xấu gọi IPN giả `vnp_ResponseCode=00`                   | Sai HMAC → 97; không ghi gì                                                                                                                                                                 |
| 2   | Sửa `vnp_Amount` trong URL thanh toán trước khi sang VNPay | VNPay kiểm chữ ký của URL và từ chối. Nếu VNPay vẫn thu số tiền khác thì IPN bị `04`                                                                                                        |
| 3   | IPN gửi 2 lần                                              | 02 (file 05, biến thể C)                                                                                                                                                                    |
| 4   | IPN đến khi DB lỗi                                         | 99 → VNPay gửi lại theo lịch của họ                                                                                                                                                         |
| 5   | Không nhận được IPN (mạng, tunnel tắt)                     | Nếu bật đối soát: querydr mỗi 300 s cho payment PENDING quá 300 s. Nếu `VNPAY_CONFIRM_ON_RETURN`: Return URL xác nhận. Nếu không: đơn hết hạn và tiền "treo" cho tới khi admin đối soát tay |
| 6   | Tiền về sau khi đơn hết hạn                                | payment vẫn ghi SUCCEEDED, booking chuyển REFUND_REQUIRED, payment tạo refund                                                                                                               |
| 7   | Hoàn tiền VNPay khi `VNPAY_REFUND_ENABLED=false`           | `post` trả null → UNKNOWN → thử lại 5 lần → **NEEDS_MANUAL** (admin xử lý tay, `POST /v1/admin/refunds/:id/retry`)                                                                          |
| 8   | Hai IPN của **hai đơn khác nhau** cùng một sự kiện         | Advisory lock theo `event_id` xếp chúng thành **tuần tự**. Lúc flash sale mọi IPN cùng sự kiện xếp hàng qua một khóa: nút cổ chai tiềm ẩn (ghi 08)                                          |

## Cấu hình và con số

| Tham số                                  | Mặc định (schema)  | `make up` (dev-apps)  | Nguồn                                                        |
| ---------------------------------------- | ------------------ | --------------------- | ------------------------------------------------------------ |
| VNPAY_ENABLED                            | false              | false (dùng cổng giả) | `config/env.schema.ts:42`; `docker-compose.dev-apps.yml:158` |
| MOCK_PAYMENT_ENABLED                     | false              | true                  | `:47`; `dev-apps.yml:157`                                    |
| VNPAY_CONFIRM_ON_RETURN                  | false              | true                  | `:57`; `dev-apps.yml:164`                                    |
| VNPAY_REFUND_ENABLED                     | false              | false                 | `:61-63`; `dev-apps.yml:165`                                 |
| PAYMENT_RECONCILIATION_ENABLED           | false              | **true**              | `:77-79`; `dev-apps.yml:151`                                 |
| Chu kỳ đối soát                          | 300 s              |                       | `:81`                                                        |
| PENDING quá bao lâu thì truy vấn         | 300 s              |                       | `:83-88`                                                     |
| Ân hạn trước khi đánh EXPIRED            | 1.800 s            |                       | `:99-104`                                                    |
| REFUND_MAX_ATTEMPTS / CONCURRENCY / RATE | 5 / 5 / 5 mỗi giây |                       | `:70-72`                                                     |
| Giới hạn số tiền VNPay                   | ≤ 9.999.999.999đ   |                       | `vnpay-adapter.ts:78-83`                                     |

Ở stack demo `docker-compose.apps.yml` (dùng tunnel, VNPay thật): `VNPAY_ENABLED: "true"`, refund false, đối soát không đặt nên theo mặc định là **tắt**.

## Giới hạn

1. **Payment chỉ chuyển sang EXPIRED bên trong job đối soát** (`payment.repository.ts:168-182` được gọi từ `reconciliation.service.ts:256, 331`). Tắt đối soát thì payment quá hạn nằm PENDING mãi. Hậu quả nhỏ vì payable đã hết hạn, link VNPay cũng hết hạn, và thanh toán muộn vẫn được hoàn qua booking.
2. querydr **chưa kiểm chứng với sandbox** (comment ở `vnpay-adapter.ts:248-252`).
3. Refund VNPay thật mặc định tắt, nên hoàn tiền trên VNPay thật phải xử lý tay.
4. `raw_payload` không phải bản gốc; IPN không hợp lệ không được lưu, nên không có bằng chứng khi tranh chấp.
5. Mọi lỗi kiểm tra đều trả 97, kể cả sai TmnCode hay sai định dạng.
6. `vnp_IpAddr` lấy từ socket nên sau Kong thực chất là IP của Kong (khảo sát Giai đoạn 0).
7. Payment FAILED không bao giờ được đối soát lại (theo khảo sát Giai đoạn 0).
8. Advisory lock theo event tuần tự hóa IPN.

## Câu hỏi

**Cơ bản**

1. ⭐ Luồng thanh toán VNPay? → Sơ đồ + file 05.
2. ⭐ Return URL khác IPN thế nào? → Bản chất.
3. ⭐ Chống giả mạo IPN? → HMAC-SHA512 + timingSafeEqual + kiểm TmnCode + kiểm số tiền với DB.
4. Vì sao nhân 100? → Theo tài liệu VNPay, `vnp_Amount` là số tiền × 100 (bỏ phần thập phân).

**Đào sâu** 5. ⭐ IPN đến hai lần đồng thời? → Advisory lock + `FOR UPDATE` + unique `provider_txn_id` + Inbox phía booking. 6. ⭐ Thanh toán thành công nhưng đơn đã hết hạn? → lateSuccess / REFUND_REQUIRED / refund. 7. Vì sao `timingSafeEqual`? → `===` dừng ở byte sai đầu tiên. Kẻ tấn công đo thời gian phản hồi để dò dần từng byte của chữ ký. 8. Đối soát làm gì? → querydr cho payment PENDING lâu; đánh dấu khác biệt (`payment_reconciliation_discrepancies`); EXPIRED sau thời gian ân hạn. 9. Hoàn tiền có idempotent không? → `refunds.payment_id` unique; worker có lease; mock lưu `mock_refund_receipts`. 10. Lỡ lộ `vnp_HashSecret`? → Kẻ xấu tạo được IPN hợp lệ. Cần đổi secret ngay trên cổng merchant và đối soát lại. Secret chỉ nằm trong env, không được commit.

**Bẫy** 11. ⭐ "Báo cáo nói IPN là căn cứ duy nhất, sao demo trả tiền xong thấy xác nhận ngay qua Return?" → Có cờ dự phòng `VNPAY_CONFIRM_ON_RETURN`, đường Return vẫn kiểm chữ ký và gọi cùng hàm `receive` idempotent. Thừa nhận câu chữ trong báo cáo chưa chính xác. 12. "Mỗi IPN đều được lưu, cho xem IPN sai chữ ký?" → Không có. Thừa nhận (08). 13. "Demo dùng cổng giả, vậy có tích hợp VNPay thật không?" → Có adapter thật, test vector giao thức (`vnpay-protocol-vectors.spec.ts`), và stack tunnel với VNPay sandbox. Cổng giả dùng cùng giao thức ký để demo ổn định khi không có mạng. 14. "Lưu số thẻ không?" → Không. Người dùng nhập thẻ trên trang của VNPay (PCI-DSS, Bảng 1.3).

## Tự kiểm tra

- [ ] Liệt kê 13 tham số trong URL thanh toán và cách tính `vnp_SecureHash`.
- [ ] Đọc thuộc 6 mã IPN và dòng code trả từng mã.
- [ ] Giải thích 4 lớp chống IPN trùng.
- [ ] Nói được 3 cờ cấu hình ảnh hưởng tới demo (mock, confirm-on-return, reconciliation).
