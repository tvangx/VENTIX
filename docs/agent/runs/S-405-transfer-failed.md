# Run report — S-405 nối TRANSFER_FAILED

- **Ngày:** 2026-12-05 · **Nhánh:** `feat/transfer-failed` (xếp chồng: #176 → #177 → #178 → #179 → #181 → PR này) · **Trạng thái:** Hoàn thành; **CONTRACT CHANGE đề xuất** (`TicketTransferFailed`), chờ Tuấn duyệt cùng chuỗi PR.

## Đã làm

- **Hợp đồng đề xuất:** `TicketTransferFailed` v1 (`ticket.events`, key `ticket_id`; reason `TICKET_NOT_FOUND | BINDING_MISMATCH | FREEZE_NOT_ACTIVE | NOT_OWNER | TICKET_NOT_TRANSFERABLE`) + test hợp đồng.
- **Ticket:** migration `ticket_transfer_failures` (chỉ INSERT, unique `resale_order_id`); lỗi nghiệp vụ trong `transfer` giờ ghi nhận và phát `TicketTransferFailed` cùng transaction thay vì vào DLQ; đơn đã báo thất bại không bao giờ chuyển quyền (kể cả khi dữ liệu đổi sau đó). Lỗi toàn vẹn dữ liệu (tenant, xung đột khóa nghiệp vụ/trạng thái, mua chính mình) vẫn DLQ.
- **Resale:** `OrderHandler` nhận `TicketTransferFailed`: đơn PAID → `REFUND_REQUIRED` (`TRANSFER_FAILED`), đóng listing SOLD, ghi `resale_refunds` + phát `ResaleRefundRequested` (reason `TRANSFER_FAILED`) cùng transaction; escrow giữ HELD (job giải ngân chỉ nhận đơn COMPLETED) rồi REFUNDED khi nhận `ResaleRefundCompleted`. Đơn COMPLETED mà nhận thất bại, hoặc không khớp đơn → DLQ. Mở khiếu nại trên đơn đang hoàn tiền bị từ chối (409).
- Test: ticket int (+2 mới, 2 test cũ đổi kỳ vọng), worker Kafka thật của Ticket, resale int (+3), e2e 3 service qua Kafka thật (+1: vé bị thu hồi trước khi chuyển quyền → hoàn tiền Payment → REFUNDED).

## Test cũ đổi kỳ vọng (có chủ đích)

`transfer.int-spec` (Ticket): các ca "unknown listing/another seller/unknown ticket/other ticket's listing", "released freeze" và "ticket đã REVOKED" trước đây `dead-lettered`, nay `processed` + `TicketTransferFailed`; ca xung đột khóa nghiệp vụ, tenant, mua chính mình vẫn DLQ. `transfer-worker.int-spec` đổi mẫu "broken" sang tenant sai và thêm ca thất bại nghiệp vụ.

## Rủi ro / chưa làm

- Vé của người bán vẫn ở trạng thái hiện tại của Ticket: nếu vẫn FROZEN (binding/ticket hợp lệ nhưng lỗi khác) cần gỡ freeze bằng quy trình vận hành; chưa tự động unfreeze.
- Chưa có hoàn tiền khiếu nại (chờ chính sách vé sau hoàn tiền) và escrow sự kiện hủy.
- Cần 2 người đọc: nhánh `failTransfer`/chặn chuyển quyền sau thất bại (Ticket), `transferFailed` (Resale), migration append-only.

## Kiểm chứng

Xem bảng cuối.

| Lệnh                                            | Kết quả                                    |
| ----------------------------------------------- | ------------------------------------------ |
| `pnpm --filter @ticketing/event-contracts test` | 43 pass (7 mới)                            |
| ticket lint / typecheck                         | pass / pass                                |
| ticket `test` / `test:int` / `test:conc`        | 35 / 103 / 16 pass                         |
| resale lint / typecheck                         | pass / pass                                |
| resale `test` / `test:int` / `test:conc`        | 9 / 53 (gồm e2e Kafka 3 service) / 12 pass |
| `pnpm format:check && pnpm build`               | xem dưới                                   |
