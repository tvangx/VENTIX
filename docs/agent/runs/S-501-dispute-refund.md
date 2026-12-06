# Run report — S-501 khiếu nại hoàn tiền, sự kiện hủy, tín hiệu giải ngân

- **Ngày:** 2026-12-06 · **Nhánh:** `feat/resale-s501-dispute-refund-payout` · **Trạng thái:** Hoàn thành phần đã quyết định; chi trả thực tế cho người bán chưa làm (cần quyết định sản phẩm, xem ADR-0024).
- Người giao việc nhận quyền quyết định và yêu cầu làm tiếp; ba điểm treo được chốt theo phương án khuyến nghị (ADR-0024).

## Đã làm

- **Hợp đồng (additive):** `ResaleEscrowReleased` v1.
- **Resale:** quyết định `REFUND` của Admin; xử lý `EventCancelled` (hoàn tiền escrow còn giữ, cờ hủy lưu cả khi chưa biết sự kiện, thanh toán đến sau khi hủy bị hoàn); phát `ResaleEscrowReleased` từ job và ADMIN; `RefundRequester` dùng chung; migration `20261206000100` (`end_at` nullable, `decision` có `REFUND`); OpenAPI.
- **Ticket:** thu hồi vé của người mua khi nhận `ResaleRefundCompleted` cho đơn đã chuyển quyền (vé check-in hoặc đã bán tiếp giữ nguyên).
- Tài liệu: ADR-0024, ADR-0017, README ba nơi.

## Kiểm chứng

Xem bảng cuối.

## Chưa làm

- Chi trả thực tế cho người bán (tài khoản nhận tiền, phí nền tảng, sổ cái): cần quyết định sản phẩm.
- Cửa sổ đua nhỏ: escrow vừa được job giải ngân đúng lúc sự kiện hủy được xử lý thì không hoàn lại.

| Lệnh                                                                              | Kết quả         |
| --------------------------------------------------------------------------------- | --------------- |
| contracts test                                                                    | 47 pass (4 mới) |
| payment lint/typecheck, unit 46, int 49, conc 10                                  | pass            |
| ticket lint/typecheck, unit 35, int 107 (3 mới), conc 16                          | pass            |
| resale lint/typecheck, unit 9, int 57 (gồm 3 mới + 1 e2e Kafka thật mới), conc 12 | pass            |
| `pnpm format:check && pnpm build`                                                 | pass, 16/16     |

Chưa chạy lại `make verify-resale` trên compose với bản mới (container compose đang chạy bản trước).
