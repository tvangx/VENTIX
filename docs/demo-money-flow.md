# Demo luồng tiền (cổng thanh toán giả) và chuyển sang VNPay thật

Tài liệu cho người trình bày và người deploy. Thiết kế: [ADR-0035](adr/0035-payment-gateway-mode-mock-vnpay.md). Số liệu trong bảng kết quả là số **đã chạy thật** trên stack local ngày 2026-12-11 (xem [run report](agent/runs/payment-gateway-mode-mock-vnpay.md)); các điểm chưa kiểm chứng ghi ở mục 7.

## 1. Bật chế độ demo (local)

Mặc định `.env.example` (qua `make env`) bật `PAYMENT_GATEWAY_MODE=mock` và `DEMO_TOOLS_ENABLED=true`; `MOCK_GATEWAY_FLOW` để trống để tự chọn `interactive` khi `mode=mock` và `auto` khi `mode=vnpay`. Compose dev đặt đối soát chạy mỗi 60 giây (`PENDING_AFTER=20s`, `RECHECK=20s`, cooldown thủ công 3s) để demo không phải chờ 5 phút. Khi chuyển sang VNPay Sandbox ở local, đặt `PAYMENT_GATEWAY_MODE=vnpay`, `DEMO_TOOLS_ENABLED=false`, `VITE_PAYMENT_PROVIDER=VNPAY` cùng khóa VNPay trong `.env`.

```powershell
docker compose -p ticketing -f infra/compose/docker-compose.yml -f infra/compose/docker-compose.dev-apps.yml up -d payment finance web
curl http://localhost:8000/api/payment/v1/gateway-info
```

Kết quả mong đợi: `{"mode":"mock","mock_flow":"interactive","demo_tools":true}`. Nếu `demo_tools:false` thì mục **Luồng tiền (demo)** không xuất hiện ở menu Quản trị và trang `/admin/money-flow` chỉ báo "Công cụ demo đang tắt".

Cần: migration payment `20261211120000_mock_gateway` (service `dev-migrate` tự chạy), một tài khoản **ADMIN toàn nền tảng** (không gắn ban tổ chức), một sự kiện đã mở bán, hai tài khoản người dùng (người mua, người mua khác cho resale). Với `payout` ban tổ chức cần finance có `FINANCE_BANK_ENCRYPTION_KEYS` + `FINANCE_BANK_ACTIVE_KEY_ID` (thiếu thì tạo payout trả `503 BANK_ENCRYPTION_UNAVAILABLE`) và ban tổ chức đã có tài khoản ngân hàng.

> Dev-compose bake code vào image `ticketing-dev/workspace:local`. Đổi code thì phải build lại image rồi `up -d --force-recreate` các service liên quan; **không** `down -v`.

## 2. Bản đồ luồng tiền

```
Khách ──(1) chọn vé──▶ booking ──OrderCreated──▶ payment ──(2) redirect_url──▶ Cổng (giả/VNPay)
  ▲                                                                              │ (3) khách chọn kết quả
  │ (6) return URL (chỉ hiển thị)                                                 ▼
  └──────────── web ◀──────────────────────── (4) IPN có chữ ký ──────────── payment
                                                  │ PaymentSucceeded (Outbox)
                                                  ▼
 finance: Nợ PROVIDER_RECEIVABLE / Có REVENUE + VAT ──▶ (7) hoàn tiền: refund worker ──▶ cổng (querydr/refund)
   │                                                     (8) đối soát: job hỏi querydr các payment PENDING quá lâu
   ├─(9) cổng chuyển tiền về ngân hàng: settlement (tiền về + phí MDR) giảm PROVIDER_RECEIVABLE
   ├─(10) hết hạn giữ tiền: payout ban tổ chức (phí sàn 5%) · clawback nếu hoàn tiền sau payout
   └─(11) resale: tiền vào escrow → buyer check-in → payout người bán (phí 5%)
```

Chỉ IPN (và đối soát qua đường IPN) đổi trạng thái payment. Trang return **không** đổi trạng thái (theo tài liệu VNPay).

