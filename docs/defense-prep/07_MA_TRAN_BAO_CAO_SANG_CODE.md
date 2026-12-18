# 07 — Ma trận báo cáo → code

> Ký hiệu: ✅ khớp · ⚠️ khớp một phần hoặc có điều kiện · ❌ khác code · — không áp dụng hoặc chưa làm (báo cáo đã thừa nhận).
> Mỗi dòng ⚠️/❌ có chi tiết trong [08](08_CHENH_LECH_BAO_CAO_VS_CODE.md) (cột "08#").
> Đường dẫn rút gọn: `bk/` = `services/booking/src/`, `pay/` = `services/payment/src/`, `fin/` = `services/finance/src/`, `ai/` = `services/ai/src/`, `ob/` = `packages/outbox-inbox/src/`.

## A. Chương 1 — Tổng quan và công nghệ

| Mục báo cáo                   | Khẳng định                         | Code                                                                                 |                      | 08# |
| ----------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------ | -------------------- | --- |
| Bảng 1.1 (PDF 22)             | Ventix có combo vé + vật phẩm      | Booking CHECK loại combo; vé và vật phẩm chỉ được mua chung trong một đơn            | ⚠️                   | 12  |
| Bảng 1.3 (tr. 9)              | Thuế suất vé và vật phẩm khác nhau | `services/finance/.env.example:7-8` đều 0,10                                         | ⚠️                   | 28  |
| 1.3.2 Little (1.1) (tr. 11)   | Phòng chờ cấp quyền theo tốc độ    | `bk/queue/sale-phase.ts:3-8` (`admit_rate`), `admission-worker.service.ts:29-49`     | ✅                   |     |
| Bảng 1.5                      | Microservices vs nguyên khối       | 10 service, database-per-service (`infra/postgres/init/01-create-databases.sh:6-29`) | ✅                   |     |
| Bảng 1.6 / 1.3.3 (tr. 12)     | Saga có điều phối                  | `bk/orders/order-saga.ts` điều phối trạng thái; giao tiếp bằng sự kiện (lai)         | ✅                   |     |
| H1.2                          | Phòng thủ 6 lớp                    | [06](06_BIEU_DO_ANH_XA_CODE.md)                                                      | ✅                   |     |
| H1.3                          | Outbox → payment.events → 4 group  | `ob/outbox-service.ts:18-38`, `outbox-relay.ts:89-167`                               | ✅                   |     |
| 1.3.5 (1.4)–(1.9) (PDF 33–34) | Gợi ý lai                          | `ai/modules/recommend/scoring.ts`, `text.ts`                                         | ✅                   |     |
| 1.3.5                         | Loại sự kiện hết đợt bán…          | Không loại sự kiện **hết vé**                                                        | ⚠️                   | 30  |
| 1.3.6 (1.10) (PDF 35–36)      | RAG, RRF k=60, ngưỡng 0,6/0,5      | `ai/modules/kb/rrf.ts:5`, `ai/config/env.schema.ts:73-74`                            | ✅                   |     |
| 1.3.6                         | Kho có 24 tài liệu                 | Code có 12 chính sách + 12 FAQ; **eval đo trên 17**                                  | ⚠️                   | 11  |
| 1.3.7 / H1.6                  | 3 trụ cột, phiên bản image         | `infra/compose/docker-compose.dev-apps.yml:353-403`                                  | ✅                   |     |
| 1.4.1 (tr. 19–20)             | Kong DB-less, rate limit           | `infra/kong/kong.yml`                                                                | ✅ (`policy: local`) | 26  |
| 1.4.2 / Bảng 1.8 (tr. 20–21)  | Redis giữ ghế 10 phút, nguyên tử   | `bk/seat-hold/lua/hold_seats.lua`                                                    | ✅                   |     |
| Bảng 1.8                      | Redis **giới hạn số vé mỗi người** | Chỉ giới hạn ghế **đang giữ** (6); GA không giới hạn                                 | ❌                   | 1   |
| H1.7                          | Tranh A-06                         | `hold_seats.lua:24-29, 44-53`                                                        | ✅                   |     |
| 1.4.3 (tr. 21)                | Kafka KRaft, outbox/inbox          | `infra/compose/docker-compose.yml:87-121`; `infra/kafka/create-topics.sh`            | ✅ (RF=1)            | 24  |

## B. Chương 2 — Yêu cầu

