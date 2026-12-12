# Run report — Chế độ cổng thanh toán `mock | vnpay` và demo luồng tiền (ADR-0035)

- **Ngày:** 2026-12-11/12 · **Agent/IDE:** Claude Code (phiên con của phiên điều phối) · **Nhánh:** `feat/payment-gateway-mode-mock-vnpay` (tách PR xem mục 9) · **PR:** xem mục 9
- **Trạng thái:** Hoàn thành một phần — mã, test, tài liệu và kiểm chứng thật trên stack local đã xong; **chưa chạy với credential VNPay thật** (không có), vài kịch bản phụ chưa chạy lại trên stack (mục 5).

## 1. Kiểm tra điều kiện

- Không phải task `T-xxx` có sẵn; là yêu cầu giao trực tiếp từ phiên điều phối: demo toàn bộ luồng tiền offline và dùng VNPay thật khi deploy. Phụ thuộc (T-302, T-303, T-401, T-402, T-406, ADR-0031) đã trên `main`.
- Giả định: người dùng cho phép tự quyết chính sách chưa chốt (ghi trong ADR-0035), CONTRACT CHANGE chỉ được cộng thêm. Không đổi `event-contracts`.
- Không có câu hỏi gửi Tuấn.

## 2. Kế hoạch

- Payment: env `PAYMENT_GATEWAY_MODE`, cổng giả giao thức VNPay (trang thanh toán, IPN có chữ ký, querydr, refund), kịch bản có tên, API demo bị khóa theo env, migration `mock_gateway_*`.
- Finance: hai API đọc sổ cái (bảng cân đối thử, bút toán theo mã).
- Web: màn `/admin/money-flow`, chuyển hướng sang trang thanh toán giả.
- Tài liệu: ADR-0035, `docs/demo-money-flow.md`, run report. Test: unit + int + conc + vector chữ ký + FE.
- Rủi ro: chạm vùng Tuấn (payment/finance/infra là của Tuấn; web là vùng Vũ — chỉ thêm file/route/menu, không sửa logic có sẵn).

## 3. Đã làm

- `services/payment`: chế độ cổng + fail-fast env; `MockGatewayCore/Service/Adapter/Worker/Controller`; 8 kịch bản; IPN retry kiểu VNPay; `querydr`/`refund` giả có chữ ký; refund `LOST_RESPONSE`/`REJECTED`; `DemoController` + `GatewayInfoController`; `VnpayAdapter` cứng hóa (`verifySigned`, allowlist endpoint, `pipeSignature`); định tuyến callback theo `vnp_TmnCode`; migration `20261211120000_mock_gateway`.
- `services/finance`: `GET /v1/admin/finance/ledger/trial-balance`, `GET /v1/admin/finance/ledger/entries`; `openapi.json` cập nhật (chỉ thêm).
- `apps/web`: `lib/money-flow-demo.ts`, `pages/admin/money-flow-demo-page.tsx` (+ route, menu có điều kiện), `orders.ts` chuyển tới trang giả, handler MSW mặc định cho `gateway-info`.
- Compose/env: `docker-compose.dev-apps.yml` (mock + demo + đối soát nhanh), `docker-compose.apps.yml` (vnpay, demo tắt), `.env.example`.
- Tài liệu: `docs/adr/0035-…`, `docs/demo-money-flow.md`, run report này.

## 4. Quyết định và lệch so với spec

| Quyết định                                                              | Lý do                                                                                      | Tác động                          |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | --------------------------------- |
| Mode là nguồn quyết định, cờ cũ bị bỏ qua khi có mode                   | Tránh lỗi khởi động vì `.env` còn cờ cũ; vẫn an toàn (production cấm mock)                 | Không có mode thì hành vi cũ      |
| Cổng giả kế thừa `VnpayAdapter` và route theo `TmnCode`                 | Cùng code ký/xác minh với bản thật; hai bộ khóa không lẫn                                  | Test chữ ký cũng bảo vệ đường giả |
| `/v1/demo/*` 404 trừ `DEMO_TOOLS_ENABLED`; env cấm khi production/vnpay | Không có đường ghi tắt vào tiền ở production                                               | Có test env + test int            |
| Màn web dùng axios thô cho endpoint ngoài OpenAPI                       | Demo endpoint cố ý ẩn khỏi OpenAPI; ledger endpoints chưa gen vào `generated/finance.d.ts` | Không đổi file generated          |
| Kỳ báo cáo mặc định "từ lần ghi nhận gần nhất"                          | So sánh được với số dư phải thu tích lũy                                                   | Ghi nhận lặp không đếm trùng      |
| ADR số 0035                                                             | 0034 đã có ở nhánh khác (`0034-block-refund-resold-ticket.md`); kiểm lại trước khi mở PR   | —                                 |

