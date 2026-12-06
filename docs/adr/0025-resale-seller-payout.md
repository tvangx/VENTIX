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
- **Không có "từ chối vĩnh viễn":** sau khi sàn đã giữ tiền thì từ chối cần chính sách kế toán (hoàn lại người mua? tịch thu? bút toán đảo `SELLER_PAYABLE`). Chưa chốt nên chỉ có tạm giữ; khiếu nại trước khi giải ngân vẫn đi qua luồng dispute của Resale (ADR-0024).
- **Hợp đồng mới (thêm, v1):** `ResalePayoutPaid` (`resale.events`, key `listing_id`: `payout_id`, `resale_order_id`, `listing_id`, `seller_id`, `amount_vnd`). Finance phát qua Outbox cùng transaction với trạng thái `PAID`, đúng một lần.
- **Thông báo người bán:** Notification consume `ResalePayoutPaid` (thêm `resale.events` vào worker), mẫu `resale-payout-paid` (EMAIL + IN-APP, link `/tickets`), idempotent theo `payout_id`.
- **Kiểm chứng:** `make verify-resale` có thêm luồng 1b (payout → tài khoản → tạm giữ → tiếp tục → duyệt → bank-details → chi trả → bút toán → `ResalePayoutPaid`), chạy cả finance thật trên compose. Chế độ `USE_RUNNING=1` cần `ADMIN_EMAIL/ADMIN_PASSWORD` và `FINANCE_BANK_*` trong `.env`, thiếu thì bước này được báo "BỎ QUA" chứ không âm thầm đạt.

## Chưa làm

- **VAT / hóa đơn cho phí nền tảng resale:** cần quyết định kế toán (thuế suất, phí đã gồm hay chưa gồm VAT, ai là bên xuất hóa đơn cho ai: sàn cho người bán hay cho người mua). Chưa có thì không tự đặt chính sách thuế.
- Từ chối vĩnh viễn payout (xem trên) và xử lý khi người bán không có tài khoản trong thời gian dài.
- UI Admin duyệt/tạm giữ và người bán nhập tài khoản: issue #200 (V-511, giao Vũ).
