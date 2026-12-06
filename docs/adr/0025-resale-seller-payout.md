# ADR-0025 — Chi trả cho người bán resale

Ngày 2026-12-06. Trạng thái: **Đã chấp nhận** (người giao việc quyết định: Admin duyệt và chuyển khoản thủ công, phí nền tảng 5%). Liên quan: ADR-0017, ADR-0024, ADR-0022 (finance), S-501.

## Quyết định

- **Nguồn kích hoạt:** finance consume `ResaleEscrowReleased` (`resale.events`, group `finance-v1`). Mỗi escrow tạo đúng một `resale_payouts` ở `PENDING_APPROVAL` (khóa nghiệp vụ `escrow_id` và `resale_order_id` unique, advisory lock theo đơn). Escrow đã hoàn tiền không bao giờ được giải ngân nên không bao giờ vào sổ cái finance.
- **Phí:** `RESALE_PLATFORM_FEE_RATE` (mặc định 0.05), tính BigInt làm tròn half-up (`splitPlatformFee`), snapshot tỷ lệ/phí/số tiền vào payout. Người bán nhận `gross - phí`.
- **Sổ cái** (cân đối, append-only): ghi nhận khi nhận sự kiện `RESALE_ACCRUAL`: Nợ `PROVIDER_RECEIVABLE` gross / Có `SELLER_PAYABLE` net / Có `PLATFORM_FEE_REVENUE` phí. Chi tiền `RESALE_PAYOUT_DISBURSED`: Nợ `SELLER_PAYABLE` / Có `PLATFORM_CASH`. Tiền thật về quỹ sàn qua API đối soát sẵn có (`PROVIDER_RECEIVABLE` → `PLATFORM_CASH`).
- **Tài khoản nhận tiền:** người bán tự đăng ký `PUT /v1/me/payout-account` (AES-256-GCM, khóa `FINANCE_BANK_ENCRYPTION_KEYS`, AAD theo user; chỉ trả số đã che). Khi Admin duyệt, tài khoản được chụp lại và mã hóa lại theo `payout_id`; đổi tài khoản sau đó không ảnh hưởng payout đã duyệt.
- **Quy trình thủ công:** `GET /v1/admin/resale-payouts[/:id]` → `POST .../:id/approve` (cần tài khoản người bán, Idempotency-Key) → `GET .../:id/bank-details` (giải mã, luôn audit) → Admin chuyển khoản ngoài hệ thống → `POST .../:id/pay {bank_reference}` (kiểm tra `PLATFORM_CASH` đủ, mã giao dịch duy nhất, Idempotency-Key). Chỉ Admin toàn sàn (không có `organizer_id`).
- Người bán xem trạng thái ở `GET /v1/me/resale-payouts`.

## Bổ sung (2026-12-06): tạm giữ, thông báo, hợp đồng `ResalePayoutPaid`

- **Tạm giữ / tiếp tục:** `POST /v1/admin/resale-payouts/:id/hold {reason}` đưa payout `PENDING_APPROVAL` hoặc `APPROVED` sang `ON_HOLD` (nhớ `held_from`, `hold_reason`, `held_by`, `held_at`; audit); `POST .../:id/resume` đưa về đúng trạng thái trước đó (khóa cập nhật có điều kiện theo `version`). Đang `ON_HOLD` thì không duyệt và không chi trả được; `PAID` thì không tạm giữ được.
- **Từ chối vĩnh viễn:** xem mục bên dưới (quyết định 2026-12-06, trạng thái `REJECTED`).
- **Hợp đồng mới (thêm, v1):** `ResalePayoutPaid` (`resale.events`, key `listing_id`: `payout_id`, `resale_order_id`, `listing_id`, `seller_id`, `amount_vnd`). Finance phát qua Outbox cùng transaction với trạng thái `PAID`, đúng một lần.
- **Thông báo người bán:** Notification consume `ResalePayoutPaid` (thêm `resale.events` vào worker), mẫu `resale-payout-paid` (EMAIL + IN-APP, link `/tickets`), idempotent theo `payout_id`.
- **Kiểm chứng:** `make verify-resale` có thêm luồng 1b (payout → tài khoản → tạm giữ → tiếp tục → duyệt → bank-details → chi trả → bút toán → `ResalePayoutPaid`), chạy cả finance thật trên compose. Chế độ `USE_RUNNING=1` cần `ADMIN_EMAIL/ADMIN_PASSWORD` và `FINANCE_BANK_*` trong `.env`, thiếu thì bước này được báo "BỎ QUA" chứ không âm thầm đạt.

