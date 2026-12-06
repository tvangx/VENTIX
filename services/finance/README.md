# Finance service — T-402

Cổng 3009; chỉ dùng finance_db qua finance_user. Consume OrderConfirmed, RefundCompleted, lifecycle và AuditRecorded qua @ticketing/outbox-inbox. Không đọc DB service khác.

## Chạy local

```bash
make up && make verify
cp services/finance/.env.example services/finance/.env
# Điền INTERNAL_API_KEY giống event-service; không commit .env.
pnpm --filter @ticketing/finance exec prisma migrate deploy
pnpm --filter @ticketing/finance dev
```

Prisma CLI cần DATABASE_URL trong environment hoặc services/finance/.env. Migration tạo bằng migrate dev --create-only, sửa tay constraint/trigger. Dev role không có quyền tạo shadow database: tạo migration trong PostgreSQL Testcontainer riêng, không nâng quyền role local. Integration đã kiểm tra migration từ DB rỗng bằng finance_user và role runtime NOSUPERUSER. Không sửa migration đã áp dụng.

FINANCE_WORKERS_ENABLED=true bật consumer, Outbox relay, collector DLQ, prefetch và replay relay. Mặc định schema false để export OpenAPI/test không cần Kafka; .env.example đặt true cho chạy thực tế. Khi bật bắt buộc có INTERNAL_API_KEY (tối thiểu 16 ký tự). KAFKA_BROKERS, EVENT_SERVICE_URL, FINANCE_POLL_MS nằm trong env schema. Kafka phải có topic hợp đồng và .dlq tương ứng; script infra hiện có đã tạo đủ. Health, metrics, Swagger, JWT và lỗi problem+json theo template chung.

## Sổ cái và VAT

- Mỗi sale/refund có header duy nhất (order_id, kind) và nhóm entry cùng txn_id. DB CHECK chặn tiền âm, ghi đồng thời cả hai bên và account ngoài danh sách. Constraint trigger DEFERRABLE INITIALLY DEFERRED kiểm tra cân bằng và từ chối nhóm rỗng tại commit.
- Header giữ created_xid, được trigger gán từ pg_current_xact_id(). Chỉ transaction tạo header được thêm entry; sau commit không nối thêm entry vào nhóm cũ. Header có trigger chặn UPDATE/DELETE/TRUNCATE.
- ledger_entries và audit_logs thu hồi UPDATE/DELETE/TRUNCATE của finance_user, kèm trigger chặn sửa/xóa/truncate. Role owner/superuser có thể thay DDL; ứng dụng không chạy bằng superuser. Quyền DDL phải được quản trị riêng.
- VAT_RATE_TICKET=0.10, VAT_RATE_MERCH=0.10 là **giả định phát triển**, cần xác nhận với quy định thuế hiện hành trước khi dùng trong báo cáo thật. Đây không phải báo cáo thuế hoàn chỉnh.
- Rate là tỷ lệ 0–1, tối đa bốn chữ số thập phân. Tách thuế theo tổng từng category/order bằng BigInt: net = round_half_up(gross * 10000 / (10000 + rate_bps)), vat = gross - net. Luôn net + vat = gross. Ví dụ gross 110 VND, rate 0.10: net 100, VAT 10.
- Theo quyết định Tuấn, chỉ chấp nhận PRICES_INCLUDE_VAT=true; false fail-fast. OrderConfirmed mô tả tiền thực thu đã thanh toán, không cộng VAT lên số phải thu (ADR-0012).
- Refund dùng snapshot item, VAT và số tiền đã ghi tại sale; không tính lại bằng cấu hình hoặc seat map hiện tại. Ghi bút toán đảo, đặt reversed_at, trừ stats cùng transaction.
- Refund sai tổng hoặc khác payment: không đảo, ghi AuditRecorded cảnh báo qua Outbox. Refund đến trước confirm được giữ trong pending_refunds; đơn chưa từng confirm (ví dụ late payment) không tạo doanh thu và có thể còn pending để đối soát.

## Snapshot và thứ tự message

