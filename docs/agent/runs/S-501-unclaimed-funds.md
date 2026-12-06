# Run report — S-501 xử lý quỹ chờ xử lý (UNCLAIMED_SELLER_FUNDS)

- **Ngày:** 2026-12-06 · **Nhánh:** `feat/resale-unclaimed-funds` · **Trạng thái:** Hoàn thành backend.
- **Quyết định của người giao việc:** cả hai cách (trả lại người bán hoặc sung công), trả lại dùng tài khoản hiện tại của người bán; phần còn lại theo đề xuất của tôi.

## Đã làm

- Migration `20261206000700_resale_unclaimed_resolution`: kind `RESALE_UNCLAIMED_RETURNED/FORFEITED`, tài khoản `PLATFORM_OTHER_INCOME`, cột `unclaimed_resolution/resolved_by/resolved_at/resolution_note`, ràng buộc nhất quán (trả lại cần snapshot, trạng thái cuối cần người/thời gian, đã trả cần mã giao dịch, sung công cần lý do).
- Ba endpoint Admin: `unclaimed/forfeit`, `unclaimed/return`, `unclaimed/return/pay` (Idempotency-Key, cập nhật có điều kiện theo version, audit, advisory lock quỹ sàn khi chi tiền).
- Bút toán cân: sung công Nợ UNCLAIMED / Có PLATFORM_OTHER_INCOME; trả lại Nợ UNCLAIMED / Có PLATFORM_CASH. Trả lại phát `ResalePayoutPaid` để thông báo người bán (không thêm hợp đồng).
- Lọc `?resolution=`, overview `platform_other_income_vnd`, OpenAPI, `docs/api/finance.yaml`, kiểu web, ADR-0025, README finance.

## Giả định (cần bạn xác nhận khi review)

1. Sung công ghi vào tài khoản mới `PLATFORM_OTHER_INCOME`; cách hạch toán thuế do kế toán quyết định.
2. Trả lại dùng lại `ResalePayoutPaid` (không có hợp đồng mới), nội dung thông báo "đã nhận tiền, đã trừ phí" vẫn đúng.
3. Mã giao dịch ngân hàng của khoản trả lại dùng chung ràng buộc duy nhất với payout thường.
4. Không có endpoint hoàn tác một xử lý đã làm (cuối cùng).

- Cần 2 người đọc: ba endpoint tiền, ràng buộc migration, đua xử lý.

## Kiểm chứng (đã chạy thật)

- `finance` lint/typecheck sạch; unit 24 pass; `test:int` 56 pass (11 suite, gồm test xử lý quỹ mới); `test:conc` 7 pass (gồm đua sung công vs duyệt trả lại: đúng một bên thắng, đúng một bút toán).
- Web typecheck sạch sau khi sinh lại kiểu; `pnpm format:check` sạch; `pnpm build` 16/16.
