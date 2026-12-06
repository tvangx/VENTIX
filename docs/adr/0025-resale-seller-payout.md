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

## Bổ sung (2026-12-06): xử lý quỹ chờ xử lý (`UNCLAIMED_SELLER_FUNDS`)

Quyết định của người giao việc: Admin có cả hai cách, trả lại người bán hoặc sung công; trả lại dùng tài khoản hiện tại của người bán. Mỗi payout `REJECTED` được xử lý đúng một lần (`unclaimed_resolution`).

- **Sung công:** `POST /v1/admin/resale-payouts/:id/unclaimed/forfeit {reason}` (bắt buộc lý do, audit `RESALE_UNCLAIMED_FORFEITED`): Nợ `UNCLAIMED_SELLER_FUNDS` / Có `PLATFORM_OTHER_INCOME` (tài khoản mới, thu nhập khác của sàn). Trạng thái cuối `FORFEITED`.
- **Trả lại, hai bước giống `approve`/`pay`:**
  1. `POST .../unclaimed/return` chụp **tài khoản hiện tại** của người bán (mã hóa lại theo payout) → `RETURN_APPROVED`; người bán chưa có tài khoản thì 409 `SELLER_ACCOUNT_REQUIRED` (khi đó vẫn có thể sung công). Chưa ghi sổ cái. Admin xem tài khoản qua `bank-details` (luôn audit).
  2. `POST .../unclaimed/return/pay {bank_reference, note?}` sau khi chuyển khoản thủ công → `RETURNED`: Nợ `UNCLAIMED_SELLER_FUNDS` / Có `PLATFORM_CASH` (kiểm tra đủ quỹ, mã giao dịch duy nhất toàn bảng `resale_payouts`, khóa quỹ sàn chung). Phát `ResalePayoutPaid` (không thêm hợp đồng mới) nên người bán nhận thông báo "đã nhận tiền, đã trừ phí".
- `FORFEITED` và hai bước trả lại loại trừ nhau; xử lý đồng thời chỉ một bên thắng (cập nhật có điều kiện theo `status`, `unclaimed_resolution`, `version`). Các thao tác `approve/hold/resume/reject/pay` cũ vẫn trả 409 trên payout `REJECTED`.
- `GET /v1/admin/resale-payouts?resolution=UNRESOLVED|RETURN_APPROVED|RETURNED|FORFEITED` để Admin tìm việc cần xử lý. Overview thêm `ledger.platform_other_income_vnd`. Người bán thấy `unclaimed_resolution` nhưng không thấy `resolution_note`.
- **Cần xác nhận về pháp lý/thuế:** khoản sung công ghi nhận là thu nhập khác của sàn; ảnh hưởng thuế (và điều khoản dịch vụ cho phép sung công) do kế toán/pháp lý quyết định, hệ thống chỉ cung cấp cơ chế có lý do và audit.

## Bổ sung (2026-12-06): thông báo khi tạm giữ

- Hợp đồng additive `ResalePayoutHeld` v1 (`resale.events`, key `listing_id`: `hold_id`, `payout_id`, `resale_order_id`, `listing_id`, `seller_id`, `amount_vnd`). Finance phát qua Outbox cùng transaction với `ON_HOLD`, đúng một lần cho mỗi lần tạm giữ. Cố ý không mang lý do.
- Một payout có thể bị giữ, tiếp tục, rồi giữ lại, nên mỗi lần có `hold_id` riêng và Notification khử trùng theo `hold_id` (không theo `payout_id`): mỗi lần giữ báo một thông báo, gửi lặp cùng sự kiện thì không báo thêm.
- Mẫu `resale-payout-held` (EMAIL + IN-APP): "Khoản ... đang được tạm giữ để kiểm tra. Nếu cần hỗ trợ, vui lòng liên hệ bộ phận hỗ trợ." Không hứa sẽ báo khi tiếp tục vì chưa có thông báo khi tiếp tục.
- **Thông báo khi tiếp tục:** hợp đồng additive `ResalePayoutResumed` v1 (`resume_id` riêng từng lần, như `hold_id`), phát cùng transaction với việc rời `ON_HOLD`, đúng một lần mỗi lần tiếp tục; mẫu `resale-payout-resumed` (EMAIL + IN-APP): "đã hết tạm giữ và đang được xử lý tiếp".

## Chưa làm

- **VAT / hóa đơn cho phí nền tảng resale:** cần quyết định kế toán (thuế suất, phí đã gồm hay chưa gồm VAT, bên xuất/nhận hóa đơn).
- Xử lý khi người bán không có tài khoản trong thời gian dài (hiện: sung công có lý do, hoặc để nguyên trong quỹ). Kênh hỗ trợ mà thông báo từ chối nhắc tới chưa được định nghĩa (link tạm `/tickets`).
- UI Admin duyệt/tạm giữ/từ chối/xử lý quỹ và người bán nhập tài khoản: issue #200 (V-511, giao Vũ).
