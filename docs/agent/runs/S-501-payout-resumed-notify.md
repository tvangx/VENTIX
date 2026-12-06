# Run report — S-501 thông báo người bán khi payout hết tạm giữ

- **Ngày:** 2026-12-06 · **Nhánh:** `feat/resale-payout-resumed-notify` · **Trạng thái:** Hoàn thành.

## Đã làm

- Hợp đồng additive `ResalePayoutResumed` v1 (`resume_id` riêng từng lần).
- Finance `resume` phát sự kiện qua Outbox cùng transaction; resume bị 409 thì không phát.
- Notification: mẫu `resale-payout-resumed` (EMAIL + IN-APP), migration `20261206000900`, khử trùng theo `resume_id`.
- Tài liệu: ADR-0025, README notification/contracts. Đóng khoảng trống nêu ở run report tạm giữ (người bán biết bị giữ nhưng không biết khi hết giữ).

## Giả định

- Câu chữ ("đã hết tạm giữ và đang được xử lý tiếp") là bản của tôi; kênh hỗ trợ chưa định nghĩa (link tạm `/tickets`).

## Kiểm chứng (đã chạy thật)

- `event-contracts` build + test 51 pass. `finance` lint/typecheck sạch, unit 24, `test:int` 56 (test hold/resume nay kiểm tra 2 sự kiện `ResalePayoutResumed` với `resume_id` khác nhau), `test:conc` 7. `notification` lint/typecheck sạch, unit 4, `test:int` 15 pass (2 suite). Không đổi API HTTP nên không sinh lại OpenAPI; `pnpm format:check` sạch, `pnpm build` 16/16.
