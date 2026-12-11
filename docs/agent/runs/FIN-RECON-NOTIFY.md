# Run report — Finance: đối soát quỹ sàn, chênh lệch, payout resale, thông báo organizer

- **Ngày:** 2026-12-11 · **Agent/IDE:** Claude Code · **Nhánh:** `claude/feat-be-finance-recon-notify-9e2f5d` · **PR:** xem cuối báo cáo
- **Trạng thái:** Hoàn thành (xem mục 5 cho phần chưa chạy)

## 1. Kiểm tra điều kiện

- Task giao từ session điều phối (không có ID T-xxx); chủ dự án cho phép tự quyết chính sách và CONTRACT CHANGE additive.
- Giả định: gán cổng qua `PaymentSucceeded` (OrderConfirmed không mang provider); người nhận thông báo organizer là `requested_by`; `organizer_name` bỏ qua vì hợp đồng event không có.

## 2. Kế hoạch

- Sửa: treasury.service, ledger.helper, finance.handler, payouts.service, resale-payouts.service/controller/dto, payout-treasury dto/controller, migration, event-contracts, notification handler/worker/migration.
- Test: treasury-reconciliation.int-spec (mới), mở rộng resale-payout/payout-treasury/notifications int-spec, contracts test.
- Rủi ro: `OrderConfirmed` giờ chờ `PaymentSucceeded` (thử lại); chạm `packages/event-contracts` (additive).

## 3. Đã làm

Xem [ADR-0030](../../adr/0030-finance-reconciliation-fee-discrepancies.md).

## 4. Quyết định

| Quyết định                                                         | Lý do                                                  | Tác động                                              |
| ------------------------------------------------------------------ | ------------------------------------------------------ | ----------------------------------------------------- |
| Dòng cũ `provider NULL` bù cho đối soát mọi cổng khi cổng đó thiếu | Không thể suy cổng cho dữ liệu cũ; tránh khoá quỹ demo | Chỉ phần cũ; dữ liệu mới luôn đúng cổng               |
| Sự kiện organizer đi `payment.events`                              | Không thêm topic/hạ tầng                               | Notification subscribe thêm topic                     |
| OrderConfirmed thiếu cổng → thử lại                                | Không ghi sai cổng                                     | Nếu `PaymentSucceeded` mất, đơn vào DLQ (replay được) |

## 5. Kiểm chứng

Điền ở cuối (kết quả thật).

## 6. Tự review

- [x] Atomic: cập nhật có điều kiện giữ nguyên; đối soát khoá advisory (406,1) - [x] Idempotency (payment_providers ON CONFLICT, discrepancy dedupe_key, transition_id) - [x] Outbox/Inbox - [x] Không lộ PII/lý do/tài khoản trong sự kiện - [x] Không thêm env

## 7. Tài liệu

ADR-0030, README event-contracts, OpenAPI finance, `apps/web/src/lib/api/generated/finance.d.ts`.

## 8. Hợp đồng

**CONTRACT CHANGE (additive):** `ResalePayoutAccountRequired`, `OrganizerPayoutStatusChanged`, `OrganizerClawbackCreated`; OpenAPI finance: `fee_amount_vnd` (request/response settlement), `event_title` (PayoutResponse), `GET /v1/admin/finance/discrepancies`, overview thêm trường. Thư viện mới: không.

## 9. FE cần làm tiếp

Form đối soát nhập `fee_amount_vnd` + hiển thị phí/cổng trong lịch sử và overview; trang chênh lệch dùng `/v1/admin/finance/discrepancies`; danh sách payout admin hiển thị `event_title`.

## 5. Kiểm chứng (kết quả thật, Node v26 thay vì 20)

| Lệnh                                                   | Kết quả                                                                                                                                                                                                     |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@ticketing/event-contracts test`                      | 60 pass (7 file)                                                                                                                                                                                            |
| `@ticketing/finance lint` / `typecheck`                | sạch                                                                                                                                                                                                        |
| `@ticketing/finance test`                              | 24 pass                                                                                                                                                                                                     |
| `@ticketing/finance test:int`                          | 12 suite, 63 pass (Testcontainers + Kafka)                                                                                                                                                                  |
| `@ticketing/finance test:conc`                         | 4 suite, 7 pass                                                                                                                                                                                             |
| `@ticketing/notification lint/typecheck/test/test:int` | sạch; 4 + 17 pass                                                                                                                                                                                           |
| `pnpm --filter @ticketing/web gen:api`                 | tạo lại finance.d.ts; web build xanh (đã vá fixture mock cho trường mới); spec payouts.spec.tsx không chạy được trên Node 26 (`window.localStorage` undefined trong app-harness), cần chạy lại trên Node 20 |
| `pnpm format:check && pnpm build`                      | xanh (17 task)                                                                                                                                                                                              |

Chưa chạy: `make verify`/`verify-resale` trên compose; test:int sau lần sửa helper cuối chỉ chạy lại 3 suite (treasury-reconciliation, payout-treasury, ledger).