| Mục                        | Khẳng định                                             | Code                                                                                                                         |               | 08# |
| -------------------------- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- | ------------- | --- |
| Bảng 2.3 (tr. 25)          | p95 < 300 ms với 10.000 người dùng đồng thời; 5xx < 1% | `docs/test-reports/s1-baseline.md`: "Chưa nghiệm thu G1"; 5.000 VU p95 = 3.261 ms                                            | ❌ chưa đạt   | 7   |
| Bảng 2.3                   | Không bán trùng                                        | `uq_seat_active`; test conc 100 người/1 ghế (`services/booking/test/concurrency/seat-hold.conc-spec.ts:12`); k6 oversell = 0 | ✅            |     |
| Bảng 2.4                   | "Danh sách ca sử dụng và **mức ưu tiên**"              | Bảng không có cột ưu tiên                                                                                                    | Lỗi trình bày |     |
| Bảng 2.5 UC-07             | Phòng chờ, giữ ghế                                     | [10](10_REDIS_PHONG_CHO_GIU_GHE.md)                                                                                          | ✅            |     |
| Bảng 2.6 UC-08             | Thanh toán                                             | [14](14_PAYMENT_VNPAY.md)                                                                                                    | ✅            |     |
| Bảng 2.9 UC-06, 2.10 UC-16 | Tìm kiếm NNTN, trợ lý                                  | [19](19_AI_RAG_VA_TIM_KIEM_NNTN.md)                                                                                          | ✅            |     |

## C. Chương 2 — Thiết kế

| Mục                            | Khẳng định                                                                                  | Code                                                                                                                                                                  |                         | 08#  |
| ------------------------------ | ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- | ---- |
| H2.14                          | holdId, SADD tách khỏi Lua                                                                  | Theo userId, mọi thứ trong Lua                                                                                                                                        | ❌                      | 18   |
| H2.15                          | payment tạo payment sau StockReserved; ticket nghe PaymentSucceeded; PaymentFailed → FAILED | payable khi OrderAwaitingPayment; OrderConfirmed; inbox-only                                                                                                          | ❌                      | 8, 9 |
| H2.20                          | outbox (aggregate_*), processed_events(event_id), price_table                               | `topic/message_key`, `message_id`, `ticket_classes`; thiếu 3 bảng                                                                                                     | ❌                      | 27   |
| Bảng 2.12 (tr. 45)             | Ánh xạ service ↔ DB                                                                         | [03](03_BAN_DO_HE_THONG.md)                                                                                                                                           | ✅                      |      |
| Bảng 2.13 orders               | Cột tiền, idempotency_key, version                                                          | `services/booking/prisma/migrations/20261028152531_booking_schema/migration.sql:5-20`; `uq_orders_idempotency_key` `:124`                                             | ✅                      |      |
| Bảng 2.14 seat_allocations     | state HELD/SOLD/RELEASED                                                                    | `:36-47, 151-155`                                                                                                                                                     | ✅                      |      |
| Bảng 2.15 payment_transactions | `raw_payload` = "Nội dung IPN nguyên văn"                                                   | `pay/modules/payments/payment.repository.ts:131-149` chỉ lưu `{response, succeeded, provider_txn_id}`; `signature_valid` luôn true                                    | ❌                      | 4    |
| Bảng 2.19 (tr. 48)             | Unique (event, seat) khi HELD/SOLD                                                          | `uq_seat_active`                                                                                                                                                      | ✅                      |      |
| Bảng 2.19                      | orders unique idempotency_key                                                               | `uq_orders_idempotency_key`                                                                                                                                           | ✅                      |      |
| Bảng 2.19                      | payment_transactions unique provider_txn_id                                                 | `services/payment/prisma/migrations/20261106151305_payment_adapters/migration.sql:131`; thêm `uq_payments_active(purpose, ref_id) WHERE PENDING/SUCCEEDED` `:146-147` | ✅                      |      |
| Bảng 2.19                      | audit_logs chỉ ghi thêm, hash chain                                                         | Finance migration `:275-289`; `fin/modules/audit/audit.service.ts:26-72`                                                                                              | ✅ (không neo ra ngoài) | 25   |
| Bảng 2.19                      | processed_events PK(message_id, consumer)                                                   | Khớp (khác H2.20)                                                                                                                                                     | ✅                      | 27   |
| Bảng 2.19                      | listings unique ticket_id khi ACTIVE (Sơn)                                                  | `uq_listing_active_ticket`                                                                                                                                            | ✅                      |      |
| H2.22                          | Kiến trúc 4 tầng                                                                            | ✅                                                                                                                                                                    | ✅                      |      |
| H2.24 / 2.6.3 (tr. 53)         | 4 postgres_exporter; quan sát                                                               | `infra/compose/docker-compose.obs.yml:169-195`; 4 service không được scrape; không có alert                                                                           | ⚠️                      | 6    |
| 2.6.1 (tr. 50)                 | Triển khai                                                                                  | dev 1 cụm PG; prod 5 cụm (`docker-compose.prod.yml:31-92`)                                                                                                            | ✅                      |      |