events_ref lấy tenant/title từ lifecycle snapshot có version. Event cũ không ghi đè snapshot mới; v1 EventUpdated thiếu title chỉ kiểm tra snapshot tồn tại, không đổi tenant/title. Event SEATED được worker prefetch API nội bộ /v1/internal/events/{eventId}/seat-classes phân trang, lưu mapping vào DB finance. Không sửa API/event contract. Chỉ đặt pricing_ready sau khi kiểm tra toàn bộ trang và snapshot version vẫn khớp. Thiếu snapshot/map: handler rollback cả Inbox và dữ liệu, retry rồi vào DLQ; ADMIN replay khi đủ dữ liệu.

Advisory lock theo order serialize confirm/refund giữa các topic. Inbox chặn cùng message_id; fingerprint order và unique header chặn business duplicate có message_id khác. Read-model, ledger và revenue thay đổi cùng transaction. Stats API đọc REPEATABLE READ cho tenant và cả hai bảng stats.

## API bàn giao

Xem [openapi.json](./openapi.json) hoặc [finance.yaml](../../docs/api/finance.yaml). Tiền VND và audit id bigint trả bằng **chuỗi số nguyên**, tránh mất chính xác ở dashboard.

| Endpoint                                      | Quyền                                            | Kết quả                                                                                                                 |
| --------------------------------------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| GET /v1/organizer/events/{id}/stats           | ORGANIZER đúng organizer_id trong JWT hoặc ADMIN | event_id, title, sales[], revenue[]                                                                                     |
| GET /v1/organizer/events/{id}/daily-sales     | như /stats                                       | event_id, time_zone, days[]: date (giờ VN), sold, revenue_vnd; không tính đơn đã hoàn tiền; chỉ ngày có đơn             |
| GET /v1/organizer/events/{id}/orders?limit=20 | như /stats                                       | event_id, orders[]: order_id, created_at, items[], total_vnd, refunded; mới nhất trước, limit 1–200, không có người mua |
| GET /v1/admin/audit                           | ADMIN                                            | items, next_cursor; cursor id tăng dần, limit 1–200, lọc action/resource_type                                           |
| GET /v1/admin/audit/verify                    | ADMIN                                            | ok, checked, first_broken_id?                                                                                           |
| GET /v1/admin/dlq                             | ADMIN                                            | items, next_cursor; cursor UUID, payload/key/headers base64                                                             |
| POST /v1/admin/dlq/{id}/replay                | ADMIN                                            | REPLAY_PENDING rồi REPLAYED; gọi lại cùng trạng thái                                                                    |
| POST /v1/admin/dlq/{id}/discard               | ADMIN                                            | DISCARDED; gọi lại an toàn                                                                                              |

`daily-sales` và `orders` đọc `revenue_records` (cùng snapshot REPEATABLE READ với kiểm tra tenant). Ngày theo `Asia/Ho_Chi_Minh` trên `created_at`; `daily-sales` chỉ tính dòng `TICKET` chưa bị đảo (`reversed_at`), `orders` gộp dòng `TICKET` và `MERCH` của một đơn, đơn đã hoàn tiền vẫn hiện với `refunded: true`. Index `(event_id, created_at DESC)` phục vụ hai truy vấn này.

POST replay/discard idempotent theo id dead letter. Không cho discard khi replay đã bắt đầu hoặc replay sau discard. Replay payload sai schema trả 409: sửa producer và phát event hợp lệ, không sửa raw evidence. Relay dùng dlq_replays như Outbox riêng trong DB, giữ nguyên từng byte payload/key/header và message_id; chỉ đánh dấu published sau Kafka ack. Crash giữa ack và commit có thể phát trùng, Inbox chặn. Không xóa Inbox để ép chạy lại nghiệp vụ đã hoàn tất.

Audit serialize bằng pg_advisory_xact_lock(402,1) trước sequence và đọc tip. JSON chuẩn hóa sắp xếp key đệ quy, giữ thứ tự array; hash gồm id, message_id, nghiệp vụ và created_at UTC mili giây. Verify đối chiếu cả cột SQL và record canonical. Genesis là 64 ký tự 0. Chưa có anchor ngoài DB: superuser có thể viết lại toàn chuỗi hoặc cắt đuôi mà nội bộ không chứng minh lịch sử ban đầu. Verify hiện quét toàn bộ chain.

