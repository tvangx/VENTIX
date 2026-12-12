# Báo cáo chạy lại demo luồng tiền từ `main` (2026-12-12)

Phạm vi: dựng lại stack local từ `main` (`ab66f35`, gồm PR #254–#258) rồi chạy lại **toàn bộ** kịch bản trong [demo-money-flow.md](../demo-money-flow.md), gồm 3 kịch bản lần trước chưa chạy (`SUCCESS_IPN_DELAYED`, `REVERSAL`, `USER_CANCELLED`). Mọi số liệu dưới đây là **số đã chạy thật**; mục nào chưa chạy ghi rõ ở mục 7.

## 1. Môi trường

| Hạng mục              | Giá trị                                                                                                                                                                                                                                                                    |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mã nguồn              | `main` tại `ab66f35`. Ảnh `ticketing-dev/workspace:local` (id `45d18468c92d`) build lại từ checkout chính; **không còn dùng** ảnh tạm `money-demo`.                                                                                                                        |
| Stack                 | Compose project `ticketing`, file gốc `docker-compose.yml` + `docker-compose.dev-apps.yml` + `.tmp/local.override.yml` (cổng Redis 6380, Mailpit 1026/8026) + override ngoài repo chỉ đặt `RESALE_ESCROW_RELEASE_DELAY_HOURS=0`; luôn `--env-file D:\project\VENTIX\.env`. |
| Cổng thanh toán       | `GET /api/payment/v1/gateway-info` → `{"mode":"mock","mock_flow":"interactive","demo_tools":true}` (mặc định của compose dev, không cần ghi đè).                                                                                                                           |
| Khóa mã hóa ngân hàng | Container finance có `FINANCE_BANK_ENCRYPTION_KEYS` và `FINANCE_BANK_ACTIVE_KEY_ID` (chỉ kiểm có/không, không in giá trị).                                                                                                                                                 |
| Migration             | `dev-migrate` chạy lại: "No pending migrations" ở mọi service (migration payment `20261211120000_mock_gateway` đã có từ lần trước).                                                                                                                                        |
| Không chạy            | Service `ai` và stack quan sát: `/api/ai/*` trả 502 (nên console web có lỗi 502) là đúng kỳ vọng.                                                                                                                                                                          |
| Tài khoản             | `rf-buyer`, `rf-buyer2`, `rf-admin` (@ventix.local) tạo mới cho lần chạy này (mật khẩu sinh ngẫu nhiên, không commit); `rf-admin` được gán ADMIN toàn nền tảng bằng `INSERT user_roles` trên DB dev. Tài khoản seed: `buyer@`, `organizer@`, `staff@`.                     |
| Dữ liệu               | Sự kiện `E2E Banner Test Concert` (`979f1e43…`, vé Standing 300.000đ, PUBLISHED); có sẵn dữ liệu của các lần chạy trước nên số dư sổ cái là tích lũy (xem mục 5).                                                                                                          |
| Node                  | Máy dùng Node 26 (repo yêu cầu Node 20).                                                                                                                                                                                                                                   |

Các bước dựng: `docker compose build` ảnh từ main → `up --force-recreate dev-migrate` → `up -d --force-recreate --no-deps kong identity event booking payment ticket resale merch notification finance web staff-pwa` → `seed-roles`. Không `make reset`, không xóa volume, không đụng `exam-tool-*` / `devcloudpass-*`.

## 2. Tổng hợp

| Nhóm                                        | Kết quả                                                                                                                                            |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Kịch bản 1–7                                | **PASS** hết các mục đã chạy (bảng mục 3). Sổ cái cân (Nợ = Có, `unbalanced_transactions = 0`) sau mọi bước.                                       |
| `pnpm --filter @ticketing/payment test:int` | Trên `main`: **lỗi chập chờn**, 2/94 (lần 1), 0 (lần 2), 1 (lần 3). Nguyên nhân thật: đồng hồ VM Docker trôi so với máy chủ (mục 6). Có nhánh sửa. |
| Lỗi tìm thấy                                | 0 P0 · 0 P1 · 2 sửa được (đã có nhánh local) · 5 ghi nhận (mục 7).                                                                                 |

## 3. Kết quả từng kịch bản

Giá vé ví dụ 300.000đ: doanh thu 272.727đ + VAT 27.273đ (300.000 / 1,1 = 272.727,27). "UI" = trình duyệt tích hợp; "API" = gọi trực tiếp qua Kong.

### 3.1 Mua vé qua web và trang thanh toán giả (kịch bản 1)

| #   | Kịch bản                                 | Cách chạy       | Kết quả | Bằng chứng và đối chiếu tay                                                                                                                                                                                                                                                                                                 |
| --- | ---------------------------------------- | --------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1a  | Chọn vé → giỏ → "Thanh toán" → trang giả | UI (`rf-buyer`) | PASS    | Đơn `e7c23288…` (1 × Standing 300.000đ, giữ 15:01), web chuyển sang `…/mock-gateway/paymentv2/vpcpay.html` (banner đỏ "GIẢ LẬP", merchant `MOCKTMN1`, 300.000 ₫).                                                                                                                                                           |
| 1b  | `INSUFFICIENT_FUNDS` (51)                | UI              | PASS    | Trang kết quả `51 / 02`, IPN `RspCode 00`; trang return "Chưa thanh toán được — Đơn vẫn được giữ, bạn có thể thanh toán lại". Payment `FAILED`, đơn `AWAITING_PAYMENT`, **0 bút toán**, bảng cân đối không đổi (9.688.952).                                                                                                 |
| 1c  | "Thanh toán lại" → `SUCCESS`             | UI              | PASS    | Tạo payment mới (txn khác), trang giả `00 / 00`, mã `14000010`, thu 300.000 ₫ → "Mua vé thành công!". Đơn `CONFIRMED`, vé `ACTIVE`. Bút toán đơn: Nợ `PROVIDER_RECEIVABLE(MOCK)` 300.000 · Có `REVENUE_TICKET` 272.727 · Có `VAT_PAYABLE_TICKET` 27.273 (Nợ = Có = 300.000); bảng cân đối +300.000 (9.688.952 → 9.988.952). |
| 1d  | `USER_CANCELLED` (24)                    | API `decide`    | PASS    | Payment `FAILED`, cổng `FAILED`, IPN `00`, đơn vẫn `AWAITING_PAYMENT`, 0 bút toán.                                                                                                                                                                                                                                          |
| 1e  | Đơn bỏ ngỏ (timeout hạn giữ đơn)         | API             | PASS    | Đơn `631e4c98…` không thanh toán: sau `expires_at` (15 phút) đơn thành `EXPIRED`; bấm thanh toán muộn ở cổng giả → 409 `MOCK_GATEWAY_EXPIRED` ("hết hạn thanh toán (11)"). Xem phát hiện F-4 về payment còn `PENDING`.                                                                                                      |

### 3.2 Ba kịch bản lần trước chưa chạy (kịch bản 2)

| #   | Kịch bản                | Kết quả | Số liệu                                                                                                                                                                                                                                    |
| --- | ----------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2a  | `SUCCESS_IPN_DELAYED`   | PASS    | Đơn `609fac12…`: t+0s và t+20s payment `PENDING`, đơn `AWAITING_PAYMENT`, 0 bút toán, cổng `PAID`; t+55s IPN `00` tới (độ trễ cấu hình 45s) → `SUCCEEDED`, đơn `CONFIRMED`, 5 dòng sổ cái. Nút "Gửi lại IPN" trên UI **chưa bấm** (mục 7). |
| 2b  | `REVERSAL`              | PASS    | Đơn `20e0e48e…`: cổng `REVERSED`, không IPN, payment `PENDING`, 0 bút toán. Sau "Lùi giờ 60 phút" + chạy đối soát: chênh lệch `GATEWAY_ATTENTION` / `OPEN` (sàn PENDING, cổng `VNPAY_04`), **không tự áp dụng**.                           |
| 2c  | `USER_CANCELLED`        | PASS    | Như 1d.                                                                                                                                                                                                                                    |
| 2d  | `SUCCESS_DUPLICATE_IPN` | PASS    | Đơn `7b66690b…`: nhật ký IPN `00,02`; đúng một bộ 5 dòng bút toán, đơn `CONFIRMED`.                                                                                                                                                        |

### 3.3 Màn `/admin/money-flow` (kịch bản 3, UI với `rf-admin`)

| #   | Hạng mục             | Kết quả | Ghi nhận                                                                                                                                                                                           |
| --- | -------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 3a  | Kịch bản có tên      | PASS    | Hiện đủ 8 kịch bản (`SUCCESS`, `INSUFFICIENT_FUNDS`, `USER_CANCELLED`, `SUCCESS_DUPLICATE_IPN`, `SUCCESS_IPN_DELAYED`, `SUCCESS_IPN_LOST`, `AMOUNT_MISMATCH`, `REVERSAL`) kèm mô tả và "Minh họa". |
| 3b  | Thanh toán gần đây   | PASS    | Mỗi dòng có trạng thái hai phía (Sàn/Cổng), kịch bản, mã phản hồi, IPN (chế độ, số lần, phản hồi cuối), hoàn tiền, chênh lệch đối soát (ví dụ `AMOUNT_MISMATCH: 300000 ≠ 299000 · OPEN`).          |
| 3c  | Bảng cân đối thử     | PASS    | Nhãn "Sổ cái cân"; ví dụ trước ghi nhận tiền về: 10.288.952đ = 10.288.952đ (109 dòng).                                                                                                             |
| 3d  | Tra bút toán theo mã | PASS    | Nhập mã đơn `e7c23288…` → 5 dòng `SALE` khớp mục 1c. Cosmetic: ở viewport 800px cột Nợ/Có của bảng "Bút toán" dính nhau (F-5).                                                                     |

### 3.4 Hoàn tiền (kịch bản 4, API `POST /v1/admin/refunds` bằng `rf-admin`)

| #   | Kịch bản                            | Kết quả | Số liệu                                                                                                                                                                                                                                               |
| --- | ----------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 4a  | H1 hoàn thành công                  | PASS    | Đơn `22379260…`: refund `SUCCEEDED` sau 1 lượt, đơn `REFUNDED`. Bút toán: Nợ `REVENUE_TICKET` 272.727 · Nợ `VAT_PAYABLE_TICKET` 27.273 · Có `PROVIDER_RECEIVABLE(MOCK)` 300.000.                                                                      |
| 4b  | H2 `LOST_RESPONSE`                  | PASS    | Đơn `30f94edd…`: `SUCCEEDED` với `attempts = 2` (lượt 1 mất phản hồi, lượt 2 tra sổ cổng rồi chốt, không gửi lại mù); bút toán hoàn như 4a.                                                                                                           |
| 4c  | H3 `REJECTED` → `NEEDS_MANUAL`      | PASS    | Đơn `fffdf1ef…`: refund `NEEDS_MANUAL` (`attempts = 2`), đơn vẫn `CONFIRMED`, **không** có bút toán hoàn (chỉ 5 dòng `SALE`).                                                                                                                         |
| 4d  | B-02: vé đang đăng bán / đã bán lại | PASS    | Hoàn đơn `e7c23288…` khi tin đăng `ACTIVE` → **409 `REFUND_BLOCKED_RESOLD_TICKET`** ("có vé đang được đăng bán lại…"); sau khi bán lại hoàn tất → 409 cùng mã ("1 vé đã được bán lại cho người khác…").                                               |
| 4e  | B-02: ticket-service lỗi → 503      | PASS    | `docker stop ticketing-ticket-1` rồi hoàn đơn `9e186621…` → **503 `REFUND_CHECK_UNAVAILABLE`**, không tạo refund nào. Bật lại ticket (mất hơn 12s mới sẵn sàng): hoàn lại → 201, `SUCCEEDED`, đơn `REFUNDED`. Kết cục hoàn tiền đã đặt lại `SUCCESS`. |

### 3.5 Resale, payout người bán, quyết toán ban tổ chức, clawback (kịch bản 5)

| #   | Kịch bản                                 | Cách chạy       | Kết quả | Số liệu và đối chiếu tay                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| --- | ---------------------------------------- | --------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 5a  | Đăng bán, mua, thanh toán qua cổng giả   | API             | PASS    | Niêm yết vé gốc 300.000đ với giá 330.000đ (trần 120% = 360.000đ). `rf-buyer2` mua, thanh toán `SUCCESS` → đơn resale `COMPLETED`, escrow `HELD` 330.000, vé sang tên (`secret_version` = 2).                                                                                                                                                                                                                                                                                                                                                                                  |
| 5b  | Check-in vé đã sang tên → nhả escrow     | API (STAFF)     | PASS    | Gán vé vào cổng, quét: `ACCEPTED`; quét lại: `DUPLICATE`. Sau ~14s escrow `RELEASED` (`BUYER_CHECKED_IN`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 5c  | Payout người bán `/admin/resale-payouts` | UI (admin)      | PASS    | Chờ duyệt: gộp 330.000 − phí 5% **16.500** = **313.500** (330.000 × 0,05 = 16.500). Duyệt → "Xác nhận đã chuyển khoản" (mã `RFRESALE-0001`) → `PAID`. Bút toán: Nợ `PROVIDER_RECEIVABLE(MOCK)` 330.000 · Có `SELLER_PAYABLE` 313.500 · Có `PLATFORM_FEE_REVENUE` 16.500; chi trả Nợ `SELLER_PAYABLE` / Có `PLATFORM_CASH` 313.500.                                                                                                                                                                                                                                            |
| 5d  | `/account/payouts` của người bán         | UI (`rf-buyer`) | PASS    | Hiện tài khoản `*********9012`, khoản 313.500đ "Giá bán 330.000đ − phí nền tảng 16.500đ", "Đã chuyển khoản … mã giao dịch RFRESALE-0001".                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 5e  | Ghi nhận tiền về trước khi payout        | UI (money-flow) | PASS    | Báo cáo cổng: 9 thu / 4 hoàn, thu 2.760.000, hoàn 1.200.000, phí 1,10% = **30.360** (2.760.000 × 0,011), cổng chuyển về **1.529.640** (= 2.760.000 − 1.200.000 − 30.360). Sau ghi nhận: `PLATFORM_CASH` +1.529.640, `PAYMENT_GATEWAY_FEE_EXPENSE` +30.360, phải thu MOCK −1.560.000; bảng cân đối 14.592.452 = 14.592.452.                                                                                                                                                                                                                                                    |
| 5f  | Đóng sổ sự kiện, payout ban tổ chức      | API (admin)     | PASS    | Chưa quyết toán: gộp 1.200.000, VAT 109.092, doanh thu thuần 1.090.908, phí sàn 5% = **54.545** (làm tròn xuống từ 54.545,4), ban tổ chức **1.036.363** (54.545 + 1.036.363 = 1.090.908). Tạo bằng `force_before_hold_end` (sự kiện chưa kết thúc), tự trừ clawback cũ 259.091 → chi **777.272** (= 1.036.363 − 259.091). Duyệt: Nợ `REVENUE_TICKET` 1.090.908 · Có `ORGANIZER_PAYABLE` 1.036.363 · Có `PLATFORM_FEE_REVENUE` 54.545. Chi trả (`transfer_mode=MANUAL_BANK`): Nợ `ORGANIZER_PAYABLE` 1.036.363 · Có `ORGANIZER_CLAWBACK` 259.091 · Có `PLATFORM_CASH` 777.272. |
| 5g  | Clawback mới                             | API             | PASS    | Hoàn đơn `609fac12…` (đã nằm trong payout): clawback `OPEN` **259.091** + phí sàn hoàn **13.636** (= 272.727 − 259.091). Bút toán: Nợ `ORGANIZER_CLAWBACK` 259.091 · Nợ `PLATFORM_FEE_REVENUE` 13.636 · Có `REVENUE_TICKET` 272.727.                                                                                                                                                                                                                                                                                                                                          |

### 3.6 Đối soát (kịch bản 6)

| #   | Kịch bản                          | Kết quả | Số liệu                                                                                                                                                                                                                                 |
| --- | --------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 6a  | `SUCCESS_IPN_LOST` → đối soát sửa | PASS    | Đơn `49d726e1…`: cổng `PAID`, sàn `PENDING`, không IPN. Lùi giờ + chạy đối soát (UI "Chạy đối soát"/API): `STATUS_MISMATCH` / `APPLIED`, payment `SUCCEEDED`, đơn `CONFIRMED`, 5 dòng bút toán (Nợ 300.000 = Có 272.727 + 27.273).      |
| 6b  | `AMOUNT_MISMATCH`                 | PASS    | Đơn `ee597093…`: cổng thu **299.000** (đơn 300.000), IPN bị `RspCode 04`; payment vẫn `PENDING`; `AMOUNT_MISMATCH` / `OPEN` ("Cần xử lý tay"), 0 bút toán, **không tự áp dụng**.                                                        |
| 6c  | Báo cáo cổng + ghi nhận tiền về   | PASS    | Như 5e, làm trên UI; kiểm số tay khớp. Dòng "Còn lại sau khi ghi nhận" = **100.000đ** (cờ "LỆCH"): giá trị này **không đổi** trước và sau 5 đơn và 4 hoàn tiền mới ⇒ là tồn từ lần chạy trước (xem F-3), không do lần chạy này.         |
| 6d  | `/admin/reconciliation`           | PASS    | Tab "Đối soát cổng thanh toán": lịch sử đợt, "Quét 2 · lệch 2 · đã áp dụng 1", "Xem chênh lệch" liệt kê đúng hai mục 6a/6b. Tab "Chênh lệch" (phía finance) trống. Tab "Tiền về ngân hàng": quỹ sàn 1.144.244đ (= 1.921.516 − 777.272). |

### 3.7 An toàn (kịch bản 7)

| #   | Kịch bản                                      | Kết quả | Bằng chứng                                                                                                                                                                                                                     |
| --- | --------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 7a  | `DEMO_TOOLS_ENABLED=false` → `/v1/demo/*` 404 | PASS    | Container tạm `payment-safety` (cổng 3104, không workers; đã xóa) với `DEMO_TOOLS_ENABLED=false`: `gateway-info` → `demo_tools:false`; `scenarios`, `payments`, `gateway-settings`, `decide` (token ADMIN hợp lệ) đều **404**. |
| 7b  | Non-ADMIN → 403                               | PASS    | Stack thật: BUYER → **403**; ORGANIZER (token tenant) → **403**; không token → 401; ADMIN → 200.                                                                                                                               |
| 7c  | `mode=vnpay` thiếu khoá → không khởi động     | PASS    | Container tạm: `fatal … VNPAY_TMN_CODE: required … VNPAY_HASH_SECRET: required … must be 8 alphanumeric characters`, exit 1.                                                                                                   |
| 7d  | Tổ hợp bị cấm khác                            | PASS    | `vnpay` + `DEMO_TOOLS_ENABLED=true` → từ chối ("allowed only with the mock gateway"); `mock` + `NODE_ENV=production` → từ chối ("mock gateway must not be used when NODE_ENV=production").                                     |

## 4. Seed (`make seed-roles`)

`make seed-roles` chỉ chạy `node scripts/seed-roles.mjs`. Lần đầu **FAIL** trên stack này: `.env` chưa có `SEED_ROLES_PASSWORD`, và khi bổ sung (qua biến môi trường, không sửa `.env`) thì dừng ở bước hồ sơ organizer với `409 IDEMPOTENCY_KEY_REUSED`. Nguyên nhân: identity dev sinh khóa ký mới mỗi lần khởi động và dấu vân tay `Idempotency-Key` là HMAC theo khóa đó, nên gửi lại cùng khóa sau khi identity khởi động lại thì bị coi là "nội dung khác". Đã sửa (nhánh `fix/seed-roles-rerun-after-identity-restart`, mục 8) và chạy lại thành công: 4 tài khoản, organizer đã duyệt `57448885…`, 2 sự kiện `[SEED]`, cổng + vé.

## 5. Số dư sổ cái cuối lần chạy

Bảng cân đối thử: tổng Nợ = tổng Có = **17.892.450**, `balanced = true`, `unbalanced_transactions = 0`. Số dư là tích lũy cả các lần chạy trước (stack dùng lại volume), không phải chỉ lần này.

## 6. `test:int` của payment: nguyên nhân thật

Lệnh: `pnpm --filter @ticketing/payment test:int` (và chạy lại hai spec lỗi) trên `main` `ab66f35`.

| Lần                       | Kết quả                                                                                                                                                             |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| main, lần 1 (đủ 11 suite) | 9 suite đạt, 2 lỗi: 2 test / 94 (`payment.int-spec` "FAILED permits a new attempt" và `refund.int-spec` "respects exponential jitter bounds": nhận 421, cần ≥ 490). |
| main, lần 2 (2 spec)      | 23 / 23 đạt.                                                                                                                                                        |
| main, lần 3 (2 spec)      | 1 lỗi (`payment.int-spec` "FAILED permits a new attempt"), 22 đạt.                                                                                                  |
| Sau sửa, 3 lần (2 spec)   | 23 / 23 đạt cả 3 lần.                                                                                                                                               |

**Nguyên nhân:** đồng hồ VM Docker Desktop lệch và **trôi** so với đồng hồ máy chủ. Đo bằng 20 truy vấn `clock_timestamp()` mỗi giây (RTT 0,5ms): độ lệch (DB − máy chủ) tăng ~29ms mỗi giây rồi bị kéo lùi ~420ms sau ~16 giây, dao động khoảng −420…+330ms. Cả hai test trộn hai đồng hồ:

- `dueMocks()` so `mock_data.dueAt` với `now()` **của DB**, nhưng test dựng `dueAt` từ `new Date()` **của máy chạy test**; khi DB chậm hơn máy chủ thì payment chưa "đến hạn", `worker.tick()` không làm gì, trạng thái còn `PENDING` (test mong `FAILED`).
- `next_attempt_at` do DB ghi bằng `clock_timestamp()`, nhưng test so với `Date.now()` với dung sai 10ms.

Không phải lỗi mã sản xuất và **không liên quan** thay đổi của #254–#258. Trên Linux/CI Docker gốc hai đồng hồ trùng nhau nên không lộ. Thử "đồng bộ đồng hồ container" bằng container `--privileged` chỉnh `date -s`: **không ổn định được** (độ lệch tiếp tục trôi), nên đã không dùng cách đó làm giải pháp. Sửa ở phía test: dùng đồng hồ DB cho mọi mốc so sánh (nhánh `fix/payment-int-tests-clock-skew`, mục 8).

## 7. Phát hiện và việc chưa chạy

| Mã  | Mức       | Mô tả                                                                                                                                                                                                                                                                                                                                | Đề xuất                                                                                                |
| --- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| F-1 | P2        | `seed-roles` không chạy lại được sau khi identity khởi động lại (mục 4).                                                                                                                                                                                                                                                             | Đã sửa (nhánh local). Về lâu dài: cân nhắc đặt `JWT_PRIVATE_KEY_PEM` cố định cho dev.                  |
| F-2 | P2        | Test `payment.int-spec`/`refund.int-spec` chập chờn trên Docker Desktop (mục 6).                                                                                                                                                                                                                                                     | Đã sửa (nhánh local).                                                                                  |
| F-3 | Thông tin | Ghi nhận tiền về luôn hiện "LỆCH 100.000đ": tồn từ trước ngày hôm nay (không đổi khi thêm 5 đơn / 4 hoàn tiền mới). Không điều tra nguồn gốc (dữ liệu các lần chạy trước).                                                                                                                                                           | Reset dữ liệu demo trước buổi trình bày thật, hoặc ghi nhận tay một lần để về 0.                       |
| F-4 | P2        | Đơn hết hạn mà khách chưa từng tới cổng: payment vẫn `PENDING` mãi; đối soát quét lại mỗi phút và ghi `NOT_FOUND_AT_GATEWAY` / `OPEN`, làm lịch sử đợt đối soát nhiễu ("Quét 3 · lệch 2" lặp lại mỗi phút do 2 mục `AMOUNT_MISMATCH` và `REVERSAL` cũng quét mãi).                                                                   | Cần quyết định nghiệp vụ: chuyển payment của đơn hết hạn sang `EXPIRED`/`CANCELLED` và ngừng đối soát. |
| F-5 | P3        | UI: màn money-flow, bảng "Bút toán" ở viewport hẹp (800px) cột Nợ và Có dính nhau; `/admin/reconciliation` tab "Tiền về ngân hàng" mặc định chọn cổng `VNPAY` dù đang `mock` (phải chọn `MOCK`); tab "Chênh lệch" chỉ chứa chênh lệch phía finance, các chênh lệch `OPEN` phía payment chỉ thấy trong "Xem chênh lệch" của từng đợt. | Việc của FE (vùng Vũ); chưa sửa.                                                                       |
| F-6 | Vận hành  | Kong ở trạng thái `Restarting`/crash-loop sau khi Docker khởi động lại (`bind() to unix:/usr/local/kong/sockets/we failed (98: Address already in use)`, socket cũ trong container).                                                                                                                                                 | `docker compose … up -d --force-recreate --no-deps kong` (và web, staff-pwa dùng chung network).       |

**Chưa chạy / chưa kiểm chứng:**

- Kịch bản 2 và 6 được điều khiển bằng API demo (`decide`, `age`, đối soát); chỉ kịch bản 1 và các thao tác resale payout/ghi nhận tiền về/tra bút toán được bấm trên UI. Nút "Gửi lại IPN", "Lùi giờ 60 phút", "Áp dụng kết quả" trên màn money-flow và việc chọn `SUCCESS_IPN_DELAYED`/`REVERSAL`/`USER_CANCELLED` ở trang thanh toán giả bằng chuột: **chưa chạy**.
- Hoàn tiền (kịch bản 4), tạo/duyệt payout ban tổ chức (5f) và clawback (5g) chạy bằng API, chưa bấm trên UI `/admin/refunds`, `/admin/payouts`.
- Check-in bằng camera của PWA: chưa chạy (pane chặn camera); dùng API.
- VNPay sandbox/production thật: không có credential, chưa chạy (như `demo-money-flow.md` mục 7).
- `test:conc` của payment và `test:int` của finance/ticket/resale: không chạy lại (ngoài phạm vi).

## 8. Nhánh local (chưa push, `git push` thường bị chặn quyền)

| Nhánh                                         | Commit        | Nội dung                                                                                                   |
| --------------------------------------------- | ------------- | ---------------------------------------------------------------------------------------------------------- |
| `fix/seed-roles-rerun-after-identity-restart` | `0bded22`     | `scripts/seed-roles.mjs`: dùng hồ sơ organizer đã có (`GET /v1/organizer-applications/me`) trước khi POST. |
| `fix/payment-int-tests-clock-skew`            | `287a2f5`     | Hai spec int của payment dùng đồng hồ DB thay `Date.now()`/`new Date()`.                                   |
| `docs/money-flow-demo-rerun-2026-12-12`       | (báo cáo này) | `docs/test-reports/money-flow-demo-2026-12-12.md`.                                                         |

Lệnh push (chạy ở `D:\project\VENTIX`, từng nhánh một):

```powershell
git push -u origin fix/seed-roles-rerun-after-identity-restart
git push -u origin fix/payment-int-tests-clock-skew
git push -u origin docs/money-flow-demo-rerun-2026-12-12
```

## 9. Stack local hiện tại

Toàn bộ 11 container ứng dụng (`identity event booking payment ticket resale merch notification finance web staff-pwa`) đang chạy ảnh **`ticketing-dev/workspace:local`** (id `45d18468c92d`, build từ `main` `ab66f35`); `kong:3.8` đã recreate và khỏe. Ảnh tạm `ticketing-dev/workspace:money-demo` còn trên đĩa nhưng **không container nào dùng**. Hạ tầng (postgres, redis 6380, kafka, minio, mailpit 1026/8026) giữ nguyên, không xóa volume.