## D. Chương 3 — Cài đặt

| Mục                      | Khẳng định                                                    | Code                                                                                                                 |               | 08# |
| ------------------------ | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------- | --- |
| 3.2.1 (tr. 56)           | Mặc định tối đa **4 ghế**                                     | `HOLD_MAX_SEATS=6` (`bk/config/env.schema.ts:65`)                                                                    | ❌            | 1   |
| 3.2.1                    | Admission token 5–10 phút                                     | `ADMISSION_TOKEN_TTL` 300–600 (`:71`)                                                                                | ✅            |     |
| 3.2.1                    | Redis mất dữ liệu → dựng lại "trước khi cho phép mở bán tiếp" | Chỉ rehydrate **khi booking khởi động** (`bk/rehydrate/booking-startup.service.ts:33-37`); hàng đợi không dựng lại   | ⚠️            | 5   |
| 3.2.2 / H3.1 (tr. 56–57) | SQL relay; trạng thái đơn                                     | Relay ✅; H3.1 khác code (StockRejected, người dùng hủy, PaymentFailed)                                              | ⚠️            | 9   |
| 3.2.3 (tr. 57–58)        | "IPN là căn cứ **duy nhất**"                                  | `VNPAY_CONFIRM_ON_RETURN=true` trong compose (`docker-compose.dev-apps.yml:164`) → return URL cũng xác nhận          | ❌            | 3   |
| 3.2.3                    | "Mỗi IPN nhận được đều được lưu lại"                          | IPN sai chữ ký hoặc trùng không lưu; payload không nguyên văn                                                        | ❌            | 4   |
| 3.2.3                    | Đối soát querydr                                              | Mặc định tắt (`pay/config/env.schema.ts:77-79`); `make up` bật; querydr chưa kiểm chứng (`vnpay-adapter.ts:248-252`) | ⚠️            | 2   |
| Bảng 3.1 (tr. 58)        | Mã IPN 00/01/02/04/97/99                                      | `pay/modules/payments/payment.service.ts:18-25`; 97 cho mọi lỗi kiểm tra                                             | ✅ / ⚠️       | 19  |
| 3.2.3                    | "Xử lý IPN: X VNPay"                                          | —                                                                                                                    | Lỗi trình bày |     |
| 3.2.4 (PDF 76)           | Ticket phát vé khi nhận PaymentSucceeded                      | OrderConfirmed                                                                                                       | ❌            | 8   |
| 3.2.5 (PDF 77)           | Trần giá mặc định 120%, `price_cap_rules`                     | Mặc định 120; không ai ghi `price_cap_rules`                                                                         | ⚠️            | 13  |
| 3.3.1 a.2                | "theo và chuẩn hóa" (mất số công thức)                        | —                                                                                                                    | Lỗi trình bày |     |
| 3.3.2 (PDF 78–79)        | RAG 9 bước                                                    | `ai/modules/chat/chat.service.ts:240-383`                                                                            | ✅            |     |
| 3.4.1 (tr. 62) / H3.3    | Pipeline metric/log/trace                                     | [17](17_OBSERVABILITY.md)                                                                                            | ✅            |     |
| Bảng 3.2 (tr. 63)        | 5 dashboard Grafana                                           | `infra/grafana/dashboards/`: RED (tiêu đề lỗi mã hóa "VENTIX ? HTTP RED"), business 2 panel, system 6, logs 2, ai 16 | ✅            |     |
| Finance (FR-FIN)         | Sổ cái kép, phí 5%, VAT tách                                  | `fin/modules/ledger/ledger.helper.ts:67-119`, `fee.ts`, `vat.ts`; trigger cân đối DEFERRABLE                         | ✅            |     |
| Finance                  | Hoàn tiền thanh toán VNPay                                    | VNPay refund tắt → NEEDS_MANUAL (`pay/modules/refunds/refund.repository.ts:106-112`)                                 | ⚠️            | 2   |

## E. Đánh giá (3.6)

| Mục               | Khẳng định                                           | Nguồn                                            |                                | 08# |
| ----------------- | ---------------------------------------------------- | ------------------------------------------------ | ------------------------------ | --- |
| Bảng 3.3 (tr. 73) | HR@10 hybrid 17,47%…                                 | `docs/test-reports/ai-recommender-eval.md:76-84` | ✅ (eval ≠ production 3 điểm)  | 30  |
| Bảng 3.4 (tr. 73) | 1,94/2; 49/49; 8/10; 0/5; 3/57; 1.588/5.635 ms; 6/72 | `ai-rag-eval.md` mục 4–6                         | ✅ số khớp; kho đo 17 tài liệu | 11  |
| Bảng 3.5 (tr. 74) | 90,0% so với 6,7%; p50 793 ms                        | `ai-search-eval.md:58-67`                        | ✅                             |     |
| Kiểm thử tải      | (nếu được hỏi)                                       | `s1-baseline.md`: chưa đạt p95; oversell 0       | ⚠️                             | 7   |
| 3.7.1             | "Phòng thủ nhiều lớp chống bán trùng"                | ✅                                               | ✅                             |     |