## 3. Màn "Luồng tiền" (`/admin/money-flow`)

Các khối: kịch bản có tên · thanh toán gần đây (trạng thái hai phía: sàn / cổng, nhật ký IPN, hoàn tiền, chênh lệch) · chạy đối soát · cài đặt cổng giả (kết cục hoàn tiền, độ trễ IPN) · bảng cân đối thử của sổ cái (nhãn **Sổ cái cân** / **SỔ CÁI LỆCH**) · báo cáo đối soát của cổng + ghi nhận tiền về · tra bút toán theo mã đơn/payout/hoàn tiền. Mọi nút đi qua đường nghiệp vụ thật; không có đường ghi thẳng vào `payments` hay sổ cái.

Chọn kết quả thanh toán có hai cách: (a) người mua bấm nút trên **trang thanh toán giả** (đúng như trang VNPay thật) hoặc (b) Admin bấm **Áp dụng kết quả** ở bảng thanh toán (tiện khi demo một mình). Kịch bản `SUCCESS_IPN_LOST`, `SUCCESS_IPN_DELAYED`, `REVERSAL` không đưa trình duyệt về cửa hàng — đúng như khách đóng tab giữa chừng.

## 4. Các kịch bản và kết quả mong đợi

Giá vé ví dụ 300.000đ (đã gồm VAT 10%: doanh thu 272.727đ + VAT 27.273đ), phí sàn 5%, phí cổng giả 1,10%.

