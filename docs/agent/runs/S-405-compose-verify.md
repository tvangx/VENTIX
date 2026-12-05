# Run report — make verify + chạy thật trên docker compose (chuỗi PR S-405/S-501)

- **Ngày:** 2026-12-05 · **Nhánh:** `fix/resale-prisma-index-map` (xếp chồng trên #191) · **Trạng thái:** Hoàn thành; phát hiện và sửa 1 lỗi lệch schema Prisma.

## Đã chạy (thật)

1. `make up-infra` (Postgres 16, Redis, Kafka, MinIO, Mailpit, Kong từ `infra/compose`) rồi `make verify`: **TẤT CẢ OK, 26 mục**. Lần verify đầu có 4 topic báo thiếu vì `kafka-init` còn đang tạo (chạy đua); chờ nó `exited 0` rồi verify lại thì OK.
2. `prisma migrate deploy` đúng như bước `dev-migrate` trong compose, bằng role riêng của từng service: payment (3 migration), ticket (10), resale (6) áp dụng thành công từ DB rỗng. Trước đây test chỉ chạy SQL thô, đây là lần đầu qua Prisma.
3. `prisma migrate diff` DB ↔ `schema.prisma`: ticket sạch; **resale lệch 1 chỗ**: index `ix_resale_order_buyer` (migration) khác tên Prisma mặc định. Đã sửa bằng `map: "ix_resale_order_buyer"` trong schema; diff sau sửa rỗng.
4. Ba service (bản build `dist`) chạy trên máy, trỏ vào Postgres/Kafka compose, workers bật, mỗi service đúng role DB riêng. Script điều khiển qua HTTP + Kafka compose (JWT RS256 thật, không bơm tay sự kiện của Resale/Payment/Ticket; chỉ `OrderConfirmed` của Booking và `EventApproved` v2 của Event do script gửi):
   - Luồng 1: phát hành vé từ `OrderConfirmed` → niêm yết (freeze qua HTTP) → mua → thanh toán MOCK (IPN trùng) → escrow HELD → Ticket chuyển quyền (secret_version 2, người bán mất QR, người mua có QR) → đơn COMPLETED → sự kiện kết thúc >24 giờ → escrow RELEASED.
   - Luồng 2: đơn hết hạn rồi mới trả → `ResaleRefundRequested` → Payment hoàn tiền → đơn REFUNDED, vé vẫn của người bán.
   - Luồng 3: vé bị thu hồi trước khi chuyển quyền → `TicketTransferFailed` → hoàn tiền `TRANSFER_FAILED` → escrow REFUNDED.
   - **16/16 kiểm tra pass** (chạy 2 lần), không Outbox nào kẹt chưa publish ở 3 DB, không tin nhắn nào vào DLQ khi dùng đúng `EventApproved` v2.

## Ghi chú

- Lần chạy đầu script gửi `EventApproved` v1: Payment đưa vào `event.lifecycle.dlq` ("Refund lifecycle requires v2") đúng theo thiết kế; Event service thật phát v2.
- Chưa chạy trong container: `make up` (build image dev 9 service + 2 frontend + observability) và đi qua Kong `:8000`. Build image chạy `pnpm install` trong container; môi trường này giới hạn mạng cho tiến trình trong container nên không thử. Ba service chạy trực tiếp trên máy thay thế. Chưa có Booking/Event/Identity/Finance thật trong luồng; Payment dùng MOCK.
- Script điều khiển không commit (đặt ở scratchpad); nếu muốn thành `scripts/verify-resale-flow.*` thì cần giao.

## Cập nhật: script đã commit

Script điều khiển được đưa vào repo: `scripts/verify-resale-flow.sh` (+ `.mjs`), chạy bằng `make verify-resale`. Yêu cầu: `make up-infra && make verify` và `pnpm build`. Script kiểm tra hạ tầng/cổng, chạy `prisma migrate deploy` bằng role riêng (bỏ qua bằng `SKIP_MIGRATE=1`), dựng ba service từ bản build, chạy 16 kiểm tra của ba luồng rồi dọn tiến trình (log giữ lại khi lỗi, hoặc khi `KEEP_LOGS=1`). Đã chạy thật: 16/16 đạt, không còn tiến trình sót; đường lỗi (thiếu hạ tầng, cổng bận) thoát mã 2 với hướng dẫn.
