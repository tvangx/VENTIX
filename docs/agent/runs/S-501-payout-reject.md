# Run report — S-501 từ chối vĩnh viễn payout resale

- **Ngày:** 2026-12-06 · **Nhánh:** `feat/resale-payout-reject` · **Trạng thái:** Hoàn thành backend.
- **Quyết định của người giao việc** (qua câu hỏi gom một lần): tiền chuyển sang quỹ chờ xử lý (không đổi tiền cho ai); `REJECTED` là trạng thái cuối, không mở lại.

## Đã làm

- Migration `20261206000500_resale_payout_reject`: kind sổ cái `RESALE_PAYOUT_REJECTED`, tài khoản `UNCLAIMED_SELLER_FUNDS`, cột `reject_reason/rejected_by/rejected_at`, trạng thái `REJECTED`, ràng buộc nhất quán (lý do, người, thời gian bắt buộc chỉ khi REJECTED).
- `POST /v1/admin/resale-payouts/:id/reject {reason}`: cập nhật có điều kiện theo `status` + `version`, bút toán cân, xóa snapshot tài khoản và dữ liệu tạm giữ, audit `RESALE_PAYOUT_REJECTED`, idempotent theo khóa.
- `GET /v1/admin/finance/overview` thêm `ledger.unclaimed_seller_funds_vnd`.
- **Sửa lỗi lộ dữ liệu:** `GET /v1/me/resale-payouts` trước đây trả `hold_reason` (ghi chú nội bộ của Admin) cho người bán; nay ẩn `hold_reason`, `held_from`, `reject_reason`.
- OpenAPI, `docs/api/finance.yaml`, kiểu `apps/web`, ADR-0025, README finance.

## Giả định / chưa làm

- Không thông báo cho người bán khi bị từ chối (chưa có yêu cầu, nội dung cần thống nhất).
- Chưa có bút toán xử lý quỹ `UNCLAIMED_SELLER_FUNDS` (trả lại/sung công): chờ chính sách.
- Không thêm vào `verify-resale` vì luồng đó đã dùng payout cho bước chi trả; bao phủ bằng test int/conc.
- UI từ chối: Vũ (#200).
- Cần 2 người đọc: `reject` (tiền, xóa PII, bút toán), ràng buộc migration.

## Kiểm chứng (đã chạy thật)

- `finance` lint/typecheck sạch; unit 24 pass; `test:int` 55 pass (11 suite, gồm test reject mới); `test:conc` 7 pass (4 suite, gồm đua reject vs pay: một bên thắng, đúng một bút toán).
- Web typecheck sạch sau khi sinh lại kiểu; web test 348 pass (41 file); `pnpm build` 16/16; `pnpm format:check` sạch.
- Không chạy: `make verify-resale` (luồng không đổi), `USE_RUNNING`.
