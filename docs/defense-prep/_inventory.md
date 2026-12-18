# Danh mục khảo sát (Giai đoạn 0)

> Phần A: báo cáo. Phần B: code (tổng hợp từ khảo sát từng service, mọi dòng có trích dẫn file:dòng).
> Số trang: "tr. X (PDF Y)" với Y = X + 18.

---

## A. Báo cáo `Ventix_BaoCao_DATN.pdf`

### A.1. Lưu ý về đánh số so với prompt ôn tập

Bản PDF hiện có **khác** với số hiệu mà prompt ôn tập nhắc tới. Luôn dùng số trong bảng dưới.

| Prompt nói                     | Bản PDF thực tế                                                                      |
| ------------------------------ | ------------------------------------------------------------------------------------ |
| Bảng 3.1 = phân công           | Phân công nằm ở trang PDF 6–7, **không đánh số bảng**. Bảng 3.1 là "Mã phản hồi IPN" |
| Bảng 3.2 = mã IPN              | Bảng **3.1** (tr. 58, PDF 76)                                                        |
| Bảng 3.4 = dashboard           | Bảng **3.2** (tr. 63, PDF 81)                                                        |
| Bảng 3.10–3.12 = đánh giá AI   | Bảng **3.3, 3.4, 3.5** (tr. 73–74, PDF 91–92)                                        |
| Bảng 2.10 = dịch vụ ↔ CSDL     | Bảng **2.12** (tr. 45, PDF 63). Bảng 2.10 là đặc tả UC-16                            |
| Bảng 2.11–2.16 = các bảng DB   | Bảng **2.13–2.18**                                                                   |
| Bảng 2.17 = ràng buộc          | Bảng **2.19** (tr. 48, PDF 66)                                                       |
| Bảng 2.18 = topic Kafka        | **Không có bảng topic Kafka** trong báo cáo                                          |
| Công thức (1.1)–(1.12)         | Chỉ có **(1.1)–(1.10)**                                                              |
| Hai "Hình 1.6", hai "Hình 2.7" | Danh mục hình hiện **không trùng số** (45 hình, đánh số liên tục)                    |

### A.2. Danh mục hình (45 hình)