| #   | Kịch bản (tên)                                    | Thao tác                                                                                             | Kết quả mong đợi                                                                                                                                                                                                                                                                                                                 | Đã kiểm                                                                                                                                       |
| --- | ------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| A   | `SUCCESS`                                         | Mua vé → trang thanh toán giả → "Thanh toán thành công"                                              | Trang kết quả hiện `00/00`, IPN `RspCode 00`; đơn `CONFIRMED`; sổ cái theo đơn: Nợ `PROVIDER_RECEIVABLE(MOCK)` 300.000 · Có `REVENUE_TICKET` 272.727 · Có `VAT_PAYABLE_TICKET` 27.273                                                                                                                                            | Có (trình duyệt + API)                                                                                                                        |
| B   | `INSUFFICIENT_FUNDS` (51) / `USER_CANCELLED` (24) | Chọn kết quả thất bại                                                                                | Payment `FAILED`, đơn vẫn `AWAITING_PAYMENT` (thanh toán lại được nếu chưa hết hạn), **không** có bút toán                                                                                                                                                                                                                       | 51: có · 24: chỉ unit/int                                                                                                                     |
| C   | `SUCCESS_DUPLICATE_IPN`                           | Chọn kịch bản                                                                                        | Nhật ký IPN: `00` rồi `02`; chỉ **một** bộ bút toán, không phát event thứ hai                                                                                                                                                                                                                                                    | Có                                                                                                                                            |
| D   | `SUCCESS_IPN_DELAYED`                             | Chọn kịch bản                                                                                        | Đơn `PENDING` tới khi IPN tới sau `MOCK_GATEWAY_IPN_DELAY_SEC` (45s) hoặc đối soát chạy trước; nút **Gửi lại IPN** gửi ngay                                                                                                                                                                                                      | Có (int test + worker); chưa bấm trên UI                                                                                                      |
| E   | `SUCCESS_IPN_LOST`                                | Chọn kịch bản → **Lùi giờ 60 phút** → **Chạy đối soát**                                              | Cổng `PAID`, sàn `PENDING` → sau đối soát payment `SUCCEEDED`, đơn `CONFIRMED`, chênh lệch `STATUS_MISMATCH` / `APPLIED`                                                                                                                                                                                                         | Có                                                                                                                                            |
| F   | `AMOUNT_MISMATCH`                                 | Chọn kịch bản → Lùi giờ → Chạy đối soát                                                              | Cổng thu 299.000 (đơn 300.000), IPN bị `RspCode 04` (cổng thử lại nhiều lần); payment vẫn `PENDING`; chênh lệch `AMOUNT_MISMATCH` / `OPEN` — **không tự áp dụng**, chờ người xử lý. Hệ quả ở mục H                                                                                                                               | Có                                                                                                                                            |
| G   | `REVERSAL`                                        | Chọn kịch bản → Chạy đối soát                                                                        | Chênh lệch `GATEWAY_ATTENTION` mở, không tự áp dụng                                                                                                                                                                                                                                                                              | Chỉ unit/int                                                                                                                                  |
| H1  | Hoàn tiền thành công                              | Admin → hoàn tiền đơn (`POST /v1/admin/refunds`)                                                     | Refund `SUCCEEDED` sau 1 lượt; sổ cái: Nợ `REVENUE_TICKET` 272.727, Nợ `VAT_PAYABLE_TICKET` 27.273, Có `PROVIDER_RECEIVABLE(MOCK)` 300.000                                                                                                                                                                                       | Có                                                                                                                                            |
| H2  | Cổng "đã hoàn nhưng mất phản hồi"                 | Cài đặt cổng giả → `LOST_RESPONSE` → hoàn tiền                                                       | Lượt 1 không có phản hồi (`UNKNOWN`), lượt 2 refund worker tra sổ cổng rồi chốt `SUCCEEDED` (attempts = 2), **không gửi lại mù**                                                                                                                                                                                                 | Có                                                                                                                                            |
| H3  | Cổng từ chối hoàn tiền                            | Cài đặt → `REJECTED` → hoàn tiền                                                                     | Refund `NEEDS_MANUAL` (`MOCK_GATEWAY_NO_REFUND_RECORD`), không có bút toán hoàn                                                                                                                                                                                                                                                  | Có                                                                                                                                            |
| I   | Báo cáo cổng + ghi nhận tiền về                   | Khối "Báo cáo đối soát" → nhập mã ngân hàng → **Ghi nhận tiền về**                                   | Ví dụ thật: 5 giao dịch thu / 2 hoàn · thu 1.499.000 · hoàn 600.000 · phí 1,10% = **16.489** · cổng chuyển về **882.511**. Sổ cái: Nợ `PLATFORM_CASH` 882.511, Nợ `PAYMENT_GATEWAY_FEE_EXPENSE` 16.489, Có `PROVIDER_RECEIVABLE(MOCK)` 899.000                                                                                   | Có (UI)                                                                                                                                       |
| J   | Phát hiện lệch giữa cổng và sổ cái                | Xem dòng "Còn lại sau khi ghi nhận"                                                                  | = phải thu MOCK trên sổ cái − (tiền về + phí). **0** nghĩa là khớp. Ở lần chạy thật còn **430.000** = 729.000 (payment cũ của MockAdapter trước ADR-0035, cổng giả không có) − 299.000 (kịch bản F: cổng đã thu mà sổ cái chưa ghi nhận). Nếu cổng báo thu nhiều hơn sổ cái, finance chặn bằng `409 EXCEEDS_PROVIDER_RECEIVABLE` | Có                                                                                                                                            |
| K   | Quyết toán ban tổ chức                            | Admin → tạo payout cho sự kiện (`force_before_hold_end` nếu chưa hết sự kiện) → duyệt → chuyển khoản | Sự kiện có doanh thu thuần 545.454 (gộp 600.000, VAT 54.546): phí sàn 5% = **27.273**, ban tổ chức nhận **518.181** (27.273 + 518.181 = 545.454). Bút toán: Nợ `REVENUE_TICKET` 545.454 · Có `PLATFORM_FEE_REVENUE` 27.273 · Có `ORGANIZER_PAYABLE` 518.181; khi chuyển: Nợ `ORGANIZER_PAYABLE` / Có `PLATFORM_CASH` 518.181     | Có (API)                                                                                                                                      |
| L   | Hoàn tiền sau khi đã payout → clawback            | Hoàn đơn 300.000 thuộc sự kiện đã payout                                                             | Clawback `OPEN` **259.091** (ban tổ chức phải trả lại) + phí sàn hoàn lại **13.636** (= 272.727 − 259.091). Bút toán: Nợ `ORGANIZER_CLAWBACK` 259.091 · Nợ `PLATFORM_FEE_REVENUE` 13.636 · Có `REVENUE_TICKET` 272.727                                                                                                           | Có (API)                                                                                                                                      |
| M   | Resale + payout người bán                         | Người bán đăng vé, người mua khác mua 330.000 và thanh toán qua cổng giả                             | Đơn resale `COMPLETED`, vé sang tên, escrow `HELD` 330.000. Khi người mua check-in: escrow nhả → payout người bán chờ duyệt, phí 5% = **16.500**, người bán nhận **313.500**                                                                                                                                                     | Tới escrow `HELD`: có. Payout sau check-in: **không chạy lại** ở lần này (số 313.500 lấy từ lần e2e của phiên khác cùng ngày, khớp phép tính) |

