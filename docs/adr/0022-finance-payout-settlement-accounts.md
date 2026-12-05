# ADR-0022: Tài khoản nhận tiền, đối soát quỹ sàn và luồng Payout trong finance-service

- **Trạng thái:** Đã chấp nhận (Tuấn duyệt ngày 2026-12-05, mở rộng ADR-0012 trong phạm vi T-406).
- **Ngày:** 2026-12-05
- **Liên quan:** ADR-0001, ADR-0005, ADR-0012; không thay đổi hợp đồng Kafka (`packages/event-contracts`) hay schema DB của service khác.

## Bối cảnh

Theo ADR-0012 (T-402), `finance-service` hạch toán doanh thu `SALE`/`REFUND` vào sổ cái bất biến với mô hình **sàn thu hộ tập trung** (một tài khoản merchant VNPay/Mock của nền tảng), nhưng chưa triển khai cấu hình tài khoản ngân hàng nhận tiền của Organizer, cấu hình tài khoản nhận quyết toán của Sàn (Admin), đối soát tiền từ cổng thanh toán về ngân hàng sàn, và luồng giải ngân (`payouts`).

Để bàn giao hợp đồng API đầy đủ cho giao diện Organizer/Admin (`apps/web`, Vũ phụ trách) mà không vi phạm ranh giới database-per-service hay phá vỡ các bất biến sổ cái của T-402, cần mở rộng `finance-service` theo mô hình kế toán kép đầy đủ.

## Quyết định

1. **Ranh giới dữ liệu:** Toàn bộ bảng tài khoản ngân hàng, đối soát quỹ sàn, payout và công nợ thu hồi nằm trong `finance_db`. Không chỉnh sửa `identity_db`, `event_db`, `payment_db` hay `packages/event-contracts`. `events_ref` mở rộng lưu `start_at`, `end_at`, `status` (`APPROVED`/`CANCELLED`), `cancelled_at` từ các trường đã có sẵn của `event.lifecycle`.
2. **Tài khoản ngân hàng nhận tiền (mã hóa PII):**
   - Organizer có 1 tài khoản mặc định (`event_id IS NULL`) và tùy chọn ghi đè tài khoản riêng cho từng sự kiện (`event_id IS NOT NULL`), bảo vệ bởi hai partial unique index trên `organizer_payout_accounts`.
   - Sàn (Admin) có 1 tài khoản ngân hàng nhận quyết toán đang hiệu lực (`platform_settlement_accounts`, partial unique `WHERE is_active = true`) kèm nhãn hiển thị cổng thu (không lưu `HashSecret`).
   - Số tài khoản ngân hàng mã hóa **AES-256-GCM** ở tầng ứng dụng với AAD gắn ngữ cảnh (scope, organizer/event/platform id, `key_id`) để hỗ trợ xoay khóa (`FINANCE_BANK_ENCRYPTION_KEYS`, `FINANCE_BANK_ACTIVE_KEY_ID`). Bắt buộc cấu hình ở `NODE_ENV=production`.
   - Các API danh sách/chi tiết chỉ trả số đã che (`****1234`). Riêng Admin xem số đầy đủ khi chuyển khoản đi qua endpoint tách biệt `GET /v1/admin/payouts/:id/bank-details` và luôn phát `AuditRecorded` (`PAYOUT_BANK_DETAILS_VIEWED`) qua Outbox.
   - Khi tạo payout, hệ thống snapshot thông tin ngân hàng (kể cả ciphertext số tài khoản) vào `payouts` để bất biến lịch sử ngay cả khi Organizer đổi tài khoản về sau.
3. **Công thức chia tiền & Phí nền tảng:**
   - Sàn giữ phần VAT (`VAT_PAYABLE_TICKET`, `VAT_PAYABLE_MERCH`) đã tách từ `gross = net + vat` (ADR-0012) và thu phí nền tảng theo `PLATFORM_FEE_RATE` (tỷ lệ 0–1, chính xác 4 chữ số thập phân, mặc định `0.05` = 5% trên `net`).
   - Với tổng `net` của đợt payout: `platform_fee = round_half_up(net * fee_bps / 10000)` bằng BigInt; `organizer_share = net - platform_fee`.
   - Phân bổ `platform_fee` và `organizer_share` xuống từng `revenue_record` trong `payout_items` theo thuật toán largest-remainder xác định để `sum(item.platform_fee) = payout.platform_fee` và `sum(item.organizer_share) = payout.organizer_share` chính xác đến từng đồng VND.