## Kiểm chứng

```bash
pnpm --filter @ticketing/finance lint
pnpm --filter @ticketing/finance typecheck
pnpm --filter @ticketing/finance test
pnpm --filter @ticketing/finance test:int
pnpm --filter @ticketing/finance test:conc
pnpm --filter @ticketing/finance openapi:export
pnpm format:check && pnpm build
```

Docker test dùng image sẵn có postgres:16 và apache/kafka:3.8.0. Chạy tuần tự script có prisma generate trên Windows để tránh tranh chấp engine. Prefetch test dùng HTTP server giả theo hợp đồng; Kafka/PostgreSQL dùng Testcontainers thật. Metric finance_messages_total đếm handler trước commit (không dùng tính doanh thu), finance_worker_errors_total, metric Outbox và HTTP có sẵn. Log worker có request_id/trace_id, không log payload/token.

## Schema và giới hạn

Schema Prisma và migration là mô hình chi tiết finance. Không làm SSE [C], partial refund, hoàn tiền resale hoặc tự động chuyển khoản qua API ngân hàng (OpenBanking/VietQR). Frontend polling REST theo V-502. Xem [ADR-0012](../../docs/adr/0012-finance-ledger-vat-audit.md), [ADR-0022](../../docs/adr/0022-finance-payout-settlement-accounts.md), [run report T-402](../../docs/agent/runs/T-402.md) và [run report T-406](../../docs/agent/runs/T-406.md).

## T-406 — Tài khoản ngân hàng nhận tiền, đối soát quỹ sàn và luồng Payout

Bổ sung đầy đủ dòng tiền sau bán vé/merch theo [ADR-0022](../../docs/adr/0022-finance-payout-settlement-accounts.md) và [ERD T-406](../../docs/erd/finance-t406.md), giữ nguyên 100% hành vi `SALE`/`REFUND` của T-402 và không thay đổi `packages/event-contracts`.

### Biến môi trường mới

| Biến                           | Mặc định | Ý nghĩa                                                                                      |
| ------------------------------ | -------- | -------------------------------------------------------------------------------------------- |
| `PLATFORM_FEE_RATE`            | `0.05`   | Phí nền tảng tính trên `net` (tỷ lệ 0–1, tối đa 4 chữ số thập phân, làm tròn half-up BigInt) |
| `PAYOUT_HOLD_HOURS`            | `0`      | Số giờ giữ đối soát sau `events_ref.end_at` (dev `0`, production khuyến nghị `24`)           |
| `FINANCE_BANK_ENCRYPTION_KEYS` | —        | JSON `{ "<key_id>": "<base64-32-bytes>" }` mã hóa AES-256-GCM số tài khoản (bắt buộc ở prod) |
| `FINANCE_BANK_ACTIVE_KEY_ID`   | —        | Khóa active dùng để mã hóa bản ghi mới; khóa cũ vẫn giải mã được để xoay khóa                |

### Công thức chia tiền & sổ cái mở rộng

- Mỗi đơn: `gross = net + vat` (T-402). Sàn giữ `VAT_PAYABLE_*` và thu phí nền tảng `platform_fee = round_half_up(net * PLATFORM_FEE_RATE)`. Organizer nhận `organizer_share = net - platform_fee`.
- Phân bổ `platform_fee` xuống từng dòng `payout_items` theo thuật toán largest-remainder xác định (`sum(item_fee) = payout.platform_fee`, `item_fee + item_share = item_net`).
- Bút toán bổ sung (vẫn qua trigger cân đối `DEFERRABLE INITIALLY DEFERRED` và niêm phong `created_xid`):
  - `PROVIDER_SETTLEMENT`: `Nợ PLATFORM_CASH / Có PROVIDER_RECEIVABLE` (không vượt `PROVIDER_RECEIVABLE`).
  - `PAYOUT_ACCRUAL` (khi `APPROVED`): `Nợ REVENUE_TICKET, REVENUE_MERCH / Có PLATFORM_FEE_REVENUE, ORGANIZER_PAYABLE`.
  - `PAYOUT_REVERSAL` (khi `CANCELLED` sau khi đã duyệt): đảo hoàn toàn `PAYOUT_ACCRUAL`.
  - `PAYOUT_DISBURSED` (khi `PAID`): `Nợ ORGANIZER_PAYABLE / Có ORGANIZER_CLAWBACK` (nếu có cấn trừ), `Có PLATFORM_CASH` (kiểm tra đủ số dư `PLATFORM_CASH`).
  - `CLAWBACK` (khi `RefundCompleted` đến sau `PAID`): ngoài bút toán `REFUND` chuẩn, ghi `Nợ PLATFORM_FEE_REVENUE, ORGANIZER_CLAWBACK / Có REVENUE_*` và tạo `organizer_clawbacks` để tự cấn trừ FIFO kỳ sau.
  - `CLAWBACK_SETTLED` (khi Organizer chuyển trả tay): `Nợ PLATFORM_CASH / Có ORGANIZER_CLAWBACK`.