Sau **mỗi** bước, kiểm tra khối **Sổ cái: bảng cân đối thử**: tổng Nợ = tổng Có (ở lần chạy thật 9.388.952 = 9.388.952, `unbalanced_transactions = 0`).

### Cách chạy nhanh bằng API (không cần UI)

Các lệnh dưới dùng token ADMIN toàn nền tảng (đăng nhập qua `POST /api/identity/v1/auth/login`).

- Chọn kết quả: `POST /api/payment/v1/demo/payments/{paymentId}/decide` với `{"scenario":"SUCCESS_IPN_LOST"}`
- Gửi lại IPN: `POST /api/payment/v1/demo/payments/{paymentId}/ipn` · Lùi giờ: `POST .../age` `{"minutes":60}`
- Kết cục hoàn tiền: `PUT /api/payment/v1/demo/gateway-settings` `{"refund_outcome":"LOST_RESPONSE"}` (`SUCCESS | REJECTED | LOST_RESPONSE`)
- Đối soát: `POST /api/payment/v1/admin/payment-reconciliation/run` (cần `Idempotency-Key`)
- Sổ cái: `GET /api/finance/v1/admin/finance/ledger/trial-balance` và `.../ledger/entries?ref_id={id}`
- Báo cáo cổng: `GET /api/payment/v1/demo/settlement-report?from=&to=` (ISO-8601, `to` không ở tương lai)

Tạo thanh toán ngay sau checkout có thể trả `409 ORDER_NOT_READY` trong khoảng 1–2 giây (đơn chuyển `AWAITING_PAYMENT` bất đồng bộ): thử lại.

## 5. Cổng giả khác VNPay thật ở đâu

| Điểm                                 | Cổng giả (`PAYMENT_GATEWAY_MODE=mock`)                                      | VNPay (`PAYMENT_GATEWAY_MODE=vnpay`)                     |
| ------------------------------------ | --------------------------------------------------------------------------- | -------------------------------------------------------- |
| Trang thanh toán                     | `…/api/payment/v1/mock-gateway/paymentv2/vpcpay.html` (banner đỏ "GIẢ LẬP") | `sandbox.vnpayment.vn` / `pay.vnpay.vn`                  |
| Merchant / khóa                      | `vnp_TmnCode=MOCKTMN1`, `MOCK_GATEWAY_HASH_SECRET` (khóa giả)               | `VNPAY_TMN_CODE`, `VNPAY_HASH_SECRET` do VNPay cấp       |
| Chữ ký, IPN, return, querydr, refund | Cùng code `VnpayAdapter` (HMAC-SHA512, IPN `GET`, `RspCode`)                | Như trái                                                 |
| Kết quả                              | Người trình bày chọn kịch bản                                               | Do ngân hàng/khách                                       |
| Tiền                                 | Không có                                                                    | Sandbox: thẻ test; production: tiền thật                 |
| Phí MDR                              | `MOCK_GATEWAY_FEE_BPS` (110 = 1,10%) minh họa                               | Theo hợp đồng                                            |
| Báo cáo đối soát                     | `GET /v1/demo/settlement-report` (JSON)                                     | File đối soát VNPay (định dạng riêng, **chưa tích hợp**) |
| Công cụ demo `/v1/demo/*`            | Có (`DEMO_TOOLS_ENABLED=true`, ADMIN)                                       | **Cấm**: 404, và env không cho bật                       |
| Production                           | **Cấm** (`NODE_ENV=production` thì không khởi động)                         | Dùng                                                     |

