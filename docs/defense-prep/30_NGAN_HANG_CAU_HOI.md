# 30 — Ngân hàng câu hỏi (140 câu)

> ⭐ = khả năng bị hỏi cao. Mỗi câu: trả lời ngắn (nói trong 20–40 giây) → file chi tiết.
> Nguyên tắc: **trả lời thẳng → dẫn chứng code/số → thừa nhận giới hạn nếu có**. Không biết thì nói "em chưa kiểm chứng phần đó", không đoán.

## A. Tổng quan và kiến trúc (15)

1. ⭐ **Giới thiệu đề tài trong 1 phút?** → Ventix: bán vé + vật phẩm sự kiện, sàn bán lại có trần giá và escrow, AI gợi ý và hỏi đáp. Bài toán kỹ thuật chính là mở bán chớp nhoáng: nhiều người tranh cùng ghế mà không bán trùng. → [01](01_PHAN_CUA_TOI.md)
2. ⭐ **Em làm phần nào?** → Hạ tầng/monorepo, Kong, Kafka, Redis, giám sát; booking (phòng chờ, giữ ghế, Saga), payment, finance, AI, thư viện outbox-inbox. → [01](01_PHAN_CUA_TOI.md)
3. ⭐ **Vì sao chọn microservices?** → Tải không đều (booking chịu đỉnh, các service khác thì không); cách ly lỗi (payment chậm không làm sập trang sự kiện); database-per-service để mỗi miền tự chủ. Bảng 1.5. → [03](03_BAN_DO_HE_THONG.md)
4. Có bao nhiêu service, kể tên? → 10: identity, event, booking, payment, ticket, resale, merch, notification, finance, ai.
5. ⭐ **Database-per-service: cần dữ liệu của service khác thì làm sao?** → Nhận sự kiện Kafka rồi lưu bản sao cục bộ (event_snapshots), hoặc gọi REST (quote merch có breaker). Không bao giờ đọc DB của service khác. → [03](03_BAN_DO_HE_THONG.md)
6. Dev có mấy cụm Postgres? Prod? → Dev 1 cụm (role riêng, REVOKE PUBLIC) + postgres-ai; prod 5 cụm (shared, booking, payment, ticket, ai). `docker-compose.prod.yml:31-92`.
7. Vì sao monorepo? → Chia sẻ `event-contracts`, `outbox-inbox`, `auth-guard`; một PR đổi được cả hợp đồng lẫn consumer; Turborepo cache build.
8. Hợp đồng sự kiện quản lý thế nào? → Package `@ticketing/event-contracts` với schema zod, có version (V1|V2); topic và key định nghĩa ở `topics.ts`. → [13](13_KAFKA.md)
9. Đồng bộ hay bất đồng bộ, chọn khi nào? → Cần câu trả lời ngay (quote giá merch, freeze vé) thì REST; còn lại (thanh toán xong → phát vé, ghi sổ) thì sự kiện. 13 lời gọi REST đồng bộ. → [03](03_BAN_DO_HE_THONG.md)
10. Tech stack? → Node 20, NestJS 10, TypeScript strict, PostgreSQL 16, Redis 7.4, Kafka 3.8 KRaft, Kong 3.8, Prisma (chỉ để migrate) + pg thuần, React.
11. Vì sao Prisma mà vẫn viết SQL tay? → Prisma tạo migration; các truy vấn nóng (khóa, `FOR UPDATE SKIP LOCKED`, partial index) cần SQL chính xác nên dùng `pg`.
12. Request đi qua những thành phần nào? → Web → Kong (rate limit, CORS, correlation-id) → service (auth-guard JWKS) → Redis/DB → outbox → Kafka. → [05](05_TRACE_MOT_DON_HANG.md)
13. ⭐ **Trace một đơn 450.000đ từ đầu tới cuối?** → [05](05_TRACE_MOT_DON_HANG.md) (8 bước).
14. ADR là gì, có bao nhiêu? → Architecture Decision Record, ghi lại quyết định kiến trúc và lý do; nằm trong `docs/adr/`. (Có hai cặp trùng số 0022 và 0033, là lỗi đánh số.)
15. Nếu làm lại thì đổi gì? → Nối giới hạn vé theo KYC; alerting; đo tải trên nhiều máy; đơn giản hóa (gộp notification vào service khác).