4. **Sổ cái kế toán kép mở rộng (giữ nguyên 100% hành vi SALE/REFUND của T-402):**
   - Giữ nguyên 5 bút toán `SALE` và 5 bút toán đảo `REFUND` trên `PROVIDER_RECEIVABLE`, `REVENUE_TICKET`, `REVENUE_MERCH`, `VAT_PAYABLE_TICKET`, `VAT_PAYABLE_MERCH`.
   - Bổ sung 4 tài khoản sổ cái: `PLATFORM_CASH`, `PLATFORM_FEE_REVENUE`, `ORGANIZER_PAYABLE`, `ORGANIZER_CLAWBACK`.
   - Bổ sung các loại giao dịch `ledger_transactions.kind`:
     - `PROVIDER_SETTLEMENT`: `Nợ PLATFORM_CASH / Có PROVIDER_RECEIVABLE` khi Admin ghi nhận tiền từ cổng thanh toán về tài khoản sàn (không vượt số dư `PROVIDER_RECEIVABLE`).
     - `PAYOUT_ACCRUAL` (khi `PENDING_APPROVAL` → `APPROVED`): `Nợ REVENUE_TICKET`, `Nợ REVENUE_MERCH` / `Có PLATFORM_FEE_REVENUE`, `Có ORGANIZER_PAYABLE`.
     - `PAYOUT_REVERSAL` (khi `APPROVED`/`ON_HOLD` → `CANCELLED`): bút toán đảo hoàn toàn `PAYOUT_ACCRUAL`.
     - `PAYOUT_DISBURSED` (khi `APPROVED` → `PAID`): `Nợ ORGANIZER_PAYABLE` / `Có ORGANIZER_CLAWBACK` (phần cấn trừ công nợ nếu có), `Có PLATFORM_CASH` (phần thực chuyển khoản; kiểm tra đủ số dư `PLATFORM_CASH`).
     - `CLAWBACK` (khi `RefundCompleted` đến sau khi đơn đã thuộc payout `PAID`): ngoài bút toán `REFUND` chuẩn, ghi thêm `Có REVENUE_TICKET`, `Có REVENUE_MERCH` / `Nợ PLATFORM_FEE_REVENUE`, `Nợ ORGANIZER_CLAWBACK` theo đúng số đã phân bổ trong `payout_items`, đồng thời tạo bản ghi `organizer_clawbacks`.
     - `CLAWBACK_SETTLED` (khi Admin ghi nhận Organizer chuyển trả công nợ trực tiếp): `Nợ PLATFORM_CASH / Có ORGANIZER_CLAWBACK`.
   - Toàn bộ giao dịch vẫn chịu kiểm tra cân đối `DEFERRABLE INITIALLY DEFERRED` và niêm phong `created_xid` của T-402.
5. **State machine Payout & Cơ chế chi trả:**
   - Trạng thái: `PENDING_APPROVAL` → `APPROVED` → `PAID`; nhánh phụ `PENDING_APPROVAL` → `REJECTED`; `PENDING_APPROVAL | APPROVED` → `ON_HOLD` → (`PENDING_APPROVAL | APPROVED` qua `release-hold` nếu chưa có đơn hoàn tiền và sự kiện chưa hủy, hoặc `CANCELLED`); `PENDING_APPROVAL | APPROVED` → `CANCELLED`.
   - Mỗi sự kiện chỉ có tối đa 1 payout đang mở (`PENDING_APPROVAL`, `APPROVED`, `ON_HOLD`) qua partial unique index `uq_payouts_active_event`.
   - Chuyển trạng thái bằng `UPDATE ... WHERE id=$1 AND status=$from AND version=$v`.
   - Chi trả hỗ trợ `MANUAL_BANK` (Admin nhập `bank_reference` duy nhất) và `DEMO_SIMULATED` (chỉ cho phép khi `NODE_ENV !== 'production'`).
   - Mọi lệnh POST thay đổi trạng thái bắt buộc header `Idempotency-Key`, lưu `finance_idempotency_keys(scope, key)` kèm hash yêu cầu, và phát `AuditRecorded` qua Outbox trong cùng transaction.
6. **Xử lý tranh chấp/hoàn tiền muộn & chống Deadlock:**
   - `EventCancelled` tự động đưa mọi payout đang ở `PENDING_APPROVAL`/`APPROVED` của sự kiện sang `ON_HOLD` (`EVENT_CANCELLED`).
   - `RefundCompleted` gặp `revenue_record` thuộc payout chưa chi (`PENDING_APPROVAL`/`APPROVED`) tự động đưa payout sang `ON_HOLD` (`ORDER_REFUNDED`) để Admin hủy và lập lại đợt payout mới; nếu thuộc payout đã `PAID` thì tạo `organizer_clawbacks` để tự động giữ chỗ cấn trừ FIFO ở đợt payout kế tiếp (trả lại nếu payout đó bị hủy/từ chối).
   - Thứ tự khóa advisory thống nhất toàn service: `idempotency` → `treasury(406,1)` → `organizer` → `event` → `order`, đảm bảo không vòng lặp khóa.

## Hệ quả

- `docs/api/finance.yaml`, `services/finance/openapi.json` và file sinh tự động `apps/web/src/lib/api/generated/finance.d.ts` có bổ sung additive; toàn bộ API cũ giữ nguyên tương thích ngược.
- Admin bắt buộc cấu hình tài khoản ngân hàng sàn và ghi nhận tiền về từ cổng (`PROVIDER_SETTLEMENT`) để `PLATFORM_CASH` đủ số dư trước khi bấm chi trả `PAID`.
- Chuyển khoản ngân hàng tự động qua API ngân hàng (Napass/VietQR/OpenBanking) và sự kiện Kafka `PayoutPaid` cho `notification-service` nằm ngoài phạm vi T-406, có thể gắn thêm sau mà không cần sửa lại sổ cái.