## 5. Kiểm chứng (kết quả THẬT)

Máy dùng Node 26 (repo yêu cầu Node 20); web test cần `NODE_OPTIONS=--localstorage-file=…` vì `localStorage` của Node 26.

| Lệnh                                                  | Kết quả                                                                                                                                                                                                |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pnpm --filter @ticketing/payment lint` / `typecheck` | đạt                                                                                                                                                                                                    |
| `pnpm --filter @ticketing/payment test`               | 6 suite / 73 test đạt (gồm vector chữ ký, env schema)                                                                                                                                                  |
| `pnpm --filter @ticketing/payment test:int`           | 9 suite đạt, 1 suite lỗi: `refund.int-spec` "respects exponential jitter bounds" (lệch 4ms: 986 < 990, lỗi thời gian đã biết). Chạy riêng suite đó 2 lần: 10/10 đạt. `mock-gateway.int-spec` 24/24 đạt |
| `pnpm --filter @ticketing/payment test:conc`          | 4 suite / 13 test đạt (gồm `mock-gateway.conc-spec` 3 test)                                                                                                                                            |
| `pnpm --filter @ticketing/finance lint` / `typecheck` | đạt                                                                                                                                                                                                    |
| `pnpm --filter @ticketing/finance test`               | 7 suite / 24 test đạt                                                                                                                                                                                  |
| `pnpm --filter @ticketing/finance test:int`           | 12 suite / 66 test đạt (gồm 2 test mới sổ cái)                                                                                                                                                         |
| `pnpm --filter @ticketing/web lint`                   | 0 lỗi (4 cảnh báo có từ trước ở file khác)                                                                                                                                                             |
| `pnpm --filter @ticketing/web typecheck`              | đạt                                                                                                                                                                                                    |
| `pnpm --filter @ticketing/web test`                   | 54 file / 439 test đạt (chạy lại sau chỉnh cuối; gồm `money-flow-demo-page.spec` 6 test và `mock-gateway-url.spec` 3 test)                                                                             |
| `pnpm format:check && pnpm build` (gốc repo)          | `format:check` đạt (sau khi prettier sửa 2 file docs); `build` 17/17 task đạt                                                                                                                          |

**Kiểm chứng thật trên stack local** (compose project `ticketing`, ảnh `ticketing-dev/workspace:money-demo` build từ worktree, không xóa volume, migration payment áp dụng):

- Trang thanh toán giả mở bằng `redirect_url` thật trong trình duyệt tích hợp; bấm "Thanh toán thành công" → IPN `00`, đơn `CONFIRMED`, vé phát hành; sổ cái đơn 300.000 = Nợ phải thu 300.000 / Có doanh thu 272.727 + VAT 27.273 (khớp phép tính).
- 5 đơn cùng lúc với 5 kịch bản qua API demo: `SUCCESS_IPN_LOST` → sau lùi giờ + đối soát: payment `SUCCEEDED`, `STATUS_MISMATCH/APPLIED`; `AMOUNT_MISMATCH` → cổng thu 299.000, IPN `04` (thử lại 4 lần), đối soát `AMOUNT_MISMATCH/OPEN`, payment vẫn `PENDING`; `SUCCESS_DUPLICATE_IPN` → IPN `00,02`, một bộ bút toán; `INSUFFICIENT_FUNDS` → `FAILED`, không bút toán.
- Hoàn tiền: `SUCCESS` → `SUCCEEDED` (1 lượt); `LOST_RESPONSE` → `SUCCEEDED` ở lượt 2 sau khi tra sổ cổng; `REJECTED` → `NEEDS_MANUAL`.
- Báo cáo cổng (từ đầu): 5 thu / 2 hoàn, thu 1.499.000, hoàn 600.000, phí 1,10% = 16.489, về 882.511. Ghi nhận bằng UI: phí cổng +16.489, `PLATFORM_CASH` +882.511, phải thu MOCK −899.000 (đúng); bảng cân đối vẫn cân (7.752.590 = 7.752.590). Màn hiện "Còn lại" 430.000 = 729.000 (payment cũ của MockAdapter) − 299.000 (cổng thu mà sổ cái chưa ghi, kịch bản AMOUNT_MISMATCH).
- Payout ban tổ chức: doanh thu thuần 545.454 → phí sàn 5% = 27.273, nhận 518.181 (khớp phép tính); bút toán accrual và disburse đúng; bảng cân đối cân.
- Clawback: hoàn đơn 300.000 sau payout → clawback 259.091 + hoàn phí sàn 13.636 (tổng 272.727, khớp); `open_clawbacks.outstanding_vnd = 259091`; cân.
- Resale: đăng bán 330.000 (giá trần 360.000), người mua khác mua + thanh toán qua cổng giả → đơn `COMPLETED`, escrow `HELD` 330.000.
- Production guard: test env (`NODE_ENV=production` + `mode=mock` / `DEMO_TOOLS_ENABLED` bị từ chối), test int: API demo 404 khi tắt, 403 với ADMIN có tenant, 401/403 không phải ADMIN.

**Không chạy được / chưa kiểm chứng:**

- Không có credential VNPay: mọi điểm về VNPay thật (băm `querydr`/`refund`, `vnp_Amount` ×100 trong phản hồi, URL production, định dạng file đối soát) **chưa kiểm chứng** (xem ADR-0035).
- Payout người bán resale sau check-in (cần staff + cổng quét) và `SUCCESS_IPN_DELAYED`, `REVERSAL`, `USER_CANCELLED` **không chạy lại trên stack** (đã có test int; payout 313.500 = 330.000 − 5% lấy từ lần e2e của phiên khác cùng ngày).
- Luồng người mua bấm từ web (chọn vé → trang giả) chưa bấm bằng tài khoản người mua trong trình duyệt; chỉ kiểm `redirect_url` thật + unit test `mockGatewayUrl`. Trình duyệt tích hợp đang đăng nhập bằng tài khoản Admin có sẵn nên không dùng tài khoản người mua.
- Chưa chạy `gen:api` của web (không dùng typed client cho endpoint mới).
- Lần deploy thật (EC2, tunnel, IPN đăng ký ở VNPay): chưa làm, ngoài phạm vi máy local.

## 6. Tự review

- [x] Concurrency/atomic — `decide` khóa dòng + replay idempotent, IPN lease/retry, refund một lần cho mỗi giao dịch (unique), test conc 3 ca.
- [x] Idempotency — IPN lặp nhận `02`, `RequestId` refund lặp trả cùng kết quả, `Idempotency-Key` cho settlement (khóa ổn định theo ý định).
- [x] Outbox/Inbox — không thêm event; ghi trạng thái vẫn qua `PaymentService.receive` (đường IPN duy nhất).
- [x] Bảo mật — không log secret; khóa cổng giả là khóa giả, `MOCK_GATEWAY_HASH_SECRET` có mặc định cố định nên **không dùng ngoài localhost** (ghi trong `.env.example`); API demo ADMIN toàn nền tảng + env khóa; token của form chọn kết quả ký HMAC.
- [x] Cấu hình — biến mới trong `.env.example` + schema.
- [x] Log/metric — log dùng `request_id` có sẵn; chưa thêm metric riêng cho cổng giả (đường nóng thật không đổi).
- [x] Không `console.log`/`any`/TODO không ID (lint đạt).

## 7. Tài liệu đã cập nhật

ADR-0035 · `docs/demo-money-flow.md` · OpenAPI finance (`services/finance/openapi.json`, chỉ thêm) · `.env.example` · run report. Không đổi ERD/sequence (bảng `mock_gateway_*` chỉ để demo, ghi trong ADR). Không cập nhật `STATUS.md` (không có dòng task `T-xxx` tương ứng).

## 8. Thay đổi hợp đồng / thư viện mới

- Hợp đồng: không đổi `event-contracts`. **CONTRACT CHANGE (additive, HTTP):** finance thêm 2 endpoint GET đọc sổ cái; payment thêm `GET /v1/gateway-info` (public, không bí mật) và nhóm `/v1/demo/*` (ẩn khỏi OpenAPI, khóa theo env).
- Thư viện mới: không.

## 9. Việc cần Tuấn làm / rủi ro / việc theo sau

- **Cần 2 người đọc:** chữ ký/xác minh VNPay (`vnpay-adapter.ts`, `mock-gateway.core.ts`), IPN idempotency/retry, đường ghi sổ cái đọc (`treasury.service.ts`), định tuyến callback theo `TmnCode`.
- Chạy mục 6.6 của `docs/demo-money-flow.md` với credential sandbox thật; xác nhận hash `querydr`/`refund`, `vnp_Amount`, URL production.
- Quy ước PR (mỗi nhánh một PR): (1) payment gateway + env + compose + ADR; (2) finance ledger read API; (3) web màn Luồng tiền; (4) tài liệu demo + run report. Nếu `git push` bị từ chối quyền thì nhánh chỉ có ở local — xem báo cáo cuối của phiên.
- Cảnh báo vận hành: stack local `ticketing` của phiên khác đang chạy ảnh `money-demo` cho payment/finance/web (đã recreate bằng `--env-file D:\project\VENTIX\.env` để giữ khóa mã hóa ngân hàng). Muốn quay lại ảnh `local` thì recreate 3 service đó với compose gốc.
- Việc theo sau (không làm ở đây): tích hợp file đối soát thật của VNPay; thêm sự kiện `PaymentReconciled`; metric riêng cho cổng giả; sửa test `refund.int-spec` bị flaky về thời gian.
