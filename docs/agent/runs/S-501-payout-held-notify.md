# Run report — S-501 thông báo người bán khi payout bị tạm giữ

- **Ngày:** 2026-12-06 · **Nhánh:** `feat/resale-payout-held-notify` · **Trạng thái:** Hoàn thành.

## Đã làm

- **Hợp đồng additive:** `ResalePayoutHeld` v1 trên `resale.events` (có `hold_id` mỗi lần giữ, không có lý do; test khẳng định không có trường `reason`).
- **Finance:** `hold` phát sự kiện qua Outbox cùng transaction với `ON_HOLD`; phát lại cùng khóa idempotency không phát thêm; lần giữ bị 409 không phát.
- **Notification:** xử lý `ResalePayoutHeld`, mẫu `resale-payout-held` (EMAIL + IN-APP), migration `20261206000800`; khử trùng theo `hold_id` nên cùng payout bị giữ hai lần thì có hai thông báo.
- Tài liệu: ADR-0025, README notification/contracts.

## Giả định / chưa làm

- Câu chữ ("đang được tạm giữ để kiểm tra, liên hệ hỗ trợ nếu cần") là bản của tôi; kênh hỗ trợ chưa được định nghĩa (link tạm `/tickets`).
- Chưa thông báo khi tiếp tục (`resume`): để mở, nói nếu muốn thêm cho người bán biết khi hết giữ.
- Cần 2 người đọc: chỉ thêm sự kiện vào `hold` đã có.

## Kiểm chứng (đã chạy thật)

- `event-contracts` build + test 50 pass. `finance` lint/typecheck sạch, unit 24, `test:int` 56 (test hold nay kiểm tra 2 sự kiện `ResalePayoutHeld` với `hold_id` khác nhau, không lộ lý do), `test:conc` 7. `notification` lint/typecheck sạch, unit 4, `test:int` 14 pass (2 suite, test thông báo tạm giữ mới).
- Không đổi API HTTP nên không sinh lại OpenAPI. `pnpm format:check` sạch; `pnpm build` 16/16.
