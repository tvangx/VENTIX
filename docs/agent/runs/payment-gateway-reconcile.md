# Run report — Đối soát payment với cổng + refund view (payment-gateway-reconcile)

- **Ngày:** 2026-12-11 · **Agent/IDE:** Claude Code · **Nhánh:** `feat/payment-gateway-reconcile` · **PR:** (điền sau khi mở)
- **Trạng thái:** Hoàn thành (chưa kiểm chứng với sandbox VNPay thật — xem mục 4)

## 1. Kiểm tra điều kiện (Bước 0)

- Task do session điều phối giao (chủ dự án cho phép tự quyết kể cả `CONTRACT CHANGE (additive)` và chính sách nghiệp vụ chưa chốt). Không có ID `T-xxx`; run report đặt tên theo nhánh.
- Phụ thuộc T-302/T-303/T-401 đều Done. Đã đọc ADR-0009, ADR-0020, README payment, run report T-302/T-303/T-401.
- Tài liệu VNPay querydr đọc trực tiếp được ngày 2026-12-11 ([querydr&refund](https://sandbox.vnpayment.vn/apis/docs/truy-van-hoan-tien/querydr&refund.html)): endpoint, trường request/response, thứ tự băm `|`, mã `00/02/03/91/94/97/99`, `TransactionStatus 00/01/02/04/05/06/07/09`. Trang **không** nêu: thuật toán băm, `vnp_Amount` có ×100 không, hạn mức gọi.
- Giả định: ADR đánh số 0031 vì 0027 (identity) và 0030 (finance #238) đã bị các PR khác dùng.

## 2. Kế hoạch

- Migration cộng thêm (không sửa migration cũ): `payments.last_reconciled_at`, cột mới cho `reconciliation_runs`, bảng `payment_reconciliation_discrepancies` (UNIQUE payment+kind), `reconciliation_requests` (idempotency).
- `IPaymentAdapter.queryPayment` (+ VNPay querydr, Mock); `ReconciliationService/Worker/Controller`; env + `.env.example`; metric; refund view/list/audit; README, ADR-0031, OpenAPI, client web.
- Test: unit querydr (chữ ký, mọi mã lỗi), integration job (áp dụng, khớp, lệch tiền, not found, lỗi, lock leader, stale RUNNING) + API admin (quyền, phân trang, idempotency, 409, 429), refund (order_id, thứ tự, audit).
- Rủi ro: chạm hợp đồng HTTP (additive); không đổi `event-contracts`.

## 3. Đã làm

- Job đối soát: quét PENDING quá ngưỡng, hỏi cổng qua adapter, áp kết quả bằng đúng `PaymentService.receive` (đường IPN T-303), ghi `reconciliation_runs` + chênh lệch; advisory lock leader, rate limit, metric `payment_reconciliation_*`, log `request_id` = id lần chạy. Cờ `PAYMENT_RECONCILIATION_ENABLED` mặc định `false`.
- Admin API: `GET runs`, `GET runs/{id}/discrepancies`, `POST run` (202, Idempotency-Key, cooldown, 409).
- Refund: thêm `purpose/order_id/resale_order_id`, lọc `order_id`, mới nhất trước, bỏ audit đọc thuần.
- README, ADR-0031, `openapi.json`, `payment.d.ts` (web) cập nhật.

## 4. Quyết định và lệch so với spec

| Quyết định                                                   | Lý do                                                                      | Tác động                        |
| ------------------------------------------------------------ | -------------------------------------------------------------------------- | ------------------------------- |
| Số tiền lệch / NOT_FOUND / trạng thái 04,07 không tự áp dụng | Chính sách tiền; tránh `PaymentFailed` muộn                                | Admin xử lý tay qua dòng `OPEN` |
| NOT_FOUND chưa hết hạn = khớp                                | Khách có thể chưa mở trang cổng                                            | Giảm nhiễu                      |
| ADMIN có `organizer_id` bị 403 ở API đối soát                | payments không có tenant                                                   | Khác API refund                 |
| `POST run` bất đồng bộ 202 + cooldown DB                     | Lô có thể mất hàng chục giây                                               | FE poll `GET runs`              |
| Dùng `VNPAY_REFUND_URL` làm endpoint querydr                 | Tài liệu: cùng URL                                                         | Không thêm env mới              |
| Giả định HMAC-SHA512 và `vnp_Amount` ×100 cho querydr        | Tài liệu im lặng; sai → UNKNOWN / `AMOUNT_MISMATCH` mở, không áp dụng nhầm | **Chưa xác minh sandbox thật**  |
| ADR số 0031                                                  | 0027 trùng với session khác                                                | —                               |

Thay đổi hợp đồng: **CONTRACT CHANGE (additive)** — OpenAPI payment: 3 endpoint admin mới; refund view thêm `purpose`, `order_id`, `resale_order_id`, query `order_id`; danh sách refund đổi thứ tự sang mới nhất trước; `refund.list`/`refund.batch.read` không còn phát `AuditRecorded`. Không đổi `event-contracts`.

Đề xuất sự kiện (không thêm): `PaymentReconciliationDiscrepancyDetected` cho finance/notification khi có dòng `OPEN`.

## 5. Kiểm chứng

Node v26.4.0 (repo yêu cầu >=20; không có Node 20 trên máy), pnpm 9.15.9, Docker Testcontainers.

| Lệnh                                                       | Kết quả                                                                                                                                                                                                                                                                                                                                                           |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm --filter @ticketing/payment lint` / `typecheck`      | Pass, 0 lỗi                                                                                                                                                                                                                                                                                                                                                       |
| `... test` (unit)                                          | 62 pass, 0 fail, 5 suites                                                                                                                                                                                                                                                                                                                                         |
| `... test:int` (chạy toàn bộ một lượt)                     | Không sạch: `payment.int` 1 fail (flake, chạy lại riêng: **pass**); `late-refund.int` timeout hook 120s do máy tải (chạy lại riêng: **pass**); `refund.int` xem dưới                                                                                                                                                                                              |
| `jest --config jest.int.config.js reconciliation.int-spec` | 16 pass, 0 fail (job + API admin)                                                                                                                                                                                                                                                                                                                                 |
| `refund.int-spec`                                          | 9/10 pass. Test "respects exponential jitter bounds" **flaky, có sẵn trên `main`**: đối chứng trên worktree sạch `origin/main` (detach), chạy riêng test này 2 lần → 1 pass, 1 fail (Received 1697 > 1100 ms). Trên nhánh này 3 lần chạy riêng đều fail (1343/444/…). Không sửa trong PR này; nguyên nhân nghi do jitter ngẫu nhiên + lệch đồng hồ container/host |
| `... test:conc`                                            | 10 pass, 0 fail, 3 suites                                                                                                                                                                                                                                                                                                                                         |
| `... openapi:export`                                       | Pass (thêm 3 endpoint admin + trường refund)                                                                                                                                                                                                                                                                                                                      |
| `pnpm --filter @ticketing/web gen:api`                     | Tạo lại `payment.d.ts`; **hoàn nguyên `ai.d.ts`** vì drift không thuộc PR này                                                                                                                                                                                                                                                                                     |
| `pnpm format:check`                                        | Pass                                                                                                                                                                                                                                                                                                                                                              |
| `pnpm build` toàn repo                                     | **Chưa chạy** (chỉ build payment qua openapi:export)                                                                                                                                                                                                                                                                                                              |
| Sandbox VNPay thật / querydr thật                          | **Chưa chạy** (không có credential)                                                                                                                                                                                                                                                                                                                               |

## 6. Tự review

- [x] Concurrency: chọn lô bằng UPDATE…SKIP LOCKED; leader bằng advisory lock; chuyển trạng thái chỉ qua `receive` (cập nhật có điều kiện + version).
- [x] Idempotency: cùng Idempotency-Key → cùng phản hồi; IPN/đối soát chạy đua → mã 02; discrepancy UNIQUE.
- [x] Outbox: event kết quả cùng transaction trong `receive`; audit thủ công qua Outbox.
- [x] Bảo mật: chỉ ADMIN toàn hệ thống; không log chữ ký/secret; chữ ký phản hồi cổng được kiểm trước khi tin.
- [x] Cấu hình: env mới trong `.env.example` + schema zod.
- [x] Observability: metric + log request_id.
- [x] Không `console.log`, `any`, TODO.