- `EventCancelled` và `RefundCompleted` đến khi payout đang `PENDING_APPROVAL`/`APPROVED` sẽ tự động chuyển payout sang `ON_HOLD` để chặn chi trả nhầm.

### API T-406 bàn giao (chi tiết trong [openapi.json](./openapi.json) và [finance.yaml](../../docs/api/finance.yaml))

- **Tài khoản ngân hàng Organizer (mặc định + ghi đè theo sự kiện):**
  - `GET /v1/organizer/payout-accounts` (ORGANIZER/ADMIN)
  - `PUT /v1/organizer/payout-accounts/default` (ORGANIZER)
  - `GET/PUT/DELETE /v1/organizer/events/{eventId}/payout-account` (ORGANIZER; GET cho cả ADMIN)
- **Payout & Clawback phía Organizer:**
  - `GET /v1/organizer/events/{eventId}/payout-summary` (ORGANIZER/ADMIN)
  - `POST /v1/organizer/events/{eventId}/payouts` (ORGANIZER, `Idempotency-Key`)
  - `GET /v1/organizer/payouts`, `GET /v1/organizer/payouts/{id}`, `GET /v1/organizer/clawbacks` (ORGANIZER)
- **Quỹ sàn, đối soát cổng thanh toán & quản trị Payout (ADMIN):**
  - `GET/PUT /v1/admin/finance/platform-account`
  - `GET /v1/admin/finance/overview`, `GET /v1/admin/finance/events`
  - `GET/POST /v1/admin/finance/settlements` (`Idempotency-Key`)
  - `GET /v1/admin/finance/clawbacks`, `POST /v1/admin/finance/clawbacks/{id}/settle` (`Idempotency-Key`)
  - `GET/POST /v1/admin/payouts`, `GET /v1/admin/payouts/{id}`, `GET /v1/admin/payouts/{id}/bank-details` (giải mã đầy đủ, ghi `AuditRecorded`)
  - `POST /v1/admin/payouts/{id}/{approve,reject,hold,release-hold,cancel,pay}` (`Idempotency-Key`; `DEMO_SIMULATED` bị cấm ở `production`)

## S-505 — Hóa đơn mock

`INVOICE_WORKER_ENABLED=true` bật worker độc lập, mặc định tắt. `IInvoiceAdapter` có duy nhất `MockAdapter`: không network, không secret, số `MOCK-<order UUID>` minh họa lần mua gốc, **không phải hóa đơn thuế/MISA**. Bật `FINANCE_WORKERS_ENABLED=true` để nhận đơn từ Kafka và relay audit; nếu chỉ bật invoice worker, nó xử lý snapshot đã có và audit nằm bền vững trong Outbox chờ relay.

Worker chỉ đọc `finance_orders`/`revenue_records` trong DB Finance đã commit bởi Inbox T-402. Một CTE tạo invoice và item snapshot cùng transaction. UUID invoice bằng UUID order: khóa chính chống lặp ngay cả 50 worker cùng materialize. Writer này bỏ qua order đã có bất kỳ invoice nào; không hỗ trợ writer khác tự tạo invoice cho cùng order. Trước khi thêm adapter/writer thật cần bổ sung hợp đồng và unique order_id bằng migration riêng đã được duyệt. Không sửa ledger/refund, không tính lại VAT hoặc đọc DB Booking/Ticket. `amount_vnd` là gross, `vat_rate` là snapshot; tiền giữ chuỗi bigint tới adapter.