## F. Phụ lục — yêu cầu chức năng (phần của Tuấn)

> ⚠️ Cột "Phạm vi" của PL.5/PL.6 khi trích văn bản bị **lệch dòng** (ví dụ FR-AI-003 dường như ghi "Chưa"). Phải đối chiếu **bản in** trước khi trích dẫn.

| Mã                | Tên                                          | Báo cáo         | Code                                                                 |               |
| ----------------- | -------------------------------------------- | --------------- | -------------------------------------------------------------------- | ------------- |
| FR-EVENT-008/009  | Phòng chờ, hàng đợi                          | Có              | `bk/queue/`                                                          | ✅            |
| FR-BOOK-003       | Sơ đồ ghế thời gian thực                     | Có              | `bk/seat-status/` (SSE, gom lô 500 ms)                               | ✅            |
| FR-BOOK-004/005   | Giữ ghế, chống bán trùng                     | Có              | Lua + `uq_seat_active`                                               | ✅            |
| FR-BOOK-006       | Giỏ hàng                                     | Có              | Checkout vé + vật phẩm                                               | ✅            |
| FR-BOOK-007       | **Mã giảm giá**                              | **Có**          | 422 (`bk/checkout/checkout.service.ts:53-54`)                        | ❌ (08#12)    |
| FR-BOOK-008       | Tạo đơn                                      | Có              | `checkout.service.ts:70-258`                                         | ✅            |
| FR-BOOK-009       | VNPay (MoMo là hướng phát triển)             | Một phần        | `pay/modules/payments/vnpay-adapter.ts`                              | ✅            |
| FR-BOOK-010/011   | Xử lý kết quả thanh toán / Hoàn tiền         | Có              | IPN ✅; hoàn tiền VNPay → thủ công                                   | ⚠️            |
| FR-AI-001/002     | Gợi ý sự kiện / vật phẩm                     | Có              | `ai/modules/recommend/`                                              | ✅            |
| FR-AI-003         | Trợ lý hỏi đáp                               | (cột lệch)      | `ai/modules/chat/`                                                   | ✅ đã làm     |
| FR-REPORT-001     | Dashboard doanh thu                          | Có              | finance + web                                                        | ✅            |
| FR-REPORT-003     | Giám sát hệ thống                            | Có              | Grafana                                                              | ✅            |
| FR-REPORT-005/006 | Xuất Excel / PDF                             | Một phần / Chưa | —                                                                    | —             |
| FR-FIN-001…004    | Doanh thu, chia doanh thu, chi trả, theo dõi | Có              | `fin/modules/payouts/`                                               | ✅            |
| FR-FIN-005/006    | Hóa đơn điện tử                              | Chưa            | Chỉ có adapter giả (`fin/modules/invoices/invoice-adapter.ts:12-17`) | —             |
| FR-INTEG-001      | VNPay                                        |                 | ✅ sandbox                                                           | ✅            |
| FR-INTEG-002/003  | (không có trong bảng)                        | Thiếu mã        | —                                                                    | Lỗi trình bày |

## G. Hạn chế (3.7.2, PDF 92–93)

| Hạn chế báo cáo tự nêu                         | Code xác nhận                          | Nên nói thêm                                                                                           |
| ---------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Chưa có hóa đơn điện tử, Wallet                | ✅                                     |                                                                                                        |
| Cửa sổ rủi ro soát vé offline                  | ✅ ([20](20_PHAN_CUA_SON_CAN_BIET.md)) |                                                                                                        |
| Một máy, chưa kiểm chứng mở rộng ngang         | ✅                                     | + RF=1, chưa đạt p95                                                                                   |
| AI chưa có dữ liệu thật; phụ thuộc Gemini free | ✅                                     | + timeout 9%                                                                                           |
| Giới hạn số ghế chỉ theo tài khoản, chưa eKYC  | ✅                                     | Chính xác hơn: giới hạn **ghế đang giữ** (6), không giới hạn tổng vé đã mua; API KYC có nhưng chưa nối |
| (không nêu)                                    |                                        | Đối soát/hoàn tiền VNPay tắt mặc định; không alerting; rehydrate chỉ khi khởi động                     |
