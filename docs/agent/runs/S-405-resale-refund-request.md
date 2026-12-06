# Run report — S-405 Resale phát ResaleRefundRequested

- **Ngày:** 2026-12-05 · **Nhánh:** `feat/resale-s405-refund-request` (xếp chồng: #176 hợp đồng → #177 Payment → PR này) · **Trạng thái:** Hoàn thành một phần; phụ thuộc #176 và #177 chưa merge.

## Đã làm

- Migration `20261205000200_resale_refunds`: bảng `resale_refunds` (unique `payment_id`, CHECK reason/status), thêm trạng thái đơn `REFUNDED`.
- `OrderHandler`: đơn vào `REFUND_REQUIRED` (thanh toán muộn → `LATE_PAYMENT`; listing không còn → `LISTING_UNAVAILABLE`) ghi `resale_refunds` và phát `ResaleRefundRequested` (key `listing_id`) cùng transaction. Thanh toán thứ hai cho đơn đã thanh toán không còn vào DLQ: hoàn riêng khoản đó (reason `LISTING_UNAVAILABLE`), escrow khoản đầu giữ `HELD`.
- Nhận `ResaleRefundCompleted`: kiểm khớp yêu cầu (đơn, số tiền), đóng yêu cầu; nếu là khoản của đơn `REFUND_REQUIRED` thì đơn → `REFUNDED`, escrow (nếu có) → `REFUNDED`. Trùng/đảo thứ tự an toàn.
- OpenAPI (status `REFUNDED`), README, ADR-0023, sequence.

## Quyết định / chưa làm

- `TRANSFER_FAILED` **chưa làm**: Ticket chưa có sự kiện chuyển quyền thất bại; hoàn tiền theo timeout có thể hoàn tiền trong khi vé vẫn sang người mua. Cần hợp đồng sự kiện thất bại từ Ticket.
- `ADMIN_DISPUTE`/`EVENT_CANCELLED` thuộc S-501.
- Thanh toán thứ hai dùng reason `LISTING_UNAVAILABLE` vì enum không có reason riêng (câu hỏi mở với Tuấn).
- Test cũ `purchase.int-spec` đổi kỳ vọng: thanh toán thứ hai từ `dead-lettered` thành `processed` (hành vi mới có chủ đích).

## Kiểm chứng

Xem bảng cuối.

| Lệnh                                                 | Kết quả                                                                              |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `pnpm --filter @ticketing/resale lint` / `typecheck` | pass / pass                                                                          |
| `... test`                                           | 2 suites, 9 tests pass                                                               |
| `... test:int`                                       | 7 suites, 40 tests pass (mới: `resale-refund.int-spec` 6, Kafka thật +1)             |
| `... test:conc`                                      | 4 suites, 10 tests pass (mới: 2, gồm 50 thanh toán trùng và 50 thanh toán khác nhau) |
| `pnpm format:check && pnpm build`                    | pass, 16/16                                                                          |
