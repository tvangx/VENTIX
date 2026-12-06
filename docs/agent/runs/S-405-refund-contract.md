# Run report — S-405 đề xuất hợp đồng hoàn tiền resale (#82)

- **Ngày:** 2026-12-05 · **Nhánh:** `feat/contracts-s405-resale-refund` · **Trạng thái:** Hoàn thành phần đề xuất; chờ Tuấn duyệt. Chưa làm phần phát yêu cầu (chờ hợp đồng được duyệt).
- Lý do: #82 đóng "chốt" nhưng source chưa có hợp đồng; sửa `packages/event-contracts` thuộc Tuấn nên gửi dưới dạng PR đề xuất `CONTRACT CHANGE`.

## Nội dung

- `ResaleRefundRequested` v1 (`resale.events`, key `listing_id`) và `ResaleRefundCompleted` v1 (`payment.events`, key `resale_order_id`), đăng ký trong `eventSchemas`/`topicOf`.
- Lệch so với #82: dùng sự kiện mới thay vì `RefundCompleted` v2 để không đổi kiểu cho booking/ticket/finance/payment (xem ADR-0023). Thêm reason `LISTING_UNAVAILABLE` cho nhánh đang có ở resale.
- Chưa có consumer/producer nào dùng hai sự kiện này nên merge không đổi hành vi.

## Kiểm chứng (đã chạy thật)

| Lệnh                                            | Kết quả                           |
| ----------------------------------------------- | --------------------------------- |
| `pnpm --filter @ticketing/event-contracts test` | 4 file, 36 test pass (3 test mới) |
| `pnpm --filter @ticketing/event-contracts lint` | pass                              |
| `pnpm format:check`                             | pass                              |
| `pnpm build` (toàn repo)                        | 16/16 task pass                   |

## Việc cần Tuấn làm

Duyệt/sửa schema và trả lời 3 câu hỏi mở trong ADR-0023 (refund lỗi cần sự kiện thất bại không; giữ `LISTING_UNAVAILABLE`; ai làm phần Payment). Sau đó: Payment xử lý yêu cầu, rồi task resale phát yêu cầu từ đơn `REFUND_REQUIRED`.
