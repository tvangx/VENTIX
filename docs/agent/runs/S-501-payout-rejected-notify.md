# Run report — S-501 thông báo người bán khi payout bị từ chối

- **Ngày:** 2026-12-06 · **Nhánh:** `feat/resale-payout-rejected-notify` · **Trạng thái:** Hoàn thành.

## Đã làm

- **Hợp đồng additive:** `ResalePayoutRejected` v1 trên `resale.events` (không mang lý do, vì đó là ghi chú nội bộ của Admin; test khẳng định không có trường `reason`).
- **Finance:** `reject` phát sự kiện qua Outbox cùng transaction với `REJECTED`, key `listing_id`, đúng một lần (idempotent theo khóa như `reject`).
- **Notification:** xử lý `ResalePayoutRejected`, mẫu `resale-payout-rejected` (EMAIL + IN-APP), migration `20261206000600`, idempotent theo `payout_id`.
- Tài liệu: ADR-0025, README notification/contracts.

## Giả định / chưa làm

- Nội dung thông báo ("vui lòng liên hệ bộ phận hỗ trợ") là bản của tôi; kênh hỗ trợ chưa được định nghĩa nên link tạm là `/tickets`. Cần bạn duyệt câu chữ.
- Chưa thông báo khi tạm giữ (ghi chú nội bộ, có thể chỉ là kiểm tra tạm).
- Cần 2 người đọc: thay đổi `reject` đã có từ #203; lượt này chỉ thêm sự kiện.

## Kiểm chứng (đã chạy thật)

- `event-contracts` build + test 49 pass. `finance` lint/typecheck sạch, unit 24, `test:int` 55 (test reject nay kiểm tra sự kiện: 2 sự kiện cho 2 payout, đúng nội dung, không lộ lý do), `test:conc` 7. `notification` lint/typecheck sạch, unit 4, `test:int` 13 pass (2 suite, test thông báo từ chối mới).
- Không đổi API HTTP nên không sinh lại OpenAPI.