| Hình     | Tên                                                                                                                                                   | Trang                 | Loại                           | Phần                    |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- | ------------------------------ | ----------------------- |
| 1.1      | Quy trình nghiệp vụ tổng thể                                                                                                                          | tr. 7 (PDF 25)        | Hoạt động có làn (swimlane)    | chung                   |
| 1.2      | Phòng thủ nhiều lớp khi mở bán                                                                                                                        | tr. 11 (PDF 29)       | Phễu 6 lớp L1–L6               | **Tuấn**                |
| 1.3      | Phát sự kiện thanh toán qua outbox + Kafka                                                                                                            | tr. 13 (PDF 31)       | Thành phần/luồng dữ liệu       | **Tuấn**                |
| 1.4      | Sinh và xác thực QR động TOTP                                                                                                                         | tr. 14 (PDF 32)       | Hoạt động 2 làn                | Sơn                     |
| 1.5      | Quy trình tính điểm gợi ý lai                                                                                                                         | tr. 16 (PDF 34)       | Hoạt động (fork/join 3 nhánh)  | **Tuấn**                |
| 1.6      | Ba trụ cột quan sát + tương quan tín hiệu                                                                                                             | tr. 19 (PDF 37)       | Sơ đồ khối                     | **Tuấn**                |
| 1.7      | Hai người tranh ghế A-06 bằng Redis                                                                                                                   | tr. 20 (PDF 38)       | Tuần tự                        | **Tuấn**                |
| 2.1      | Phân cấp tác nhân                                                                                                                                     | tr. 23 (PDF 41)       | Use case (tổng quát hóa actor) | chung                   |
| 2.2      | Use case tổng quát (16 UC)                                                                                                                            | tr. 26 (PDF 44)       | Use case                       | chung                   |
| 2.3      | Use case chi tiết UC-07                                                                                                                               | tr. 27 (PDF 45)       | Use case                       | **Tuấn**                |
| 2.4      | Use case chi tiết UC-08                                                                                                                               | tr. 28 (PDF 46)       | Use case                       | **Tuấn**                |
| 2.5      | Use case chi tiết UC-11                                                                                                                               | tr. 29 (PDF 47)       | Use case                       | Sơn                     |
| 2.6      | Use case chi tiết UC-13                                                                                                                               | tr. 30 (PDF 48)       | Use case                       | Sơn (giáp ranh)         |
| 2.7      | Use case phân hệ AI (UC-06, UC-16)                                                                                                                    | tr. 31 (PDF 49)       | Use case                       | **Tuấn**                |
| 2.8      | Lớp phân tích miền sự kiện                                                                                                                            | tr. 35 (PDF 53)       | Lớp phân tích                  | Sơn                     |
| 2.9      | Lớp phân tích miền đặt vé, thanh toán, vật phẩm                                                                                                       | tr. 35 (PDF 53)       | Lớp phân tích                  | **Tuấn**                |
| 2.10     | Lớp phân tích miền vé, soát vé, thứ cấp                                                                                                               | tr. 36 (PDF 54)       | Lớp phân tích                  | Sơn                     |
| 2.11     | Lớp thiết kế theo ERD event_db                                                                                                                        | tr. 37 (PDF 55)       | Lớp thiết kế                   | Sơn                     |
| 2.12     | Lớp thiết kế theo ERD booking_db                                                                                                                      | tr. 38 (PDF 56)       | Lớp thiết kế                   | **Tuấn**                |
| 2.13     | Lớp thiết kế theo ERD ticket_db                                                                                                                       | tr. 39 (PDF 57)       | Lớp thiết kế (bị xoay 90°)     | Sơn                     |
| 2.14     | Tuần tự phòng chờ + giữ ghế (UC-07)                                                                                                                   | tr. 40 (PDF 58)       | Tuần tự                        | **Tuấn**                |
| 2.15     | Tuần tự Saga thanh toán (UC-08, UC-09)                                                                                                                | tr. 41 (PDF 59)       | Tuần tự                        | **Tuấn**                |
| 2.16     | Tuần tự soát vé trực tuyến (UC-11)                                                                                                                    | tr. 42 (PDF 60)       | Tuần tự                        | Sơn                     |
| 2.17     | Tuần tự soát vé ngoại tuyến (UC-12)                                                                                                                   | tr. 43 (PDF 61)       | Tuần tự                        | Sơn                     |
| 2.18     | Tuần tự giao dịch thứ cấp (UC-13)                                                                                                                     | tr. 44 (PDF 62)       | Tuần tự                        | Sơn (giáp ranh payment) |
| 2.19     | Lược đồ event_db                                                                                                                                      | tr. 49 (PDF 67)       | ERD                            | Sơn                     |
| 2.20     | Lược đồ booking_db                                                                                                                                    | tr. 50 (PDF 68)       | ERD (crow's foot)              | **Tuấn**                |
| 2.21     | Lược đồ ticket_db                                                                                                                                     | tr. 50 (PDF 68)       | ERD                            | Sơn                     |
| 2.22     | Kiến trúc tổng thể                                                                                                                                    | tr. 51 (PDF 69)       | Kiến trúc tầng                 | **Tuấn**                |
| 2.23     | Kiến trúc dịch vụ AI                                                                                                                                  | tr. 52 (PDF 70)       | Kiến trúc                      | **Tuấn**                |
| 2.24     | Kiến trúc quan sát                                                                                                                                    | tr. 53 (PDF 71)       | Kiến trúc 4 tầng               | **Tuấn**                |
| 3.1      | Trạng thái đơn hàng                                                                                                                                   | tr. 57 (PDF 75)       | Trạng thái                     | **Tuấn**                |
| 3.2      | Trạng thái vé điện tử                                                                                                                                 | tr. 58 (PDF 76)       | Trạng thái                     | Sơn                     |
| 3.3      | Đường ống chỉ số, nhật ký, vết                                                                                                                        | tr. 62 (PDF 80)       | Pipeline 3 hàng × 5 bước       | **Tuấn**                |
| 3.4–3.14 | Ảnh chụp giao diện (trang chủ, phòng chờ, sơ đồ ghế, thanh toán, ví vé, app soát vé, sàn bán lại, dashboard BTC, duyệt sự kiện, chatbot, Grafana RED) | tr. 64–72 (PDF 82–90) | Ảnh màn hình                   | ★                       |

Lỗi trình bày quan sát được khi xem hình: Hình 2.8–2.13 có watermark "Visual Paradigm Enterprise [evaluation copy]"; Hình 2.13 bị xoay 90°; Hình 1.5, 1.6, 2.7, 2.23, 2.24, 3.3 độ phân giải thấp (chữ khó đọc khi in); Hình 3.1 nền tối khi trích (cần kiểm tra bản in).

### A.3. Danh mục bảng

| Bảng      | Tên                                 | Trang                  |
| --------- | ----------------------------------- | ---------------------- |
| 1.1       | So sánh tính năng nền tảng bán vé   | tr. 4 (PDF 22)         |
| 1.2       | Nhu cầu các bên liên quan           | tr. 5 (PDF 23)         |
| 1.3       | Ràng buộc pháp lý và cách đáp ứng   | tr. 9 (PDF 27)         |
| 1.4       | Rủi ro và biện pháp                 | tr. 10 (PDF 27–28)     |
| 1.5       | Nguyên khối vs vi dịch vụ           | tr. 11 (PDF 28–29)     |
| 1.6       | Hai cách tổ chức Saga               | tr. 12 (PDF 30)        |
| 1.7       | Cửa sổ chấp nhận TOTP lúc 10:00:05  | tr. 15 (PDF 32–33)     |
| 1.8       | Ứng dụng của Redis                  | tr. 21 (PDF 39)        |
| 2.1       | Mô tả tác nhân                      | tr. 24 (PDF 41–42)     |
| 2.2       | Yêu cầu chức năng theo nhóm         | tr. 25 (PDF 42–43)     |
| 2.3       | Yêu cầu phi chức năng               | tr. 25 (PDF 43)        |
| 2.4       | Danh sách ca sử dụng                | tr. 27 (PDF 44–45)     |
| 2.5       | Đặc tả UC-07                        | tr. 28 (PDF 45–46)     |
| 2.6       | Đặc tả UC-08                        | tr. 29 (PDF 46–47)     |
| 2.7       | Đặc tả UC-11                        | tr. 30 (PDF 47–48)     |
| 2.8       | Đặc tả UC-13                        | tr. 31 (PDF 48–49)     |
| 2.9       | Đặc tả UC-06                        | tr. 32 (PDF 49–50)     |
| 2.10      | Đặc tả UC-16                        | tr. 33 (PDF 50–51)     |
| 2.11      | Lớp thực thể chính                  | tr. 34 (PDF 51–52)     |
| 2.12      | Ánh xạ dịch vụ ↔ CSDL               | tr. 45 (PDF 63)        |
| 2.13      | orders (booking_db)                 | tr. 46 (PDF 63–64)     |
| 2.14      | seat_allocations                    | tr. 46 (PDF 64)        |
| 2.15      | payment_transactions                | tr. 47 (PDF 64–65)     |
| 2.16      | tickets                             | tr. 47 (PDF 65)        |
| 2.17      | checkin_logs                        | tr. 47 (PDF 65)        |
| 2.18      | listings                            | tr. 48 (PDF 65–66)     |
| 2.19      | Ràng buộc bảo đảm đúng đắn          | tr. 48 (PDF 66)        |
| 3.1       | Mã phản hồi IPN                     | tr. 58 (PDF 76)        |
| 3.2       | Bảng điều khiển Grafana             | tr. 63 (PDF 81)        |
| 3.3       | Kết quả gợi ý trên Online Retail II | tr. 73 (PDF 91)        |
| 3.4       | Kết quả trợ lý hỏi đáp              | tr. 73 (PDF 91)        |
| 3.5       | Độ khớp tìm kiếm NNTN 30 câu        | tr. 74 (PDF 92)        |
| PL.1–PL.6 | Yêu cầu chức năng đầy đủ            | tr. 79–82 (PDF 97–100) |

### A.4. Công thức

| Số     | Nội dung                                     | Trang           |
| ------ | -------------------------------------------- | --------------- |
| (1.1)  | L = λ × W (Little)                           | tr. 11 (PDF 29) |
| (1.2)  | T = ⌊(t − T0)/X⌋                             | tr. 13 (PDF 31) |
| (1.3)  | TOTP = Truncate(HMAC-SHA1(K,T)) mod 10^d     | tr. 13 (PDF 31) |
| (1.4)  | tfidf = (1+ln tf)·(ln((1+N)/(1+df))+1)       | tr. 15 (PDF 33) |
| (1.5)  | cos(A,B)                                     | tr. 15 (PDF 33) |
| (1.6)  | content = 0,5·cosTFIDF + 0,5·cosEmbed        | tr. 15 (PDF 33) |
| (1.7)  | cooccur = n_ab/√(n_a·n_b) (Ochiai)           | tr. 15 (PDF 33) |
| (1.8)  | popularity_raw = Σ w·2^(−Δt/72h)             | tr. 15 (PDF 33) |
| (1.9)  | score = α·content + β·cooccur + γ·popularity | tr. 16 (PDF 34) |
| (1.10) | RRF(d) = Σ 1/(k + rank)                      | tr. 17 (PDF 35) |

### A.5. Mục chính và số trang

1.2.2 Phạm vi tr. 5–6 · 1.2.3 Quy trình tr. 6–8 · 1.2.4 Pháp lý tr. 8–9 · 1.3.1 Vi dịch vụ tr. 10 · 1.3.2 Phòng chờ tr. 11 · 1.3.3 Kafka/Saga/Outbox tr. 12–13 · 1.3.4 TOTP tr. 13–15 · 1.3.5 Gợi ý lai tr. 15–16 · 1.3.6 RAG tr. 17–18 · 1.3.7 Observability tr. 18–19 · 1.4.1 Kong tr. 19–20 · 1.4.2 Redis Lua tr. 20–21 · 1.4.3 Kafka tr. 21 · 1.4.4 NFT tr. 21–22 · 2.1 Tác nhân, yêu cầu tr. 23–25 · 2.2 Use case tr. 26–33 · 2.3 Phân tích lớp tr. 33–36 · 2.4 Thiết kế lớp, tuần tự tr. 37–44 · 2.5 CSDL tr. 44–50 · 2.6 Kiến trúc tr. 50–53 · 3.1 Môi trường tr. 55–56 · 3.2.1 Phòng chờ và giữ ghế tr. 56 · 3.2.2 Saga, Outbox, Inbox tr. 56–57 · 3.2.3 VNPay tr. 57–58 · 3.2.4 Vé, QR tr. 58 · 3.2.5 Bán lại tr. 59 · 3.2.6 NFT tr. 59 · 3.3.1 Gợi ý lai, tìm kiếm NNTN tr. 59–60 · 3.3.2 RAG tr. 60–62 · 3.4.1 Gắn đo lường tr. 62 · 3.4.2 Đường ống, dashboard tr. 62–63 · 3.5 Giao diện tr. 63–72 · 3.6 Đánh giá AI tr. 73–74 · 3.7 Đánh giá kết quả tr. 74–75 · Kết luận tr. 76–77 · Tài liệu tham khảo tr. 78 · Phụ lục tr. 79–82.

### A.6. Lỗi trình bày phát hiện khi đọc chữ

- tr. 58 (PDF 76): "Xử lý IPN: X VNPay có thể gửi lại…" — thừa chữ "X".
- tr. 59 (PDF 77) mục 3.3.1 a.2: "tính độ thịnh hành theo và chuẩn hóa, tính điểm đồng mua theo và điểm lai theo" — **mất số tham chiếu công thức** (lẽ ra "theo (1.8)", "(1.7)", "(1.9)").
- Phụ lục PL.6: lẫn "có" viết thường và "Có"; mã FR-INTEG nhảy từ 001 sang 004 (thiếu 002, 003).
- Bảng 2.19 ghi khóa `processed_events` là `(message_id, consumer)`, còn Hình 2.12 và 2.20 ghi `(event_id, consumer)`.
- tr. 55 (PDF 73) mục 3.1.1 ghi "cổng từ 3001 đến 3010"; AGENTS.md liệt kê 3001–3009 (ai-service cần xác minh).
- Bảng 2.4 (danh sách ca sử dụng) có tiêu đề "và mức ưu tiên" nhưng không có cột mức ưu tiên.
- Tên lớp/ERD trong hình dùng `admitRate`, `perUserLimit`, `requireKyc`… cần đối chiếu tên cột thật trong code.

---

## B. Code (khảo sát chỉ đọc ngày 17/12/2026, nhánh `main` commit `315cd26`)

> Chưa chạy test nào. Số dòng có thể lệch nếu code đổi sau ngày này.

### B.1. Monorepo và hạ tầng

- Workspaces `apps/*`, `services/*`, `packages/*` (`pnpm-workspace.yaml:1-4`); turbo task `build`, `typecheck`, `lint`, `test` (`turbo.json:3-8`); pnpm 9.15.9, Node ≥20 (`package.json:5-8`).
- Makefile: `up`, `up-infra`, `seed*`, `down`, `reset` (= `down -v`, phá hủy), `verify`, `kong-reload`, `obs-up`… (`Makefile:11-96`).
- Compose dev `infra/compose/docker-compose.yml`: postgres 16 (1 cụm, 10 DB — `infra/postgres/init/01-create-databases.sh:27`), postgres-ai (pgvector), redis 7.4 (AOF, `noeviction`, `:66-75`), kafka 3.8.0 KRaft 1 broker (`:87-120`), kafka-init, minio, mailpit, kong 3.8 DB-less (`:185-214`).
- App + giám sát: `docker-compose.dev-apps.yml` (service 3001–3010, prometheus v3.13.5, grafana 13.3.2, loki 3.5.5, jaeger 2.8.0, alloy v1.10.2, exporter — `:352-462`).
- Prod: 5 cụm Postgres (shared, booking, payment, ticket, ai) (`docker-compose.prod.yml:31-92`); obs prod có 4 postgres-exporter (`docker-compose.obs.yml:15-195`).

### B.2. Bảng service

| Service      | Cổng | Kafka group                                                                                             | Ghi chú                        |
| ------------ | ---- | ------------------------------------------------------------------------------------------------------- | ------------------------------ |
| identity     | 3001 | (không consume)                                                                                         | JWKS `/.well-known/jwks.json`  |
| event        | 3002 | (không consume)                                                                                         | phát `event.lifecycle`         |
| booking      | 3003 | booking-event-lifecycle, booking-event-cancel-orders-t401, booking-checkout-stock, booking-payment-saga | Redis, Lua, SSE                |
| payment      | 3004 | payment-payables, payment-refunds                                                                       | VNPay, mock gateway, đối soát  |
| ticket       | 3005 | ticket-issuance-v1, ticket-nft-v1                                                                       | phát vé khi **OrderConfirmed** |
| resale       | 3006 | resale-listings-v1                                                                                      | escrow                         |
| merch        | 3007 | merch-stock-v1, merch-pickup-v1                                                                         | tồn kho                        |
| notification | 3008 | notification-v1                                                                                         | email                          |
| finance      | 3009 | finance-v1, finance-dlq-v1                                                                              | sổ cái, audit                  |
| ai           | 3010 | ai-event-lifecycle, ai-booking-orders                                                                   | gợi ý, RAG                     |

### B.3. Topic Kafka (`packages/event-contracts/src/topics.ts:2-24`, `infra/kafka/create-topics.sh:9-26`)

booking.orders (6 partition, 7 ngày) · payment.events (6) · event.lifecycle (3) · merch.stock (3) · ticket.events (3) · resale.events (3) · audit.events (3, 30 ngày) · 7 topic `*.dlq` (1 partition, 30 ngày). RF = 1.

### B.4. Danh sách file Lua (booking)

`src/seat-hold/lua/hold_seats.lua`, `release_seats.lua`, `read_hold.lua`, `saga_seats.lua`; `src/checkout/lua/checkout_hold.lua`; `src/queue/lua/queue.lua`; `src/rehydrate/lua/rehydrate_seat.lua`; `src/seat-status/lua/seat_snapshot.lua`, `sweep_seats.lua` (tất cả trong `services/booking/`).

### B.5. Ràng buộc DB quan trọng

| Ràng buộc                                                                      | Vị trí                                                                                     |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| `uq_seat_active (event_id, seat_id) WHERE state IN ('HELD','SOLD')`            | `services/booking/prisma/migrations/20261028152531_booking_schema/migration.sql:151`       |
| `ck_orders_status` (8 trạng thái)                                              | cùng file `:153`                                                                           |
| `uq_orders_idempotency_key`                                                    | cùng file `:124`                                                                           |
| `ck_stock_range (sold>=0 AND sold<=total)`                                     | cùng file `:158`                                                                           |
| `ix_orders_expiry ... WHERE status IN ('PENDING','AWAITING_PAYMENT')`          | cùng file `:155`                                                                           |
| `processed_events PK (message_id, consumer)`                                   | cùng file `:173-178`; mẫu `packages/outbox-inbox/sql/outbox_inbox.sql:15-20`               |
| `UNIQUE payment_transactions(provider_txn_id)`                                 | `services/payment/prisma/migrations/20261106151305_payment_adapters/migration.sql:131`     |
| `uq_payments_active(purpose, ref_id) WHERE status IN ('PENDING','SUCCEEDED')`  | cùng file `:146-147`                                                                       |
| `uq_refund_batch_automatic(event_id) WHERE automatic`                          | `services/payment/prisma/migrations/20261126020452*/migration.sql:62`                      |
| `uq_checkin_accepted(ticket_id) WHERE result='ACCEPTED'` + trigger append-only | `services/ticket/prisma/migrations/20261112020238*/migration.sql:27,36`                    |
| `REVOKE UPDATE,DELETE,TRUNCATE ON ledger_entries,audit_logs FROM finance_user` | `services/finance/prisma/migrations/20261110120315_finance_ledger_audit/migration.sql:306` |
| Trigger cân đối Nợ = Có (DEFERRABLE)                                           | cùng file `:293-305`                                                                       |
| Trigger append-only `finance_append_only`                                      | cùng file `:275-280, 315-316`                                                              |

### B.6. Job nền (đều là `setInterval`/`setTimeout`, không dùng `@Cron`)

| Job                                                          | Chu kỳ                         | Vị trí                                                                                                      |
| ------------------------------------------------------------ | ------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| booking AdmissionWorker                                      | 1 s                            | `services/booking/src/queue/admission-worker.service.ts:27-41`                                              |
| booking OrderSagaWorker (quét hết hạn + drain saga work)     | 1 s sau lượt trước             | `services/booking/src/orders/order-saga-worker.service.ts:32-44`                                            |
| booking SeatStatus flush/heartbeat/sweep                     | 500 ms / 15 s / 1 s            | `services/booking/src/seat-status/seat-status.service.ts:56-78`                                             |
| booking SeatRehydrate                                        | **chỉ lúc khởi động**          | `services/booking/src/rehydrate/booking-startup.service.ts:25-37`                                           |
| Outbox relay (mọi service)                                   | 200 ms, lô 100                 | `packages/outbox-inbox/src/outbox-relay.ts:59-60`                                                           |
| payment refund worker                                        | ~200 ms (theo REFUND_RATE 5/s) | `services/payment/src/modules/refunds/refund-worker.ts:40-42`                                               |
| payment reconciliation                                       | 300 s ±10% (mặc định **tắt**)  | `services/payment/src/modules/reconciliation/reconciliation-worker.ts:23-46`                                |
| payment mock gateway IPN                                     | 1 s                            | `services/payment/src/modules/mock-gateway/mock-gateway.worker.ts:24-38`                                    |
| finance poll (seat prefetch, DLQ relay)                      | 1 s                            | `services/finance/src/messaging/finance-worker.ts:120-133`                                                  |
| resale: recovery 1 s, hết hạn đơn 5 s, giải ngân escrow 30 s |                                | `services/resale/src/messaging/resale-worker.ts:72-107`                                                     |
| ai RecommenderScheduler                                      | 600 s (lượt đầu sau 15 s)      | `services/ai/src/modules/recommend/recommend.module.ts:161-196`, `services/ai/src/config/env.schema.ts:168` |
| ai ChatPurgeScheduler                                        | 3.600 s                        | `services/ai/src/modules/chat/chat.module.ts:37-66`, `env.schema.ts:171`                                    |

### B.7. Test có sẵn (chưa chạy)

- booking: unit `src/**/*.spec.ts`; integration 18 file `test/integration/`; concurrency `test/concurrency/` gồm `seat-hold.conc-spec.ts:12` (100 người tranh 1 ghế), `seat-allocation.conc-spec.ts:13`, `checkout.conc-spec.ts`, `order-saga.conc-spec.ts:85` (50 PaymentSucceeded trùng đua với hết hạn), `queue.conc-spec.ts`.
- outbox-inbox: `test/integration/outbox-inbox.int-spec.ts:175-241` (relay chết sau publish → trùng trên Kafka nhưng 1 hiệu ứng), `test/concurrency/relay.conc-spec.ts` (3 relay, 300 dòng).
- payment: `test/integration/payment.int-spec.ts:155` (chữ ký, thiếu đơn, số tiền, trùng), `mock-gateway.int-spec.ts:175` (IPN trùng → 02), `:204` (IPN mất được querydr sửa).
- finance: `ledger.int-spec.ts:15,48`, `test/concurrency/finance.conc-spec.ts:13` (50 audit song song).
- ai: unit + integration; `test:conc` rỗng.
- Load test: `infra/k6/s1-seat-contention.js` (5.000 VU tranh 2.000 ghế); kết quả `docs/test-reports/s1-baseline.md` — "Chưa nghiệm thu G1".

### B.8. ADR

0001 DB-per-service · 0002 chống oversell nhiều lớp · 0003 Kong DB-less · 0004 JWT verify trong service · 0005 Saga + Outbox + Inbox · 0006 event_snapshots · 0007 offline check-in · 0009 thanh toán đến muộn · 0012 sổ cái, VAT, hash-chain · 0017 điều kiện giải ngân escrow · 0020 refund bền vững · 0026 AI · 0031 đối soát payment · 0034 chặn hoàn vé đã bán lại · 0035 cổng mock|vnpay · 0036 đóng payment quá hạn… (trùng số 0022 và 0033; thiếu 0028, 0029).

### B.9. Tài liệu đã có trong repo nên tham khảo

`docs/test-reports/` (đánh giá AI, k6, money-flow), `docs/demo-money-flow.md`, `docs/erd/*.md`, `docs/sequence/*.md`, `docs/ops/observability.md`, `docs/report/ai/*.md`, `docs/report/observability/*.md`.