## 6. Checklist deploy sang VNPay (sandbox rồi production)

1. **Xin credential** từ VNPay: `vnp_TmnCode`, `vnp_HashSecret`, và (khi go-live) URL production chính thức. Không đưa vào repo, chat hay PR; chỉ vào env của máy chủ.
2. **Env của payment** (file env máy chủ, ví dụ `/etc/ticketing/.env.prod`):
   - `PAYMENT_GATEWAY_MODE=vnpay`, `DEMO_TOOLS_ENABLED=false`, `NODE_ENV=production`
   - `VNPAY_TMN_CODE`, `VNPAY_HASH_SECRET`
   - `VNPAY_PAYMENT_URL=https://sandbox.vnpayment.vn/paymentv2/vpcpay.html` (sandbox). Production: URL do VNPay cấp, phải nằm trong allowlist ở `env.schema.ts` (hiện có `https://pay.vnpay.vn/vpcpay.html`, **chưa xác minh**).
   - `VNPAY_RETURN_URL=https://<domain-web>/payments/return`
   - `VNPAY_IPN_URL=https://<domain-api>/api/payment/v1/payments/vnpay/ipn`
   - `VNPAY_REFUND_ENABLED=true` và `VNPAY_REFUND_URL` (mặc định `https://sandbox.vnpayment.vn/merchant_webapi/api/transaction`) chỉ khi đã được VNPay cấp quyền `refund`/`querydr`; `VNPAY_REFUND_IP` là IP máy chủ gửi lệnh.
   - `PAYMENT_RECONCILIATION_ENABLED=true` (mặc định 300s) — đối soát là lưới an toàn cho IPN rớt.
   - Thiếu một trong bốn khóa, hoặc sai host, payment **không khởi động** (fail-fast). `docker-compose.apps.yml` đã đặt sẵn `PAYMENT_GATEWAY_MODE=vnpay` và `DEMO_TOOLS_ENABLED=false`.
3. **Web:** `VITE_PAYMENT_PROVIDER=VNPAY` (mặc định khi build production). Web chỉ chuyển trang tới `sandbox.vnpaytest.vn` / `sandbox.vnpayment.vn`; muốn chuyển tới `pay.vnpay.vn` phải mở allowlist trong `apps/web/src/lib/booking/orders.ts` (chưa làm vì URL production chưa được xác nhận).
4. **Địa chỉ công khai:** VNPay phải gọi được `VNPAY_IPN_URL` từ internet. Dùng Cloudflare Tunnel đã có (overlay `docker-compose.tunnel.yml`, hướng dẫn ở [vps-setup.md](ops/vps-setup.md) phần 7): tunnel trỏ domain API tới Kong, rồi đặt `VNPAY_IPN_URL` và `VNPAY_RETURN_URL` theo domain đó (HTTPS). Kong chỉ bind `127.0.0.1:8000`.
5. **Đăng ký IPN URL** với VNPay (trang quản trị merchant sandbox/production): điền đúng `VNPAY_IPN_URL`. Trả lời IPN của hệ thống là `{"RspCode":"00","Message":"Confirm Success"}`; các mã khác theo tài liệu (01 không thấy đơn, 02 đã xác nhận, 04 sai số tiền, 97 sai chữ ký, 99 lỗi khác).
6. **Chạy thử sandbox** theo thứ tự: thanh toán thành công bằng thẻ NCB test (số thẻ `9704198526191432198`, OTP `123456`; các trường còn lại xem tài liệu sandbox VNPay) → xác nhận IPN tới (log payment, payment `SUCCEEDED`) → hủy giao dịch → để IPN rớt rồi bật đối soát → hoàn tiền một đơn → so báo cáo đối soát của VNPay với `GET /v1/admin/finance/ledger/trial-balance` và ghi nhận `settlement` với provider `VNPAY`.
7. **Kiểm tra sau deploy:** `GET /api/payment/v1/gateway-info` phải trả `{"mode":"vnpay","mock_flow":null,"demo_tools":false}`; `GET /api/payment/v1/demo/scenarios` phải `404`; menu Quản trị không có "Luồng tiền (demo)".
8. **Bảng dữ liệu cổng giả** (`mock_gateway_*`) vẫn được migrate ở production nhưng để trống, không dùng.