| Trạng thái | Hành vi                                                                                               |
| ---------- | ----------------------------------------------------------------------------------------------------- |
| PENDING    | Chờ tới `updated_at` để thử (thời điểm tạo hoặc thời điểm retry tới hạn)                              |
| ISSUING    | Claim `FOR UPDATE SKIP LOCKED`; `retry_count` đếm số lần gọi kể cả lần đầu, `updated_at` là lúc claim |
| ISSUED     | Kết quả adapter và AuditRecorded `MOCK_INVOICE_ISSUED` ghi cùng transaction; trạng thái cuối          |
| FAILED     | Hết số lần thử, kể cả worker chết ở lần cuối; không tự reset                                          |

`version` chặn worker cũ ghi kết quả sau khi lease hết hạn/reclaim. Provider chạy ngoài transaction, có timeout/AbortSignal; adapter thật bắt buộc idempotent theo invoice UUID kể cả khi timeout nhưng provider đã thành công. Retry exponential + jitter có giới hạn; cấu hình `INVOICE_MAX_ATTEMPTS`, `INVOICE_TIMEOUT_MS`, `INVOICE_LEASE_MS` (lớn hơn timeout), `INVOICE_RETRY_BASE_MS`, `INVOICE_RETRY_MAX_MS`, `INVOICE_POLL_MS` đều validate. Không lưu/log thông báo lỗi thô từ provider. Metric `finance_invoice_attempts_total{outcome}` và log request_id/trace_id theo invoice UUID.

Không có API mới hoặc thay đổi schema. Kiểm tra trạng thái bằng DB Finance local và audit API ADMIN hiện có. Hóa đơn mock đại diện sale snapshot kể cả sale được refund sau đó; đây không phải chính sách hóa đơn điều chỉnh. MISA sandbox/thật, hóa đơn điều chỉnh và replay thủ công FAILED cần quyết định riêng, chưa triển khai. Xem [run report S-505](../../docs/agent/runs/S-505.md).

## Payout cho người bán resale (S-501, ADR-0025)

Finance consume `ResaleEscrowReleased` và tạo `resale_payouts` (`PENDING_APPROVAL`, phí `RESALE_PLATFORM_FEE_RATE` mặc định 5%). Người bán đăng ký tài khoản nhận tiền ở `PUT /v1/me/payout-account` (mã hóa, chỉ trả bản che) và xem khoản của mình ở `GET /v1/me/resale-payouts`. Admin toàn sàn: `GET /v1/admin/resale-payouts[/:id]`, `POST .../:id/approve`, `GET .../:id/bank-details` (giải mã, luôn audit), `POST .../:id/hold {reason}` / `POST .../:id/resume` (tạm giữ và tiếp tục, `ON_HOLD`), `POST .../:id/reject {reason}` (từ chối vĩnh viễn → `REJECTED`, tiền sang `UNCLAIMED_SELLER_FUNDS`, xóa snapshot tài khoản; người bán không thấy lý do), `POST .../:id/unclaimed/forfeit {reason}` (sung công tiền REJECTED → `PLATFORM_OTHER_INCOME`), `POST .../:id/unclaimed/return` (chụp tài khoản hiện tại của người bán) rồi `POST .../:id/unclaimed/return/pay {bank_reference}` (trả lại, báo người bán), `POST .../:id/pay {bank_reference}` sau khi chuyển khoản thủ công; khi `PAID` finance phát `ResalePayoutPaid` (Outbox) để Notification báo người bán. `FINANCE_BANK_ENCRYPTION_KEYS` + `FINANCE_BANK_ACTIVE_KEY_ID` rỗng nghĩa là chưa cấu hình (API tài khoản trả 503). Sổ cái: `RESALE_ACCRUAL` (Nợ PROVIDER_RECEIVABLE / Có SELLER_PAYABLE + PLATFORM_FEE_REVENUE) và `RESALE_PAYOUT_DISBURSED` (Nợ SELLER_PAYABLE / Có PLATFORM_CASH). `GET /v1/admin/finance/overview` có thêm `ledger.seller_payable_vnd`.
