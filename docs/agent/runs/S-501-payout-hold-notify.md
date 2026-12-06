# Run report — S-501 payout: tạm giữ, thông báo, kiểm chứng compose

- **Ngày:** 2026-12-06 · **Nhánh:** `feat/resale-payout-hold-notify` · **Trạng thái:** Hoàn thành phần backend; UI giao Vũ (issue #200); VAT/hóa đơn chờ quyết định kế toán.
- **Yêu cầu của người giao việc:** "Trừ phần UI thì raise cho Vũ, còn lại làm nốt đi rồi tôi review 1 thể".

## Đã làm

- **Finance:** `POST /v1/admin/resale-payouts/:id/hold {reason}` và `/resume`; trạng thái `ON_HOLD` (nhớ `held_from`), migration `20261206000300_resale_payout_hold` (cột hold, CHECK trạng thái, ràng buộc nhất quán). Không có "từ chối vĩnh viễn" vì cần chính sách kế toán (ADR-0025).
- **Hợp đồng additive:** `ResalePayoutPaid` v1 trên `resale.events`; finance phát qua Outbox cùng transaction với `PAID`, đúng một lần.
- **Notification:** consume `resale.events`, mẫu `resale-payout-paid` (EMAIL + IN-APP), idempotent theo `payout_id`; migration `20261206000400`.
- **`make verify-resale`:** luồng 1b chạy finance thật (đăng ký tài khoản → tạm giữ → tiếp tục → duyệt → bank-details → cấp tiền quỹ sàn bằng đối soát → chi trả → bút toán → `ResalePayoutPaid`).
- **Compose/env:** `FINANCE_BANK_ENCRYPTION_KEYS`/`FINANCE_BANK_ACTIVE_KEY_ID` truyền qua compose; env schema finance coi chuỗi rỗng là chưa cấu hình (compose truyền `""` khi chưa đặt biến, trước đó sẽ làm finance không khởi động).
- OpenAPI, `docs/api/finance.yaml`, kiểu `apps/web` sinh lại; ADR-0025, README finance/notification/contracts.
- Issue #200 (V-511) giao RaynNg cho toàn bộ UI.

## Giả định / quyết định tôi tự chọn (cần bạn xác nhận khi review)

1. Chỉ có tạm giữ, không từ chối vĩnh viễn (cần chính sách hoàn người mua hay tịch thu, bút toán đảo).
2. Thông báo người bán chỉ khi `PAID`, không báo khi tạm giữ (tránh lộ lý do nội bộ).
3. Bước finance trong `USE_RUNNING=1` tự BỎ QUA (có thông báo rõ) nếu thiếu `ADMIN_EMAIL/ADMIN_PASSWORD` hoặc finance chưa ready.

## Chưa làm

- **VAT/hóa đơn cho phí nền tảng resale:** cần quyết định: thuế suất, phí đã gồm VAT hay chưa, bên xuất hóa đơn và bên nhận. Không tự đặt chính sách thuế.
- UI (Vũ, #200). Review 2 người cho mã tiền/escrow/PII (hold/resume, `pay`, mã hóa tài khoản).
- Chạy `make up` đầy đủ + `USE_RUNNING=1 make verify-resale` trên máy người dùng với `FINANCE_BANK_*` và admin trong `.env` (sandbox đã chạy chế độ local).

## Kiểm chứng (đã chạy thật)

- `event-contracts` test: 48 pass. `finance` lint/typecheck sạch, unit 24 pass, `test:int` 54 pass (11 suite), `test:conc` 7 pass (4 suite). `notification` lint/typecheck sạch, unit 4 pass, `test:int` 11 pass (2 suite). Web typecheck sạch, web test 300 pass (30 file).
- `make verify-resale` (chế độ local, ticket/resale/payment/finance bản build trên compose infra thật): **29/29 đạt**, gồm luồng 1b.
- `pnpm format:check` sạch; `pnpm build` 16/16 thành công.
- Không chạy: `USE_RUNNING=1` (container compose dev dùng image cũ chưa có migration/khóa FINANCE_BANK_*), `make up` đầy đủ.
