# Run report — S-405 Payment xử lý ResaleRefundRequested

- **Ngày:** 2026-12-05 · **Nhánh:** `feat/payment-s405-resale-refund` (xếp chồng lên `feat/contracts-s405-resale-refund`, PR #176 chưa merge) · **Trạng thái:** Hoàn thành phần Payment; phụ thuộc #176.
- Người giao việc chọn xếp chồng trên #176. Nếu Tuấn đổi schema, chỉ cần chỉnh phần khớp hợp đồng.

## Đã làm

- `refundHandler` thêm nhánh `ResaleRefundRequested`: xác minh payment từ DB Payment (RESALE, SUCCEEDED, đúng `resale_order_id`, đúng số tiền), `PermanentError` nếu lệch; tạo refund `ON CONFLICT(payment_id) DO NOTHING` (không batch, `approved_by` null).
- `RefundRepository`: claim lấy thêm `purpose`; `finish` phát `ResaleRefundCompleted` (key `resale_order_id`) cho RESALE, giữ `RefundCompleted` cho ORDER; chỉ phát khi adapter SUCCEEDED, cùng transaction.
- Consumer `payment-refunds` subscribe thêm `resale.events`. README Payment, ADR-0023 cập nhật.

## Kiểm chứng (đã chạy thật)

| Lệnh                                                  | Kết quả                                                                                                               |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `pnpm --filter @ticketing/payment lint` / `typecheck` | pass / pass                                                                                                           |
| `... test`                                            | 4 suites, 46 tests pass                                                                                               |
| `... test:int`                                        | 8 suites, 49 tests pass (gồm 5 test mới `resale-refund.int-spec`, `payment-worker` Kafka thật vẫn pass với topic mới) |
| `... test:conc`                                       | 3 suites, 10 tests pass (gồm 1 test mới: 50 request trùng → 1 refund, 1 `ResaleRefundCompleted`)                      |

Chưa có test Kafka thật riêng cho `ResaleRefundRequested` end-to-end (chỉ Inbox + Outbox qua DB thật). `pnpm format:check` và `pnpm build` toàn repo pass (16/16).

## Chưa làm / rủi ro

- Phía Resale phát `ResaleRefundRequested` và nhận `ResaleRefundCompleted` (task kế tiếp).
- Refund lỗi/NEEDS_MANUAL chưa có sự kiện thất bại (câu hỏi mở 1 của ADR-0023).
- Chưa thử VNPay thật; refund resale với VNPAY dùng chung cờ `VNPAY_REFUND_ENABLED`.
- Cần 2 người đọc: handler xác minh tiền và nhánh phát sự kiện trong `finish`.