## 7. Chưa xác minh / giới hạn

- **Chưa chạy với credential VNPay thật.** Mọi mục về VNPay dựa trên tài liệu sandbox đọc ngày 2026-12-11 và vector chữ ký tính độc lập bằng `openssl` (unit test). Cần Tuấn chạy mục 6.6 trước khi tin.
- Thuật toán băm của `querydr`/`refund`, và `vnp_Amount` trong phản hồi `querydr`/`refund` có ×100 hay không — giả định, xem ADR-0035. Lệch thì hiện ra thành `AMOUNT_MISMATCH` mở (an toàn), không áp dụng sai.
- URL production của VNPay (`pay.vnpay.vn/...`) là suy đoán theo thông lệ, **VNPay cấp URL chính thức khi go-live**.
- Cổng giả **không** mô phỏng: file đối soát của VNPay, hạn mức/giới hạn tốc độ của VNPay, chargeback/tranh chấp, thanh toán trả góp, QR/ví, 3-D Secure.
- Phí cổng 1,10% chỉ để minh họa luồng `settlement`; không phải biểu phí VNPay.
- Màn "Luồng tiền" chưa kiểm bằng tài khoản người mua trong trình duyệt từ bước chọn vé (chuyển hướng web → trang thanh toán giả được kiểm bằng unit test và bằng `redirect_url` thật; trang giả, màn Luồng tiền và ghi nhận settlement được bấm thật trên trình duyệt).
- Payout người bán resale sau check-in và `SUCCESS_IPN_DELAYED`/`REVERSAL`/`USER_CANCELLED` không được chạy lại trên stack ở lần này (đã có test tích hợp; xem run report).
- Test `refund.int-spec` "respects exponential jitter bounds" lúc chạy lúc không (đã có từ trước, không thuộc thay đổi này).

## 8. Sự cố thường gặp

| Hiện tượng                                       | Nguyên nhân / cách xử lý                                                                                                           |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- |
| `gateway-info` trả `mode:"none"`                 | Env payment không đặt `PAYMENT_GATEWAY_MODE`, cờ cũ đều tắt. Đặt `mock` (local) hoặc `vnpay`.                                      |
| Payment không khởi động, báo lỗi env             | Đọc thông điệp Zod: thiếu khóa VNPay, host ngoài allowlist, hoặc `mock`/`DEMO_TOOLS` bật với `NODE_ENV=production`.                |
| Trang thanh toán giả 404                         | Cổng giả tắt (mode `vnpay`, hoặc `MOCK_GATEWAY_FLOW=auto`).                                                                        |
| `409 ORDER_NOT_READY` khi tạo payment            | Đơn chưa sang `AWAITING_PAYMENT`; thử lại sau 1–2 giây.                                                                            |
| Tạo payout báo `503 BANK_ENCRYPTION_UNAVAILABLE` | Container finance thiếu `FINANCE_BANK_ENCRYPTION_KEYS`/`FINANCE_BANK_ACTIVE_KEY_ID`: chạy compose với đúng `--env-file` của stack. |
| Màn "Luồng tiền" không thấy trong menu           | `demo_tools:false`, hoặc tài khoản không phải ADMIN toàn nền tảng.                                                                 |
| Sổ cái có `PROVIDER_RECEIVABLE (MOMO)`           | Tiền của đơn `make seed-roles` (không qua cổng); không tính vào đối soát `MOCK`. Xem [hướng dẫn thử tay](manual-test-by-role.md).  |
| DB mới seed đã báo "LỆCH: sổ cái còn phải thu"   | DB được seed bằng `seed-roles` cũ (1.400.000đ ghi ở `MOCK`). Sổ cái không sửa được; chỉ DB mới hết lệch.                           |