## B. Phòng chờ và Redis (15) → [10](10_REDIS_PHONG_CHO_GIU_GHE.md)

16. ⭐ **Làm sao 100 người cùng giữ 1 ghế mà chỉ 1 người được?** → Script Lua chạy nguyên tử trên Redis: GET mọi ghế, ghế nào khác holder thì trả `{0,key}`; chỉ khi tất cả trống mới SET. Test conc 100 người / 1 ghế / đúng 1 thắng.
17. ⭐ **Vì sao Lua mà không MULTI/EXEC hay SETNX?** → Cần kiểm tra **rồi** ghi nhiều key theo điều kiện; MULTI không rẽ nhánh được; SETNX từng ghế sẽ để lại trạng thái giữ dở dang (A-07 trong H1.7).
18. ⭐ **Redis sập thì sao, có bán trùng không?** → Không: `uq_seat_active` trong PostgreSQL là chốt cuối. Giữ ghế trả 503; khởi động lại booking thì rehydrate từ DB. Lưu ý: chỉ rehydrate khi khởi động (08#5).
19. Hash tag `{evt:E}` để làm gì? → Mọi key của một sự kiện vào cùng slot Redis Cluster, nên Lua truy cập nhiều key được.
20. TTL giữ ghế? → 600 s; checkout thì kéo tới hạn thanh toán (15 phút) bằng marker `checkout:` + PXAT.
21. Giới hạn bao nhiêu ghế? → `HOLD_MAX_SEATS=6` ghế **đang giữ**. (Báo cáo ghi 4: đính chính.)
22. ⭐ **Phòng chờ hoạt động thế nào?** → join: INCR + ZADD NX (vào hàng một lần); worker mỗi giây cấp `admit_rate` người, tối đa 1000 đang hoạt động; người được cấp nhận admission token HS256 300–600 s; SSE báo vị trí.
23. Vì sao admission token là HS256 mà không RS256? → Do chính booking ký và chính booking kiểm, không cần chia khóa công khai; HS256 nhanh hơn.
24. Người dùng mở 10 tab thì có chen hàng được không? → Không: ZADD NX theo userId từ JWT, nên chỉ có một chỗ.
25. Định luật Little áp dụng ở đâu? → L = λW: chọn tốc độ cấp quyền λ (admit_rate) sao cho số người đang mua L vừa sức hệ thống. (1.1)
26. Sơ đồ ghế realtime làm sao? → Lua PUBLISH delta → seat-status psubscribe → gom lô 500 ms → SSE; heartbeat 15 s; tối đa 500 ghế mỗi lô.
27. Redis cấu hình gì? → noeviction (không tự xóa key giữ ghế), AOF, 512 MB.
28. Vì sao không giữ ghế trong DB? → Mỗi lượt giữ là một ghi DB + lock; đỉnh mở bán sẽ dồn vào DB. Redis đơn luồng, Lua nguyên tử, độ trễ dưới mili giây.
29. Ghế hết hạn được nhả thế nào? → Key tự hết TTL; sweep_seats.lua mỗi 1 s dọn tập hexp và PUBLISH để sơ đồ cập nhật.
30. GA (không đánh số) giữ thế nào? → Không qua Redis; `ticket_class_stock` với `UPDATE … WHERE sold + n <= total` (CHECK 0 ≤ sold ≤ total).

## C. Booking và Saga (15) → [11](11_BOOKING_SAGA_MAY_TRANG_THAI.md)

31. ⭐ **Saga là gì, sao không dùng 2PC?** → Chuỗi transaction cục bộ + bù trừ. 2PC khóa tài nguyên xuyên service, coordinator là điểm lỗi đơn, VNPay không tham gia 2PC được. (Bảng 1.6)
32. ⭐ **Choreography hay orchestration?** → Lai: booking giữ máy trạng thái đơn (điều phối), giao tiếp bằng sự kiện.
33. ⭐ **Vẽ máy trạng thái đơn?** → `order-state.ts:4-13`; vẽ theo [06](06_BIEU_DO_ANH_XA_CODE.md) H3.1, nói 3 chỗ khác hình.
34. Chuyển trạng thái an toàn khi đồng thời thế nào? → `UPDATE … WHERE id AND status AND version` (khóa lạc quan); 0 dòng thì xung đột.
35. ⭐ **Bấm "Thanh toán" 2 lần thì sao?** → Idempotency-Key: so cả user lẫn hash nội dung; trùng thì trả lại kết quả cũ; `uq_orders_idempotency_key`.
36. Checkout làm gì trong một transaction? → Idempotency, khóa (event, user), snapshot giá, quote merch, checkoutHold Redis, insert order + seat_allocations HELD + outbox.
37. ⭐ **Tiền về sau khi đơn hết hạn?** → EXPIRED → REFUND_REQUIRED (LATE_PAYMENT), không phát vé, phát sự kiện để hoàn tiền. Có test.
38. Sweeper làm gì? → Mỗi 1 s, `FOR UPDATE SKIP LOCKED LIMIT 100`, đơn quá `expires_at + 30 s` → EXPIRED, nhả tồn, OrderExpired. (Rủi ro poison batch: 08#15.)
39. `SKIP LOCKED` để làm gì? → Nhiều instance quét song song không giẫm lên nhau, không chờ khóa.
40. `order_saga_work` là gì? → Hàng việc Redis (SELL/RELEASE) ghi cùng transaction DB, worker thực hiện sau. Tránh tình huống DB commit mà Redis chưa cập nhật.
41. Merch hết hàng thì sao? → StockRejected → CANCELLED (STOCK_REJECTED), nhả ghế.
42. PaymentFailed thì đơn thế nào? → Chỉ ghi inbox; khách được thử lại đến hết hạn; sweeper xử lý hết hạn.
43. Sự kiện bị hủy thì đơn thế nào? → event-lifecycle handler hủy đơn PENDING/AWAITING; payment hoàn tiền theo lô.
44. Người dùng tự hủy đơn được không? → Không có API (H3.1 vẽ có, code không có).
45. Số tiền thanh toán khác đơn? → PermanentError → DLQ để người xem xét (08#14).

## D. Outbox, Inbox, Kafka (15) → [12](12_OUTBOX_INBOX.md), [13](13_KAFKA.md)

46. ⭐ **Outbox giải quyết vấn đề gì?** → Dual write: ghi DB xong mà publish Kafka lỗi thì mất sự kiện, publish trước thì DB có thể rollback. Outbox ghi sự kiện vào bảng trong cùng transaction, relay publish sau.
47. ⭐ **Relay hoạt động thế nào?** → `FOR UPDATE SKIP LOCKED` lấy lô chưa publish → sendBatch → UPDATE `published_at`.
48. Relay chết sau khi gửi mà chưa UPDATE? → Gửi lại, tức at-least-once; consumer chống trùng bằng inbox.
49. ⭐ **Inbox / idempotent consumer?** → `processed_events (message_id, consumer)`; insert cùng transaction với xử lý; trùng thì bỏ qua.
50. Exactly-once có không? → Không end-to-end; at-least-once + idempotent = hiệu quả như exactly-once ở mức nghiệp vụ.
51. ⭐ **Thứ tự message bảo đảm thế nào?** → Cùng key thì cùng partition; producer idempotent + maxInFlight 1; một relay mỗi service. Comment trong code ghi rõ nhiều relay có thể đảo thứ tự.
52. Key của các topic? → booking.orders: order_id; payment.events: order_id; event.lifecycle: event_id… [13](13_KAFKA.md)
53. Consumer lỗi thì sao? → Retry với backoff; lỗi vĩnh viễn → DLQ (finance có `finance-dlq-v1`).
54. Vì sao Kafka mà không RabbitMQ? → Log bền, replay được, consumer group độc lập, giữ thứ tự theo partition; finance và AI đọc lại lịch sử được.
55. KRaft là gì? → Kafka không cần ZooKeeper; controller quorum nằm trong broker.
56. RF=1 có nguy hiểm không? → Có, mất broker là mất dữ liệu chưa tiêu thụ; giới hạn của 1 máy. Outbox vẫn giữ bản gốc nên phát lại được.
57. Retention? → 7 ngày (`create-topics.sh:6-7`).
58. `fromBeginning: true` có ý nghĩa gì? → Consumer group mới đọc từ đầu topic; inbox chống xử lý lại.
59. Head-of-line blocking? → Một message lỗi ở đầu lô relay chặn các message sau (08#24).
60. `message_id` khác `event_id` thế nào? → message_id là định danh message (dùng cho inbox); event_id là sự kiện nghiệp vụ (buổi hòa nhạc). Đã đổi tên để tránh nhầm.

## E. Payment và VNPay (15) → [14](14_PAYMENT_VNPAY.md)

61. ⭐ **Luồng VNPay?** → Tạo URL ký HMAC-SHA512 → khách trả tiền → VNPay gọi IPN (server-to-server) → kiểm chữ ký, số tiền, trạng thái → SUCCEEDED + outbox; return URL chỉ để hiển thị.
62. ⭐ **IPN gửi 2 lần?** → 4 lớp: advisory lock, kiểm trạng thái (đã xử lý → 02), `ON CONFLICT(provider_txn_id)`, inbox ở booking.
63. ⭐ **Kiểm chữ ký thế nào?** → Sắp xếp tham số, bỏ vnp_SecureHash, HMAC-SHA512 với secret, so bằng `timingSafeEqual` (chống timing attack).
64. Mã phản hồi IPN? → 00 OK, 01 không có đơn, 02 đã xử lý, 04 sai số tiền, 97 lỗi kiểm tra, 99 lỗi khác (Bảng 3.1).
65. ⭐ **"IPN là căn cứ duy nhất" mà demo bật confirm-on-return?** → Máy local không nhận được IPN từ internet; cờ chỉ bật cho demo, return vẫn kiểm HMAC; mặc định code là false (08#3).
66. Không nhận được IPN thì sao? → Đối soát querydr định kỳ (mặc định tắt, `make up` bật; chưa kiểm chứng với sandbox).
67. Hoàn tiền? → Tự động với mock; VNPay refund tắt → NEEDS_MANUAL (08#2).
68. payable là gì? → "Khoản phải thu" tạo khi nhận OrderAwaitingPayment / ResaleOrderAwaitingPayment; ON CONFLICT(purpose, ref_id) chống trùng.
69. Một đơn có nhiều payment được không? → `uq_payments_active(purpose, ref_id) WHERE PENDING/SUCCEEDED`, nên chỉ một payment đang hoạt động.
70. Chống SSRF? → Allowlist host callback (`vnpay-adapter.ts:40-43`).
71. Múi giờ VNPay? → vnp_CreateDate theo GMT+7 (`vnpay-adapter.ts:22-24`).
72. Tiền lưu kiểu gì? → Số nguyên VND (bigint), không dùng float.
73. Vì sao advisory lock theo event? → Tránh tranh chấp với hoàn tiền theo lô khi hủy sự kiện; đánh đổi là IPN cùng sự kiện xử lý tuần tự (08#20).
74. Cổng mock để làm gì? → Test và load test không gọi VNPay; giả lập IPN, trùng lặp, chậm.
75. Lưu IPN nguyên văn không? → Thừa nhận: chưa (08#4).

## F. Finance (10) → [15](15_FINANCE.md)

76. ⭐ **Sổ cái kép là gì?** → Mỗi bút toán có tổng Nợ = tổng Có; trigger DEFERRABLE kiểm cân đối khi commit.
77. ⭐ **Đơn 450.000đ chia thế nào?** → Net 409.091, VAT 40.909, phí 5% trên net 20.455, BTC nhận 388.636. → [04](04_NGHIEP_VU_CHUYEN_SAU.md)
78. Làm tròn VAT? → Tách từ giá đã gồm VAT cho từng dòng (`vat.ts:3-17`); tổng khớp đến từng đồng.
79. Sửa bút toán sai thế nào? → Không UPDATE/DELETE (trigger append-only); ghi bút toán đảo.
80. Clawback là gì? → Hoàn tiền sau khi đã chi cho BTC → nợ được trừ FIFO vào kỳ chi sau.
81. Audit log chống sửa thế nào? → Chuỗi băm SHA-256(prev_hash ‖ canonical); verify đọc lại toàn bảng. Giới hạn: chưa neo ra ngoài.
82. Chi trả cho BTC? → Lập kỳ → duyệt → chi; resale chi cho người bán khi escrow giải ngân.
83. Hóa đơn điện tử? → Chưa (FR-FIN-005/006), chỉ có adapter giả.
84. Finance nhận sự kiện từ đâu? → event.lifecycle, booking.orders, payment.events, audit.events, resale.events.
85. Vì sao finance cần DLQ? → Sai một bút toán là sai sổ; message không xử lý được phải dừng lại cho người xem, không được bỏ qua.

## G. Kong, xác thực, bảo mật (10) → [16](16_KONG.md)

86. ⭐ **Kong làm gì?** → Định tuyến, rate limit (toàn cục 1200/phút; holds 60, checkout 20, queue 30), CORS, correlation-id, giới hạn body 2 MB, chặn `/internal`, `/metrics`.
87. ⭐ **Xác thực JWT ở đâu?** → Ở từng service bằng auth-guard (RS256, JWKS cache 600 s, clockTolerance 5 s), không ở Kong. Lý do: phòng thủ theo chiều sâu, service tự kiểm quyền và tenant.
88. DB-less là gì? → Cấu hình nằm trong file kong.yml khai báo; không cần DB riêng cho Kong; review được qua git.
89. Rate limit theo IP sau Cloudflare tunnel? → `KONG_TRUSTED_IPS` + header `CF-Connecting-IP`.
90. `policy: local` có vấn đề gì? → Mỗi node Kong đếm riêng; nhiều node thì giới hạn thực tế nhân lên. 1 node thì không sao.
91. Chống IDOR khi xem đơn? → `WHERE id AND user_id`, không khớp trả 404 (`order-read.ts:27-41`).
92. Mật khẩu lưu thế nào? → Argon2id m=65536, t=3, p=1 (Sơn).
93. Refresh token? → Xoay vòng; dùng lại token cũ → thu hồi cả family (Sơn).
94. Dịch vụ nội bộ gọi nhau xác thực thế nào? → `X-Internal-Key`; Kong chặn `/internal` từ ngoài.
95. Secret quản lý thế nào? → Biến môi trường / file, không commit; `.env.example` chỉ có giá trị mẫu.

## H. Giám sát và kiểm thử tải (10) → [17](17_OBSERVABILITY.md)

96. ⭐ **Ba trụ cột quan sát?** → Metric (Prometheus), log (Loki qua Alloy), trace (OTel → Jaeger); liên kết bằng trace_id/request_id.
97. RED là gì? → Rate, Errors, Duration cho từng endpoint.
98. Có cảnh báo không? → Chưa có alerting (thừa nhận).
99. ⭐ **Kết quả load test?** → 5.000 VU: **không bán trùng (oversell 0)**; độ trễ chưa đạt vì máy sinh tải và hệ thống dùng chung 1 máy; báo cáo ghi "Chưa nghiệm thu". Smoke 100 VU p95 230,86 ms.
100.  Vì sao không đạt p95? → 86% lỗi là lỗi kết nối phía máy sinh tải trên cùng host; cần tách máy k6 và nhiều node.
101.  Kịch bản S1 đo gì? → Nhiều VU tranh một tập ghế; đếm 201/409/oversell.
102.  Log có PII không? → Logger pino che trường nhạy cảm; AI không log văn bản hỏi đáp.
103.  Trace xuyên Kafka? → trace_id nằm trong envelope message.
104.  Dashboard nào? → RED, System, Business, Logs, AI (Bảng 3.2).
105.  Đo được gì trên dashboard AI? → Token, độ trễ LLM, tỉ lệ hạ cấp, PII bị che…

## I. AI (15) → [18](18_AI_GOI_Y_LAI.md), [19](19_AI_RAG_VA_TIM_KIEM_NNTN.md)

106. ⭐ **Gợi ý hoạt động thế nào?** → 0,6·content + 0,3·đồng mua (Ochiai) + 0,1·thịnh hành (suy giảm 72 h); tính sẵn mỗi 600 s, top 20.
107. ⭐ **Cold start?** → Thể loại ưa thích → thịnh hành → sắp diễn ra.
108. ⭐ **HR@10 bao nhiêu, so với gì?** → 17,47% so với Popularity 3,87%, Random 0,14% (UCI).
109. Vì sao không dùng trọng số grid tốt hơn? → UCI dày giao dịch; sự kiện mới ít đồng mua.
110. ⭐ **RAG hoạt động thế nào?** → Che PII → chặn injection → truy xuất lai RRF → ngưỡng → Gemini temp 0,1 → hậu kiểm trích dẫn và số → hạ cấp nếu lỗi.
111. ⭐ **Chống bịa?** → Ngưỡng + `KHONG_CO_THONG_TIN` + hậu kiểm; trung thực 1,94/2.
112. Prompt injection? → Regex Việt/Anh không dấu, bọc dữ liệu trong thẻ và vô hiệu `<>`, LLM không có tool, hậu kiểm. 0/5 câu bị làm theo.
113. Dữ liệu cá nhân có gửi Gemini không? → Không: tra cứu vé/đơn bằng công cụ chỉ đọc, trả theo mẫu.
114. Gemini sập? → RETRIEVAL_ONLY / tìm từ khóa; không trả 500.
115. Chi phí? → Bậc miễn phí; trần 200.000 token/ngày; eval 72 câu dùng khoảng 24% trần.
116. Tìm kiếm ngôn ngữ tự nhiên? → LLM chỉ tách 6 trường lọc; zod + hậu kiểm; 90,0% so với 6,7% baseline.
117. Vì sao không text-to-SQL? → An toàn: không cho LLM chạm DB.
118. pgvector index gì? → HNSW, cosine, 768 chiều.
119. Embedding model? → `gemini-embedding-2`.
120. RRF kém hơn vector, sao vẫn dùng? → Đường lùi khi không embed được; hướng sửa là unaccent.

## J. Hỏi chéo phần Sơn (5) → [20](20_PHAN_CUA_SON_CAN_BIET.md)

121. Vé được phát khi nào? → OrderConfirmed.
122. QR động? → TOTP SHA1 30 s, verify ±30 s.
123. Soát vé offline? → Gói RSA-OAEP + AES-GCM 4 giờ; đồng bộ: lô đến trước ACCEPTED.
124. Bán lại trả tiền qua đâu? → Payment chung `purpose=RESALE`; escrow 24 h sau sự kiện.
125. Giới hạn theo CCCD? → Chưa nối (thừa nhận).

## K. Phản biện (12) — chuẩn bị kỹ

126. ⭐ **"Over-engineering: đồ án mà làm 10 service, Kafka, Kong…?"** → Bài toán chính (mở bán chớp nhoáng, thanh toán bên ngoài, sàn bán lại) thực sự cần các cơ chế này; mỗi thành phần gắn với một rủi ro cụ thể (Bảng 1.4, H1.2). Thừa nhận: notification/merch có thể gộp; nhóm chọn làm đầy đủ để học và chứng minh mẫu thiết kế. Có test chứng minh từng cơ chế.
127. ⭐ **"Chạy trên 1 máy thì microservices còn ý nghĩa gì?"** → Ý nghĩa nằm ở ranh giới và độc lập triển khai; prod compose đã tách 5 cụm DB. Thừa nhận: mở rộng ngang chưa được kiểm chứng (3.7.2).
128. ⭐ **"Sao không 2PC / XA?"** → Xem câu 31; thêm: kafkajs và VNPay không hỗ trợ XA.
129. ⭐ **"AI có cần không hay chỉ để cho có?"** → Gợi ý tăng HR@10 từ 3,87% lên 17,47%; trợ lý giảm tải hỗ trợ; tìm kiếm hiểu "cuối tuần này dưới 500k". Không nằm trên đường mua vé, AI lỗi không ảnh hưởng bán vé.
130. ⭐ **"Dữ liệu tổng hợp thì đánh giá có giá trị gì?"** → Vì thế mới thêm UCI (giao dịch thật); kết quả tổng hợp chỉ để kiểm tra pipeline. Thừa nhận chưa có dữ liệu người dùng thật.
131. ⭐ **"Online Retail II là bán lẻ, liên quan gì sự kiện?"** → Dùng để kiểm chứng thuật toán đồng mua trên giao dịch thật; không khẳng định hiệu quả trên sự kiện. Nó cũng giải thích vì sao grid chọn β cao mà production không theo.
132. ⭐ **"Load test chưa đạt thì sao nói chịu tải?"** → Mục tiêu đúng đắn (không bán trùng) đã đạt dưới 5.000 VU; mục tiêu độ trễ chưa nghiệm thu, được ghi trung thực; lỗi chủ yếu do giới hạn máy sinh tải.
133. ⭐ **"Có dùng AI để viết code không?"** → Trả lời trung thực: có dùng trợ lý AI hỗ trợ (ghi rõ trong repo: AGENTS.md, quy trình task/PR, run report). Mọi thay đổi qua PR, có test, có review; em hiểu và giải thích được từng cơ chế (demo đọc code trực tiếp).
134. "Bảo đảm em hiểu code chứ không phải AI viết?" → Đề nghị hội đồng chỉ một file bất kỳ để giải thích; trình bày Lua hold_seats từng dòng.
135. "Redis Lua chặn đơn luồng, có thành nút cổ chai?" → Mỗi script vài chục µs; hash tag theo sự kiện nên Cluster chia tải theo sự kiện; phòng chờ giới hạn tốc độ vào.
136. "Sao không dùng SELECT FOR UPDATE trong DB cho đơn giản?" → Đúng đắn thì được, nhưng mọi lượt giữ ghế sẽ là transaction DB + khóa hàng; đỉnh mở bán làm cạn connection pool. Redis lọc trước, DB chỉ nhận checkout.
137. "Kafka 1 broker thì khác gì không dùng?" → Vẫn có lợi ích tách rời, replay, consumer group; HA là việc triển khai.

## L. Quy trình và nhóm (3)

138. Chia việc thế nào? → Theo CODEOWNERS: Tuấn hạ tầng + booking/payment/finance/AI; Sơn identity/event/ticket/resale; Vũ frontend + merch/notification.
139. Kiểm soát chất lượng? → Mỗi task 1 nhánh 1 PR; lint, typecheck, unit, Testcontainers, concurrency test; run report.
140. Khó nhất là gì? → Bảo đảm không bán trùng khi Redis và DB có thể lệch nhau (fencing bằng marker, `uq_seat_active`, `order_saga_work`) và xử lý thanh toán đến muộn.