## Bổ sung (2026-12-06): từ chối vĩnh viễn payout

Quyết định của người giao việc: tiền chuyển sang quỹ chờ xử lý, và `REJECTED` là trạng thái cuối.

- `POST /v1/admin/resale-payouts/:id/reject {reason}` (Idempotency-Key, chỉ Admin toàn sàn): `PENDING_APPROVAL | APPROVED | ON_HOLD → REJECTED`; `PAID` hoặc đã `REJECTED` trả 409 `INVALID_PAYOUT_STATE`. Cập nhật có điều kiện theo `status` + `version` nên đua với `pay` chỉ một bên thắng.
- **Sổ cái** `RESALE_PAYOUT_REJECTED` (cân, append-only): Nợ `SELLER_PAYABLE` net / Có `UNCLAIMED_SELLER_FUNDS` net (tài khoản mới, nợ phải trả chờ xử lý, không phải doanh thu). Phí 5% (`PLATFORM_FEE_REVENUE`) giữ nguyên. Không hoàn tiền người mua, vé không đổi.
- Việc trả lại người bán hay sung công làm ngoài hệ thống; khi có chính sách sẽ thêm bút toán xử lý quỹ (`UNCLAIMED_SELLER_FUNDS` → `PLATFORM_CASH` hoặc doanh thu khác). Số dư hiển thị ở `GET /v1/admin/finance/overview` (`ledger.unclaimed_seller_funds_vnd`).
- Xóa snapshot tài khoản ngân hàng (số tài khoản mã hóa, tên ngân hàng, chủ tài khoản) và dữ liệu tạm giữ khi từ chối; lý do và người từ chối nằm ở `reject_reason`, `rejected_by`, `rejected_at` và audit `RESALE_PAYOUT_REJECTED`.
- Người bán xem được trạng thái `REJECTED` ở `GET /v1/me/resale-payouts` nhưng `reject_reason`, `hold_reason`, `held_from` bị ẩn (ghi chú nội bộ của Admin). Trước đó `hold_reason` bị lộ cho người bán qua endpoint này; đã sửa cùng lượt.
- **Thông báo người bán khi từ chối:** hợp đồng additive `ResalePayoutRejected` v1 (`resale.events`, key `listing_id`: `payout_id`, `resale_order_id`, `listing_id`, `seller_id`, `amount_vnd`), finance phát qua Outbox cùng transaction với `REJECTED`, đúng một lần. Cố ý không mang lý do (ghi chú nội bộ). Notification gửi mẫu `resale-payout-rejected` (EMAIL + IN-APP, idempotent theo `payout_id`): "Khoản ... chưa thể chuyển cho bạn, vui lòng liên hệ bộ phận hỗ trợ".

## Chưa làm

- **VAT / hóa đơn cho phí nền tảng resale:** cần quyết định kế toán (thuế suất, phí đã gồm hay chưa gồm VAT, bên xuất/nhận hóa đơn). Không tự đặt chính sách thuế.
- Xử lý quỹ `UNCLAIMED_SELLER_FUNDS` (trả lại người bán, sung công) và mở lại payout đã từ chối (đã quyết định không mở lại trong hệ thống).
- Xử lý khi người bán không có tài khoản trong thời gian dài. Kênh hỗ trợ mà thông báo từ chối nhắc tới (liên hệ ở đâu) chưa được định nghĩa: link thông báo tạm trỏ `/tickets`.
- UI Admin duyệt/tạm giữ/từ chối và người bán nhập tài khoản: issue #200 (V-511, giao Vũ).
