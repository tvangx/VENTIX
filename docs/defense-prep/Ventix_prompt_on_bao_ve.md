# Bộ prompt ôn bảo vệ đồ án Ventix (dùng với Claude Code)

## Cách dùng

1. Trong repo, tạo thư mục `docs/defense-prep/` rồi chép file báo cáo vào đó với tên `BaoCao_DATN.pdf`.
2. Commit hoặc stash code trước khi chạy. Chạy xong, gõ `git status` để chắc chắn agent chỉ tạo file trong `docs/defense-prep/`.
3. Mở Claude Code ở thư mục gốc repo và dán **PROMPT 1**. Việc này sẽ chạy lâu. Nếu bị ngắt giữa chừng, gõ: `Tiếp tục theo docs/defense-prep/_progress.md`.
4. Học theo file `00_LO_TRINH_3_NGAY.md` mà agent tạo ra. Thứ tự là: phần mình làm → kiến thức nền → đồ án.
   - Hình nào trong báo cáo chưa hiểu: dùng **PROMPT 4**.
   - Đoạn code nào chưa hiểu: dùng **PROMPT 3**.
   - Luyện vấn đáp (tối ngày 2 và cả ngày 3): dùng **PROMPT 2**.

---

## PROMPT 1 — Tạo bộ tài liệu ôn tập ánh xạ vào code

===== BẮT ĐẦU PROMPT 1 =====

Bạn là kỹ sư phần mềm cấp cao, đồng thời là người hướng dẫn tôi ôn bảo vệ đồ án. Tôi là Nguyễn Văn Tuấn, nhóm trưởng đồ án tốt nghiệp **Ventix**. Đây là nền tảng phân phối vé và vật phẩm sự kiện, có sàn vé thứ cấp và các chức năng AI, xây dựng theo kiến trúc microservices. 3 ngày nữa tôi bảo vệ trước hội đồng. Nhiệm vụ của bạn là tạo bộ tài liệu giúp tôi: (1) biết rõ phần mình làm gồm những gì; (2) học kiến thức nền trước; (3) hiểu từng công nghệ được vận dụng và hoạt động thế nào trong đồ án; (4) hiểu các biểu đồ trong báo cáo và ánh xạ chúng sang code; (5) ánh xạ được mọi nội dung báo cáo sang code; (6) nắm chắc nghiệp vụ.

### 1. Bối cảnh

- **Báo cáo:** `docs/defense-prep/BaoCao_DATN.pdf`, khoảng 100 trang. Đọc hết trước khi làm việc khác. Báo cáo là phần nghiệp vụ và thiết kế mà nhóm đã phân tích trước khi code. **Code mới là sự thật về cài đặt.**
- **Hình trong báo cáo:** các biểu đồ UML, ERD, sơ đồ kiến trúc **không có trong phần chữ** trích từ PDF. Phải mở trang PDF dưới dạng ảnh (Read với tham số `pages`) mới xem được. Số hiệu hình trong báo cáo có chỗ bị trùng (ví dụ có hai "Hình 1.6", hai "Hình 2.7"), nên khi nhắc tới một hình luôn ghi kèm **số trang**.
- **Stack (cần xác minh lại trong repo):** monorepo pnpm + Turborepo; NestJS + Prisma; PostgreSQL (database-per-service); Redis (Lua, sorted set, pub/sub); Kafka; Kong; React web; Staff PWA; ai-service (pgvector, Gemini); Prometheus, Grafana, Loki, Jaeger, Grafana Alloy, OpenTelemetry.
- **Cách tôi đã làm:** phần lớn code do AI sinh ra ("vibe code"), nên tôi chưa hiểu sâu. Hội đồng có thể hỏi sâu cả nghiệp vụ lẫn kỹ thuật. Họ có thể chỉ vào một câu, một bảng hay một hình trong báo cáo rồi bảo tôi mở code chỗ cài đặt.
- **Phần tôi phụ trách (Bảng 3.1 trong báo cáo):** hạ tầng và monorepo; Kong; Kafka; Redis; giám sát (observability); booking-service (phòng chờ, giữ ghế, Saga); payment-service; finance-service; ai-service; thư viện `packages/outbox-inbox`.
- **Phần tôi duyệt chéo** (của bạn Sơn: identity, event, ticket, resale): tôi cần hiểu ở mức trung bình, tập trung vào chỗ các service này giao tiếp với service của tôi.

### 2. Sau khi học xong, tôi phải làm được

1. **Biết rõ phần mình làm**: gồm chức năng nào, dùng công nghệ gì, nằm ở thư mục nào, gắn với ca sử dụng, yêu cầu chức năng, hình và mục nào trong báo cáo.
2. **Có nền kiến thức trước khi vào đồ án**: hiểu các khái niệm nền (giao dịch, tranh chấp đồng thời, nhất quán dữ liệu, idempotency, hàng đợi thông điệp, chữ ký số, ký hiệu UML…) đủ để đọc các phần sau mà không bị hổng.
3. Giải thích **bản chất** từng công nghệ: nó sinh ra để giải quyết vấn đề gì, cơ chế bên trong ra sao, có phương án thay thế nào, đánh đổi là gì. Sau đó là **cách nó được vận dụng** và **nó chạy thế nào** trong Ventix.
4. Kể trôi chảy **toàn bộ nghiệp vụ**: BTC tạo sự kiện → duyệt → mở bán → phòng chờ → giữ ghế → thanh toán → phát hành vé → soát vé → bán lại → hủy sự kiện và hoàn tiền → ghi sổ, đối soát, chi trả cho BTC. Với mỗi quy tắc nghiệp vụ, biết **lý do** và **điều gì xảy ra nếu bỏ nó**.
5. **Đọc hiểu và tự vẽ lại các biểu đồ** trong báo cáo liên quan tới phần tôi, giải thích được từng ký hiệu, và chỉ ra từng thành phần của hình nằm ở đâu trong code.
6. **Ánh xạ báo cáo → code**: hội đồng chỉ vào câu, bảng, công thức hay bước nào trong đặc tả ca sử dụng thì tôi mở được đúng file, hàm, dòng tương ứng.
7. Trả lời được các câu "nếu… thì sao?" về lỗi, tranh chấp đồng thời và sự cố hạ tầng.
8. Biết chỗ nào **code khác báo cáo hoặc chưa làm**, để trả lời trung thực mà không bị hỏi vặn.

### 3. Quy tắc bắt buộc

1. **Chỉ đọc code.** Không sửa, xóa hay format file nào ngoài `docs/defense-prep/`. Không chạy lệnh làm thay đổi trạng thái (migrate, seed, `docker compose down -v`, git commit/push…). Được chạy lệnh chỉ đọc (`ls`, `rg`, `cat`, `git log`). Muốn chạy test hoặc khởi động hệ thống thì hỏi tôi trước.
2. **Mọi khẳng định về cài đặt phải trích dẫn** theo dạng `đường/dẫn/file.ts:120-145`. Không tìm thấy thì ghi `⚠️ KHÔNG TÌM THẤY TRONG CODE`. Tuyệt đối không đoán hay bịa.
3. **Luôn tách 3 lớp:** (a) báo cáo viết gì (ghi số mục, số trang); (b) code thực sự làm gì; (c) lý thuyết hoặc chuẩn ngành. Khi (a) khác (b), ghi vào file `08_CHENH_LECH_BAO_CAO_VS_CODE.md`.
4. **Học nền trước, đi sâu sau:** mỗi file chuyên sâu mở đầu bằng mục "Cần biết trước", liên kết về các khái niệm trong `02_NEN_TANG_KIEN_THUC.md`.
5. Gặp **bug thật** thì không sửa. Ghi vào file 08, kèm mức độ, cách tái hiện và đề xuất sửa (diff gợi ý) để tôi tự quyết định.
6. **Viết tiếng Việt**, thuật ngữ tiếng Anh để trong ngoặc ở lần đầu xuất hiện. Viết cho người biết lập trình cơ bản nhưng chưa vững hệ phân tán. Trình tự giải thích: vấn đề → ví dụ cụ thể bằng dữ liệu Ventix (ghế A-06, đơn 450.000đ, IPN gửi 2 lần…) → cơ chế → code. Được dùng ẩn dụ, nhưng phải kèm giải thích chính xác.
7. Mỗi đoạn code trích vào tài liệu dài **tối đa khoảng 40 dòng**, chỉ lấy phần cốt lõi, có chú thích tiếng Việt cho từng dòng quan trọng. Giữ nguyên tên hàm và biến như trong code.
8. Vẽ luồng và trạng thái bằng **Mermaid** (sequenceDiagram, stateDiagram-v2, flowchart, erDiagram, classDiagram). Sơ đồ phải khớp với **code**. Nếu hình trong báo cáo khác code thì vẽ theo code và ghi rõ chỗ khác.
9. **Số liệu cấu hình** (TTL, số partition, tốc độ cho vào, ngưỡng, trọng số, chu kỳ job…) phải lấy từ code, config hoặc `.env.example`, có ghi nguồn và so với số trong báo cáo.
10. Không đưa link tài liệu nếu không chắc nó tồn tại. Ưu tiên tài liệu chính thức (Redis, Kafka, Kong, VNPay, OpenTelemetry, Prometheus) và các sách trong mục Tài liệu tham khảo của báo cáo. Chỉ ghi số chương khi chắc chắn.
11. Đặt chất lượng lên trước độ dài: mỗi phần đủ sâu để trả lời được 3 tầng câu hỏi đào sâu, nhưng không lan man.

### 4. Cách làm việc

**Giai đoạn 0 — Khảo sát (chưa viết bài giảng):**

- Đọc toàn bộ báo cáo. Lập danh sách **mọi hình và bảng** kèm số trang. Mở trang PDF để xem các hình.
- Lập danh mục: cấu trúc repo; từng service (entrypoint, module, controller, consumer, job định kỳ); schema Prisma và **migration SQL** (đặc biệt các unique index có điều kiện, câu lệnh REVOKE); các file `.lua`; cấu hình Kong; docker compose; khai báo topic Kafka; cấu hình Prometheus, Grafana, Loki, Alloy, Jaeger; test có sẵn; script load test (k6…); `docs/adr`; `docs/test-reports`.
- Nếu repo lớn, dùng subagent khảo sát song song từng service. Mỗi subagent trả về: file quan trọng, hàm chính, endpoint, event Kafka phát và nhận, bảng DB, job nền.
- Ghi kết quả vào `docs/defense-prep/_inventory.md`. Tạo `docs/defense-prep/_progress.md` liệt kê các file sẽ viết và trạng thái từng file. Sau đó làm tiếp luôn, không cần chờ tôi, trừ khi gặp điểm mơ hồ quan trọng.

**Thứ tự viết:** 01 → 02 → 03 → 04 → 05 → 10…19 → 20 → 06 → 07 → 08 → 30…33 → 00 (viết lộ trình cuối cùng). Trong lúc viết các file 10–19, ghi dồn các dòng ánh xạ vào 07 và các chỗ chênh lệch vào 08, cuối cùng mới hoàn thiện hai file này. Viết xong file nào thì cập nhật `_progress.md` ngay, để nếu hết ngữ cảnh giữa chừng có thể làm tiếp.

### 5. Danh sách file cần tạo (trong `docs/defense-prep/`)

| File                                | Nội dung                                                  |
| ----------------------------------- | --------------------------------------------------------- |
| `00_LO_TRINH_3_NGAY.md`             | Lộ trình học 3 ngày                                       |
| `01_PHAN_CUA_TOI.md`                | Phần tôi làm gồm những gì, công nghệ gì, nằm ở đâu        |
| `02_NEN_TANG_KIEN_THUC.md`          | **Danh sách khái niệm nền cần học trước** khi vào đồ án   |
| `03_BAN_DO_HE_THONG.md`             | Bản đồ service, DB, topic, giao tiếp                      |
| `04_NGHIEP_VU_CHUYEN_SAU.md`        | Nghiệp vụ chi tiết, lý do của từng quy tắc, dòng tiền     |
| `05_TRACE_MOT_DON_HANG.md`          | Lần theo một đơn hàng qua toàn hệ thống                   |
| `06_BIEU_DO_ANH_XA_CODE.md`         | **Từng hình trong báo cáo → cách đọc → ánh xạ sang code** |
| `07_MA_TRAN_BAO_CAO_SANG_CODE.md`   | **Mục, bảng, công thức, bước ca sử dụng → code**          |
| `08_CHENH_LECH_BAO_CAO_VS_CODE.md`  | Chỗ code khác báo cáo, bug, chỗ chưa làm                  |
| `10_REDIS_PHONG_CHO_GIU_GHE.md`     | Redis, phòng chờ, Lua giữ ghế, giới hạn vé                |
| `11_BOOKING_SAGA_MAY_TRANG_THAI.md` | Saga điều phối, máy trạng thái đơn                        |
| `12_OUTBOX_INBOX.md`                | Transactional Outbox, Inbox, idempotency                  |
| `13_KAFKA.md`                       | Kafka trong Ventix                                        |
| `14_PAYMENT_VNPAY.md`               | Tích hợp VNPay, IPN, hoàn tiền, đối soát                  |
| `15_FINANCE.md`                     | Sổ cái, doanh thu, chi trả, nhật ký kiểm toán             |
| `16_KONG.md`                        | Cổng API, JWT, rate limit, bảo mật header                 |
| `17_OBSERVABILITY.md`               | Metrics, logs, traces, dashboard                          |
| `18_AI_GOI_Y_LAI.md`                | Hệ gợi ý lai và kết quả đánh giá                          |
| `19_AI_RAG_VA_TIM_KIEM_NNTN.md`     | Trợ lý RAG, guardrail, tìm kiếm ngôn ngữ tự nhiên         |
| `20_PHAN_CUA_SON_CAN_BIET.md`       | Identity, event, ticket, resale ở mức trung bình          |
| `30_NGAN_HANG_CAU_HOI.md`           | Ít nhất 120 câu hỏi kèm ý trả lời                         |
| `31_KICH_BAN_DEMO.md`               | Các demo trực tiếp chứng minh tính đúng                   |
| `32_CHEAT_SHEET.md`                 | 1–2 trang con số, công thức cần thuộc                     |
| `33_MO_CODE_NHANH.md`               | Bảng "hội đồng bảo mở code X → mở file nào"               |

### 6. Khuôn mẫu cho mỗi file công nghệ (10 → 19)

1. **Cần biết trước**: các khái niệm nền (liên kết tới mục trong 02), kèm 3 câu tự kiểm tra nhanh. Chưa trả lời được thì quay lại 02.
2. **Tóm tắt 30 giây**: câu trả lời khi hội đồng hỏi "em dùng X để làm gì?".
3. **Bản chất**: vấn đề gốc → khái niệm cốt lõi → cơ chế bên trong (đủ sâu, ví dụ Redis thực thi lệnh đơn luồng nên script Lua chạy nguyên tử; Kafka là log chỉ ghi thêm, có offset và consumer group) → bảng so sánh các phương án thay thế và lý do không chọn.
4. **Vận dụng vào Ventix**: công nghệ này giải quyết bài toán nghiệp vụ nào của Ventix, đặt ở đâu trong kiến trúc. Kèm bảng `Khái niệm | Vị trí code (file:dòng) | Vai trò`.
5. **Hoạt động thế nào trong Ventix**: đọc code cốt lõi (trích đoạn, chú thích từng dòng), rồi giải thích luồng chạy với dữ liệu mẫu.
6. **Sơ đồ Mermaid** khớp với code.
7. **Liên hệ báo cáo**: các mục, hình, bảng, công thức trong báo cáo nói về phần này (có số trang), liên kết sang các dòng tương ứng trong 06 và 07.
8. **Kịch bản lỗi và tranh chấp đồng thời**: bảng `Tình huống | Hệ thống phản ứng thế nào (dẫn code) | An toàn chưa | Nếu chưa thì rủi ro gì`. Tối thiểu 5 tình huống.
9. **Cấu hình và con số**: giá trị thực tế, nguồn, so với báo cáo.
10. **Giới hạn và điểm yếu**: cách trả lời trung thực, hướng cải tiến.
11. **Câu hỏi hội đồng**: 10–15 câu chia 3 mức _Cơ bản / Đào sâu / Bẫy_. Mỗi câu có đáp án gợi ý ngắn gọn, dẫn code.
12. **Tự kiểm tra**: 3–5 việc tôi phải làm được mà không nhìn tài liệu (vẽ lại, viết lại, giải thích). Thêm 1–2 thao tác tự xác minh trên máy, ví dụ `redis-cli MONITOR` khi giữ ghế, hay `kafka-console-consumer` để xem một topic.

### 7. Danh sách điểm cần kiểm tra trong code (bắt buộc kiểm, ghi kết quả vào các file liên quan và vào file 08)

**Redis và phòng chờ**

1. Nội dung thật của `hold_seats.lua`; ghế đã bán có được ghi giá trị `S` không TTL không; có dùng hash tag `{evt:ID}` không.
2. Có job dựng lại khóa ghế từ `seat_allocations` sau khi Redis khởi động lại không, và job đó chạy khi nào.
3. Khi nhả ghế, code có kiểm tra đúng người đang giữ không, để tránh nhả nhầm ghế của người khác.
4. Khóa giới hạn vé `limit:{evt:ID}:<kycHash>`: người chưa xác minh CCCD thì dùng khóa gì? Có kẽ hở nào cho một người tạo nhiều tài khoản không?
5. Phòng chờ có dùng `ZADD NX` không. Job cấp quyền vào mỗi giây: nếu chạy nhiều bản sao booking-service thì job có bị chạy trùng không (có leader lock không)?
6. Vé vào cửa (admission token) được kiểm tra ở đâu? Gọi thẳng API giữ ghế mà không qua phòng chờ thì có bị chặn không? Token hết hạn đúng lúc đang thanh toán thì sao?
7. Sơ đồ ghế thời gian thực: pub/sub có gộp lô 0,5–1 giây như báo cáo không; dùng SSE hay Socket.IO.
8. Vé không đánh số ghế: có câu lệnh cập nhật có điều kiện `sold + q <= total` không.

**Saga và đơn hàng** 9. Liệt kê **đầy đủ trạng thái và các chuyển trạng thái có trong code**, rồi vẽ stateDiagram từ code. Mọi chuyển trạng thái có dùng cập nhật có điều kiện kèm `version` không. 10. Tiến trình quét đơn quá hạn có dùng thời gian của DB không, chạy bao lâu một lần. 11. **Race quan trọng nhất:** IPN báo thanh toán thành công đến **sau** khi đơn đã EXPIRED và ghế đã nhả, có thể người khác đã giữ ghế đó. Code xử lý thế nào: tự hoàn tiền, cho CONFIRMED đè lên, hay bỏ qua? Nếu chưa xử lý thì ghi vào file 08 với mức _Nghiêm trọng_, kèm cách trả lời hội đồng. 12. Idempotency-Key: gửi lại cùng key nhưng payload khác thì sao? 13. Tồn kho vật phẩm trong Saga (giữ → chốt → trả); `StockRejected` dẫn tới đơn FAILED như thế nào; có bước bù trừ nào bị thiếu không.

**Outbox và Inbox** 14. Bản ghi outbox có thật sự được ghi **trong cùng `prisma.$transaction`** với thay đổi nghiệp vụ không. 15. Relay đọc có dùng `FOR UPDATE SKIP LOCKED` không. Relay gửi Kafka xong nhưng chết trước khi cập nhật `published_at` thì sự kiện bị gửi lại, và Inbox có chặn được không? 16. Khi chạy nhiều relay song song, các sự kiện cùng `order_id` có thể bị đảo thứ tự không? Code có xử lý không? 17. Insert vào `processed_events` và xử lý nghiệp vụ có nằm trong **cùng một transaction** không? Nếu không thì lỗi xảy ra ở giữa sẽ làm mất sự kiện hoặc xử lý trùng. 18. Offset Kafka được commit trước hay sau khi xử lý; có dọn bảng outbox và `processed_events` không.

**Kafka** 19. Thư viện client đang dùng; cấu hình producer (acks, idempotent); groupId của từng service; số partition thực tế; retry/backoff; DLQ; chạy KRaft hay ZooKeeper; thời gian lưu (retention).

**Payment (VNPay)** 20. Cách tạo URL thanh toán: sắp xếp tham số, encode, HMAC-SHA512, `vnp_Amount` nhân 100, `vnp_TxnRef`, `vnp_ExpireDate`. 21. Thứ tự các bước kiểm tra trong IPN; các mã RspCode (00/01/02/04/97/99); unique `provider_txn_id`; có lưu `raw_payload` không. 22. Nếu IPN không bao giờ tới: có job truy vấn trạng thái giao dịch hoặc đối soát không? Môi trường dev nhận IPN bằng cách nào (ngrok, tunnel, gọi giả lập)? Hoàn tiền gọi API thật hay giả lập? Hoàn tiền theo lô khi hủy sự kiện được cài tới đâu?

**Finance** 23. Sổ cái có ghi theo **bút toán kép** không (tổng nợ = tổng có). Doanh thu được ghi nhận lúc nào. Phí nền tảng tính ở đâu, bao nhiêu phần trăm. Chi trả cho BTC hoạt động thế nào. Hoàn tiền được ghi bằng bút toán đảo hay bằng cách sửa/xóa bản ghi. 24. Chuỗi băm của `audit_logs`: cách tính; nếu nhiều request ghi cùng lúc thì chuỗi có bị gãy không (có khóa hoặc ghi tuần tự không); có hàm kiểm tra chuỗi không; REVOKE UPDATE/DELETE nằm ở migration nào. 25. Doanh thu vé và doanh thu vật phẩm có thực sự được tách riêng để phục vụ thuế GTGT và hóa đơn không.

**Kong** 26. Cấu hình declarative (`kong.yml`). Plugin xác minh JWT RS256 dùng khóa nào (lấy từ JWKS hay khai báo tĩnh). Rate limiting chạy policy gì, giới hạn bao nhiêu. Plugin nào gắn user id và org id vào header. 27. **Kong có xóa header `X-User-Id`/`X-Org-Id` do client tự gửi lên không?** Nếu không thì người dùng có thể giả mạo danh tính. Kiểm tra thêm: chặn `/metrics` từ bên ngoài, CORS, route `/api/ai`. Các service có thật sự kiểm tra lại quyền theo vai trò và theo tổ chức không.

**Observability** 28. Middleware prom-client: bucket của histogram, cách chuẩn hóa route để tránh bùng nổ nhãn (cardinality). Pino redact những trường nào. Cách khởi tạo OpenTelemetry SDK. 29. `traceparent` có được lưu vào outbox và khôi phục ở consumer không, tức là trace có thật sự nối liền qua Kafka không. 30. Cấu hình scrape của Prometheus, Alloy, nhãn Loki, Jaeger; 5 file JSON dashboard; có alert rule nào không.

**AI** 31. Đối chiếu **mọi tham số** với báo cáo: trọng số 0,6/0,3/0,1; chu kỳ bán rã 72h; trọng số tương tác 3/2/1; cửa sổ 30 ngày; job 600s; top 20 hàng xóm; lô vector 200/50/nghỉ 30s; đoạn 1.200 ký tự; mỗi nhánh lấy top 20; RRF k=60; lấy top 5; ngưỡng cosine 0,6 hoặc độ phủ từ khóa 0,5; temperature 0,1; lịch sử 4 cặp; lưu 30 ngày; tối thiểu 3 người mua chung; nội dung = 0,5 TF-IDF + 0,5 embedding. 32. Tên model embedding và LLM thật sự dùng; vector có 768 chiều không; có chỉ mục HNSW không; tsvector dùng cấu hình ngôn ngữ nào cho tiếng Việt; circuit breaker và timeout. 33. Script đánh giá và dataset có trong repo không; có tái hiện được Bảng 3.10–3.12 không. Giải thích vì sao lưới trọng số có đúng 66 bộ (bước 0,1, α+β+γ=1), và vì sao không chọn bộ (0,2/0,8/0,0) dù cho kết quả tốt hơn.

**Kiểm thử** 34. Có test nào cho tranh chấp ghế đồng thời, IPN gửi trùng, Inbox nhận trùng không. Có script load test không. Trong `docs/test-reports` có gì. Báo cáo đặt mục tiêu p95 < 300 ms: đã đo chưa?

### 8. Yêu cầu nội dung riêng từng file

**`00_LO_TRINH_3_NGAY.md`** — chia theo buổi (sáng/chiều/tối). Mỗi buổi ghi: đọc file nào, học xong phải làm được gì, tự kiểm tra ra sao. Hình nào liên quan tới module đang học thì học luôn phần hình đó trong 06. Khung gợi ý, có thể điều chỉnh theo thực tế code nhưng phải nói rõ lý do:

- Ngày 1 — sáng: 01, 02 (phần ★★★), 03 · chiều: 04, 05 · tối: 10, 11 cùng các hình liên quan trong 06
- Ngày 2 — sáng: 12, 13 · chiều: 14, 15, 20 · tối: 18, 19
- Ngày 3 — sáng: 16, 17, ôn lại toàn bộ hình ★★★ trong 06 và tự vẽ lại · chiều: 07, 08, 30, 31, 33 · tối: 32 và vấn đáp thử

**`01_PHAN_CUA_TOI.md`** — trả lời câu "phần mình làm gồm những gì":

- Bảng tổng quan, mỗi dòng là một phần (hạ tầng và monorepo, Kong, Kafka, Redis, observability, booking-service, payment-service, finance-service, ai-service, outbox-inbox), các cột: mục đích nghiệp vụ hoặc kỹ thuật; chức năng cụ thể đã có trong code; công nghệ và thư viện dùng; thư mục, file chính; ca sử dụng, mã FR, hình, mục báo cáo liên quan; service nó phụ thuộc và service phụ thuộc vào nó; mức độ hội đồng dễ hỏi.
- Sơ đồ Mermaid toàn hệ thống, tô đậm phần của tôi.
- Danh sách endpoint REST của các service tôi làm (method, path, guard và vai trò, mô tả), các event Kafka chúng phát và nhận, các job nền.
- Phần giáp ranh: chỗ phần tôi nối với phần của Sơn và Vũ.
- Kết thúc bằng danh sách công nghệ tôi cần học, liên kết sang 02.

**`02_NEN_TANG_KIEN_THUC.md`** — học **trước** khi vào đồ án. File này chỉ minh họa ngắn bằng Ventix, không đi sâu.

- Mỗi khái niệm gồm: tên tiếng Việt (tiếng Anh) | định nghĩa 1–2 câu dễ hiểu | vì sao cần (giải quyết vấn đề gì) | ví dụ ngắn trong Ventix | đi sâu ở file nào | mức ưu tiên (★★★ bắt buộc / ★★ nên biết / ★ biết tên) | 1 câu tự kiểm tra (đáp án để ở cuối file).
- Sắp theo thứ tự học, tức khái niệm cần trước đứng trước. Có sơ đồ phụ thuộc bằng Mermaid flowchart.
- Có "lộ trình tối thiểu 3 giờ" chỉ gồm các khái niệm ★★★.
- Mỗi nhóm gợi ý 1–2 tài liệu chính thức hoặc chương sách để đọc thêm, chỉ khi chắc chắn.
- Danh sách tối thiểu (bổ sung nếu code dùng thêm):
  - **A. Web và backend cơ bản:** client–server, HTTP/REST, mã trạng thái, phương thức idempotent, header; NestJS (module, controller, provider, DI, guard, interceptor, middleware); Prisma (schema, migration, `$transaction`, raw query); Docker, docker compose; monorepo, pnpm workspace, Turborepo.
  - **B. Đồng thời và cơ sở dữ liệu:** race condition, critical section, tính nguyên tử, khóa bi quan và khóa lạc quan (cột version), deadlock; giao dịch ACID, mức cô lập (isolation level), khóa dòng, `SELECT … FOR UPDATE`, `SKIP LOCKED`; index B-tree, unique index, partial index (index có điều kiện), cập nhật có điều kiện; UUIDv7; lưu tiền bằng `bigint`.
  - **C. Hệ phân tán:** lỗi cục bộ (partial failure), mạng không tin cậy; CAP; nhất quán mạnh và nhất quán cuối cùng; bài toán ghi kép (dual-write); 2PC và vì sao tránh; idempotency; ngữ nghĩa giao nhận (at-most-once, at-least-once, exactly-once); thứ tự thông điệp; lệch đồng hồ; retry, backoff, jitter, timeout, circuit breaker, DLQ, back-pressure.
  - **D. Microservices:** bounded context (DDD), database-per-service, API gateway, giao tiếp đồng bộ và bất đồng bộ, kiến trúc hướng sự kiện, event và command khác nhau thế nào, choreography và orchestration, bản sao dữ liệu chỉ đọc (như `event_snapshots`), service không trạng thái và mở rộng ngang.
  - **E. Bảo mật và mật mã:** băm, mã hóa, ký số khác nhau thế nào; SHA-256; HMAC; AES-GCM (mã hóa có xác thực); mật mã khóa bất đối xứng, RS256; cấu trúc JWT, access token và refresh token, JWKS; Argon2id; thuật toán rate limit (token bucket, fixed window, sliding window); PII; OWASP cơ bản.
  - **F. Redis và lý thuyết hàng đợi:** lưu trên bộ nhớ, thực thi lệnh đơn luồng; các kiểu dữ liệu (string, sorted set, hash, set); TTL, `EX`, `NX`; Lua `EVAL`/`EVALSHA` chạy nguyên tử; pub/sub (gửi xong là quên); RDB/AOF và vì sao Redis có thể mất dữ liệu; Redis Cluster, hash slot, hash tag; keyspace notification không đáng tin; định luật Little; phòng chờ ảo; admission token; tính công bằng.
  - **G. Kafka và mẫu nhắn tin tin cậy:** broker, topic, partition, offset, retention; producer (acks, idempotent, key quyết định partition); consumer group, rebalance, commit offset; thứ tự trong một partition; replication factor, ISR; KRaft; Saga, giao dịch bù (compensation), máy trạng thái, timeout; Transactional Outbox, polling publisher và CDC (Debezium); Inbox, consumer idempotent; mẫu DLQ.
  - **H. Thanh toán và tài chính:** luồng chuyển hướng sang cổng thanh toán; Return URL và IPN (webhook); xác minh chữ ký HMAC-SHA512; webhook idempotent; đối soát; hoàn tiền; PCI-DSS; bút toán kép (nợ/có); sổ cái bất biến và bút toán đảo; ghi nhận doanh thu; escrow; chi trả (payout); phí nền tảng; nhật ký chống sửa đổi bằng chuỗi băm; khái niệm cơ bản về thuế GTGT và hóa đơn điện tử.
  - **I. API gateway (Kong):** reverse proxy; trách nhiệm của gateway; route, service, plugin, consumer; cấu hình declarative; plugin JWT, rate-limiting, request-transformer; ranh giới tin cậy của header.
  - **J. Observability:** giám sát và khả năng quan sát; các loại metric (counter, gauge, histogram, summary); phân vị p50/p95/p99; RED và USE; Prometheus kéo dữ liệu (scrape); PromQL cơ bản (`rate`, `histogram_quantile`); cardinality; log có cấu trúc; nhãn của Loki; distributed tracing (trace, span, lan truyền ngữ cảnh, W3C `traceparent`); OpenTelemetry (SDK, OTLP, collector); Jaeger; Grafana; Alloy.
  - **K. AI:** tách từ, n-gram, chuẩn hóa Unicode NFC/NFKC; TF-IDF, mô hình không gian vector, độ tương đồng cosine, chuẩn hóa L2; vector nhúng (embedding); hệ gợi ý (dựa trên nội dung, lọc cộng tác theo đối tượng, theo độ phổ biến, lai, khởi đầu lạnh); đồng xuất hiện và hệ số Ochiai; suy giảm hàm mũ, chu kỳ bán rã; đánh giá (chia tập train/test, leave-one-out, HR@K, MRR, coverage, grid search, overfitting); LLM cơ bản (token, temperature, cửa sổ ngữ cảnh, ảo giác); RAG (chia đoạn, vector DB, pgvector, HNSW và tìm kiếm lân cận gần đúng, tìm kiếm toàn văn tsvector/ts_rank, tìm kiếm lai, RRF); guardrail (prompt injection trực tiếp và gián tiếp, che PII, hậu kiểm đầu ra); định tuyến ý định; tool calling và vì sao không cho LLM tự gọi công cụ; circuit breaker cho LLM.
  - **L. UML và mô hình hóa (để đọc biểu đồ trong báo cáo):** biểu đồ ca sử dụng (tác nhân, tổng quát hóa, «include», «extend»); biểu đồ lớp (liên kết, kết tập, hợp thành, bội số, tổng quát hóa; lớp phân tích và lớp thiết kế khác nhau thế nào); biểu đồ tuần tự (lifeline, thông điệp đồng bộ và bất đồng bộ, thông điệp trả về, khung alt/opt/loop); biểu đồ trạng thái (trạng thái, chuyển trạng thái, sự kiện, điều kiện canh); biểu đồ hoạt động, BPMN; ERD (khóa chính, khóa ngoại, bản số quan hệ).

**`03_BAN_DO_HE_THONG.md`** — bảng service (cổng, DB, trách nhiệm, người phụ trách); bảng topic Kafka **lấy từ code** (topic, key, số partition, bên phát, bên nhận, các loại event); bảng ánh xạ DB và 4 cụm PostgreSQL; sơ đồ kiến trúc Mermaid; danh sách mọi lời gọi REST đồng bộ giữa các service (tìm qua HTTP client); các kênh realtime.

**`04_NGHIEP_VU_CHUYEN_SAU.md`** — đây là file quan trọng nhất về nghiệp vụ. Với từng quy trình trong mục 1.2.3 của báo cáo, ghi: tác nhân, tiền điều kiện, các bước, quy tắc nghiệp vụ, **lý do nghiệp vụ của từng quy tắc**, bỏ quy tắc đó thì chuyện gì xảy ra, các trường hợp biên, và quy tắc được cài ở service nào (dẫn code). Bắt buộc có:

- Giữ ghế 10 phút; nguyên tắc "tất cả hoặc không"; giới hạn vé theo CCCD; phòng chờ và admission token; định luật Little; sơ đồ ghế bất biến sau khi công bố; hạng vé, đợt mở bán, quota; vé không đánh số.
- Ý nghĩa nghiệp vụ của từng trạng thái đơn (PENDING, AWAITING_PAYMENT, CONFIRMED, EXPIRED, FAILED, CANCELLED, REFUNDED) và khác biệt giữa FAILED, EXPIRED, CANCELLED; idempotency key; vì sao tách tiền vé và tiền vật phẩm; voucher; combo.
- Return URL và IPN khác nhau thế nào, vì sao chỉ tin IPN; thanh toán đến muộn sau khi đơn hết hạn; hoàn tiền toàn phần và hoàn tiền theo lô khi hủy sự kiện.
- **Dòng tiền**: người mua → nền tảng → BTC; phí nền tảng; doanh thu ghi nhận lúc nào; ghi sổ khi hoàn tiền; chi trả cho BTC; đối soát với VNPay; nhật ký kiểm toán chuỗi băm. Vẽ sơ đồ dòng tiền cho cả bán sơ cấp và bán lại (có escrow).
- Vòng đời vé; vì sao dùng QR động; cửa sổ chấp nhận ±1 bước; mỗi vé chỉ soát một lần; soát vé ngoại tuyến và rủi ro còn lại.
- Bán lại: trần 120%; đóng băng vé trước khi niêm yết; escrow; chuyển quyền kèm tăng `secret_version`; giải ngân khi người mua soát vé hoặc 24h sau khi sự kiện kết thúc; phí; tranh chấp.
- Hủy sự kiện: chuỗi tác động lên booking, resale, payment, ticket, finance.
- Pháp lý (NĐ 123/2020, NĐ 70/2025, Luật Thuế GTGT 48/2024, Luật An toàn thông tin mạng, PCI-DSS): tác động lên thiết kế, chỗ nào mới thiết kế mà chưa cài. Không tự khẳng định thuế suất cụ thể khi chưa chắc; đánh dấu "cần tự kiểm tra".
- So sánh ở mức khái niệm với TicketBox, Ticketmaster, StubHub (không bịa số liệu).
- Mục "Câu hỏi nghiệp vụ hội đồng hay hỏi": ít nhất 25 câu, có đáp án.

**`05_TRACE_MOT_DON_HANG.md`** — lần theo một đơn cụ thể: người dùng U mua 2 ghế A-05, A-06 và 1 áo size M, thanh toán VNPay thành công. Ở mỗi bước ghi: service, file:dòng, các bảng DB được ghi (trong transaction nào), khóa Redis bị chạm, event Kafka phát ra (topic, key, payload rút gọn), consumer nào nhận và xử lý gì, span tương ứng trong trace. Sau đó viết 4 biến thể: thanh toán thất bại; đơn quá hạn; IPN gửi 2 lần; Redis khởi động lại giữa đợt mở bán.

**`06_BIEU_DO_ANH_XA_CODE.md`** — mỗi hình trong báo cáo: cách đọc → ánh xạ sang code.

- Mở đầu bằng phần **"Cách đọc ký hiệu"** ngắn gọn cho từng loại biểu đồ có trong báo cáo (use case, lớp, tuần tự, trạng thái, ERD, kiến trúc, quy trình), liên kết về nhóm L trong 02.
- Liệt kê **toàn bộ hình** trong báo cáo theo số trang (mở trang PDF để xem). Với mỗi hình:
  - mức ưu tiên: ★★★ hình thuộc phần tôi, phải tự vẽ lại được; ★★ hình liên quan; ★ hình giao diện hoặc tổng quát (chỉ cần một dòng mô tả);
  - loại biểu đồ, hình mô tả điều gì, nên đọc theo thứ tự nào;
  - bảng `Thành phần trong hình | Code tương ứng (file:dòng) | Khớp / Khác / Không có`, theo quy tắc ánh xạ:
    - _Use case:_ ca sử dụng → endpoint, controller, trang frontend; tác nhân → vai trò trong guard RBAC; «include»/«extend» → chuỗi gọi hàm hoặc điều kiện rẽ nhánh.
    - _Biểu đồ lớp phân tích:_ lớp thực thể → model Prisma; thuộc tính → cột; quan hệ → khóa ngoại (cùng DB) hoặc mã tham chiếu kèm event đồng bộ (khác DB); bội số → ràng buộc unique, nullable; hợp thành → xóa theo (cascade).
    - _Biểu đồ lớp thiết kế, ERD:_ bảng, khóa chính, khóa ngoại, index, enum → schema Prisma và migration.
    - _Biểu đồ tuần tự:_ lifeline → service hoặc lớp; mỗi thông điệp → hàm (file:dòng), endpoint HTTP, lệnh Redis hoặc event Kafka (topic); khung alt/opt/loop → nhánh if, vòng lặp; mũi tên nét đứt qua Kafka → producer và consumer.
    - _Biểu đồ trạng thái:_ trạng thái → giá trị enum; chuyển trạng thái → hàm thực hiện câu lệnh cập nhật có điều kiện, kèm event kích hoạt nó; điều kiện canh → mệnh đề WHERE hoặc if.
    - _Kiến trúc, triển khai, pipeline:_ mỗi khối → service trong docker compose hoặc file cấu hình; mỗi mũi tên → kết nối mạng hoặc cấu hình tương ứng.
    - _Quy trình nghiệp vụ (Hình 1.1):_ mỗi bước → ca sử dụng và service xử lý.
  - những chỗ hình khác code (ghi thêm vào 08);
  - 3–5 câu hội đồng có thể hỏi về hình, ví dụ "chỉ thầy thông điệp này trong code", "vì sao quan hệ này là hợp thành", "nhánh alt này xảy ra khi nào".
- Cuối file: danh sách hình ★★★ phải tự vẽ lại không nhìn, mỗi hình kèm phiên bản Mermaid khớp code để tôi so sánh sau khi vẽ. Tối thiểu gồm: phòng thủ nhiều lớp khi mở bán; outbox → Kafka → nhiều dịch vụ; hai người tranh ghế A-06 bằng Lua; quy trình tính điểm gợi ý lai; ba trụ cột quan sát; tuần tự phòng chờ và giữ ghế (UC-07); tuần tự Saga thanh toán (UC-08, UC-09); ERD booking_db; kiến trúc tổng thể; kiến trúc dịch vụ AI; kiến trúc quan sát; trạng thái đơn hàng; đường ống chỉ số, nhật ký, vết; tuần tự hỏi đáp với trợ lý AI (UC-16).

**`07_MA_TRAN_BAO_CAO_SANG_CODE.md`** — khi hội đồng nói "trong báo cáo em viết X, chỉ code cho thầy", tra file này. Mỗi dòng: `Vị trí trong báo cáo (mục, trang) | Nội dung báo cáo (tóm tắt) | Code (file:dòng) | Trạng thái: ✅ khớp / ⚠️ khác (→ 08) / ❌ chưa có`. Phải phủ đủ, ưu tiên phần tôi:

- **A. Lý thuyết và công nghệ:** mục 1.2.2, 1.3.1–1.3.7, 1.4.1–1.4.3 → code hiện thực.
- **B. Mọi công thức (1.1)–(1.12)** → hàm tính và giá trị tham số trong code. Với (1.1) định luật Little: tốc độ cho vào được cấu hình ở đâu.
- **C. Đặc tả ca sử dụng** UC-06, UC-07, UC-08, UC-16 (phần tôi) và UC-11, UC-13 (phần giáp ranh): **từng bước của luồng chính và từng luồng thay thế A1, A2…** → code.
- **D. Các bảng:** Bảng 1.8 (Redis trong Ventix); 2.3 (yêu cầu phi chức năng → cơ chế trong code); 2.10 (dịch vụ ↔ CSDL); 2.11–2.16 (từng cột so với schema Prisma); 2.17 (từng ràng buộc → dòng migration); 2.18 (topic Kafka); 3.2 (mã IPN); 3.4 (dashboard → file JSON).
- **E. Các khẳng định trong phần cài đặt** (mục 3.2.1–3.2.3, 3.3.1–3.3.2, 3.4.1–3.4.2): tách thành từng câu khẳng định, mỗi câu một dòng.
- **F. Yêu cầu chức năng trong Phụ lục thuộc phần tôi** (FR-BOOK, FR-EVENT-008/009, FR-FIN, FR-REPORT-003/004, FR-AI, FR-INTEG-001): có trong code không, và cột "Phạm vi" trong phụ lục có đúng thực tế không.
- **G. Số liệu đánh giá** Bảng 3.10–3.12 → script, dữ liệu, cách tái hiện.

**`08_CHENH_LECH_BAO_CAO_VS_CODE.md`** — bảng `Mục báo cáo | Báo cáo nói | Code thực tế (file:dòng) | Mức độ (Nghiêm trọng/Trung bình/Nhỏ) | Cách trả lời hội đồng | Có nên sửa trước bảo vệ không (chỉ gợi ý, không tự sửa)`. Kèm các danh sách: (a) báo cáo nói có nhưng code chưa làm; (b) code có mà báo cáo chưa nhắc (điểm cộng có thể nói thêm); (c) bug tìm thấy; (d) hình khác code; (e) lỗi trình bày trong báo cáo (đánh số mục, hình, bảng bị trùng; tham chiếu tới mục không tồn tại; ô còn để placeholder kiểu "[Kiểm tra]"; công thức bị mất số tham chiếu). Xếp theo mức độ nghiêm trọng.

**`20_PHAN_CUA_SON_CAN_BIET.md`** — identity cấp JWT RS256 (khóa, endpoint JWKS, xoay vòng refresh token, Argon2id) và Kong dùng nó ra sao; event-service phát `event.lifecycle` để booking lưu `event_snapshots`; ticket-service nhận `PaymentSucceeded` để phát vé (sinh khóa TOTP, mã hóa AES-256-GCM, kiểm tra ±1 bước, `secret_version`); unique index của check-in; gói xác thực ngoại tuyến; resale (trần giá, đóng băng đồng bộ, escrow, chuyển quyền, giải ngân) và chỗ nó nối với payment, finance của tôi. Mỗi phần đủ để trả lời 2–3 câu đào sâu.

**`30_NGAN_HANG_CAU_HOI.md`** — ít nhất 120 câu, chia nhóm: tổng quan và lý do chọn kiến trúc; nghiệp vụ; biểu đồ (giải thích ký hiệu, vẽ lại, chỉ thành phần trong code); báo cáo → code; Redis/phòng chờ; Saga; Outbox/Inbox; Kafka; thanh toán; tài chính; Kong và bảo mật; observability; AI; phần của Sơn; câu phản biện tổng quát. Nhóm phản biện phải có các câu như: "có phải over-engineering không?", "chạy trên một máy thì microservices để làm gì?", "vì sao không dùng 2PC?", "AI có thật sự cần không?", "số liệu đánh giá trên dữ liệu tổng hợp có đáng tin không?", "dữ liệu bán lẻ Online Retail II có phù hợp để đánh giá gợi ý sự kiện không?", "đã kiểm thử tải chưa?", và câu hỏi về việc dùng công cụ AI hỗ trợ lập trình (chuẩn bị câu trả lời **trung thực**, tập trung chứng minh tôi hiểu và làm chủ thiết kế). Mỗi câu gồm: câu hỏi → 3–5 ý chính để trả lời → dẫn code hoặc báo cáo → câu đào sâu tiếp theo hội đồng có thể hỏi. Đánh dấu ⭐ những câu khả năng cao bị hỏi.

**`31_KICH_BAN_DEMO.md`** — lệnh khởi động hệ thống và các demo chứng minh tính đúng: (1) 50 request giữ cùng một ghế gửi song song, chỉ 1 thành công; (2) gửi lại cùng một IPN, nhận mã 02; (3) dừng consumer của ticket-service, thanh toán, bật lại thì vé vẫn được phát hành đúng một lần; (4) trên Grafana: dashboard RED → log → trace xuyên Kafka; (5) hỏi trợ lý AI một câu trong phạm vi, một câu ngoài phạm vi, một câu chèn chỉ dẫn; (6) khởi động lại Redis, khóa ghế được dựng lại. Với mỗi demo ghi: mục đích chứng minh điều gì, lệnh, kết quả mong đợi, nếu lỗi tại chỗ thì nói gì, có nên demo trực tiếp không. Nếu cần script mà repo chưa có, viết script vào `docs/defense-prep/scripts/` và không chạy.

**`32_CHEAT_SHEET.md`** — 1–2 trang: các con số phải thuộc (đã đối chiếu với code); công thức (định luật Little, TOTP, TF-IDF, cosine, Ochiai, popularity suy giảm, điểm lai, RRF) kèm ý nghĩa từng ký hiệu; 10 định nghĩa một dòng; 5 điểm yếu kèm câu trả lời.

**`33_MO_CODE_NHANH.md`** — rút từ 07 những chỗ hay bị hỏi nhất, ít nhất 30 dòng: `Hội đồng hỏi hoặc bảo mở | File cần mở | Dòng | Câu nói 1 câu khi chỉ vào code`.

### 9. Khi hoàn thành

In ra tóm tắt gồm: (a) 10 phát hiện quan trọng nhất trong file 08, xếp theo mức nghiêm trọng; (b) 10 câu hỏi khả năng cao nhất bị hỏi; (c) những điểm bạn chưa xác minh được và lý do.

===== KẾT THÚC PROMPT 1 =====

---

## PROMPT 2 — Vấn đáp thử với hội đồng (dùng tối ngày 2 và ngày 3)

===== BẮT ĐẦU PROMPT 2 =====

Hãy đóng vai hội đồng bảo vệ đồ án Ventix gồm 3 người: (1) giảng viên phản biện chuyên hệ phân tán, khó tính, hay hỏi "nếu… thì sao?"; (2) giảng viên hệ thống thông tin, hỏi sâu quy trình nghiệp vụ, dòng tiền, quy định pháp lý và các biểu đồ UML; (3) giảng viên AI, hỏi về thuật toán, công thức và phương pháp đánh giá. Tư liệu: báo cáo `docs/defense-prep/BaoCao_DATN.pdf` (mở trang PDF để xem hình khi cần), code trong repo và các tài liệu trong `docs/defense-prep/`. Chỉ đọc, không sửa code.

Luật chơi:

- Mỗi lượt hỏi đúng **một câu** rồi chờ tôi trả lời. Không gợi ý trước.
- Khi tôi trả lời xong: chấm điểm 0–10; chỉ ra ý đúng, ý thiếu, ý sai (dẫn code file:dòng nếu liên quan); đưa đáp án mẫu tối đa 6 câu. Sau đó hỏi tiếp một câu **đào sâu từ chính câu trả lời của tôi**, tối đa 3 tầng, rồi mới chuyển chủ đề.
- Tỷ lệ theo chủ đề: 40% phần tôi phụ trách, 30% nghiệp vụ, 15% AI, 15% câu phản biện tổng quát và phần của các thành viên khác.
- Tỷ lệ theo dạng câu hỏi: khoảng 1/5 là về **biểu đồ** (giải thích ký hiệu, mô tả lại hình bằng lời hoặc Mermaid, chỉ thành phần của hình trong code); khoảng 1/5 là kiểu "**báo cáo viết X, em mở code cho thầy xem**", rồi kiểm tra xem tôi nói đúng file và đúng hàm không (đối chiếu với `07_MA_TRAN_BAO_CAO_SANG_CODE.md`).
- Ưu tiên những chủ đề tôi trả lời yếu ở các lượt trước và các mục trong `08_CHENH_LECH_BAO_CAO_VS_CODE.md`.
- Cứ sau 10 câu: tổng kết điểm trung bình, 3 chủ đề yếu nhất cần ôn lại, và ghi thêm vào `docs/defense-prep/_mock_log.md`.

Bắt đầu bằng việc yêu cầu tôi trình bày 3 phút về phần mình phụ trách, sau đó mới hỏi.

===== KẾT THÚC PROMPT 2 =====

---

## PROMPT 3 — Đào sâu một chủ đề hoặc một đoạn code (dùng bất cứ lúc nào chưa hiểu)

===== BẮT ĐẦU PROMPT 3 =====

Giải thích cho tôi **[ĐIỀN CHỦ ĐỀ HOẶC file:dòng]** theo đúng thứ tự sau. Chỉ đọc, không sửa code, có dẫn file:dòng.

1. Khái niệm nền cần biết trước (giải thích ngắn nếu tôi có thể chưa biết).
2. Nó giải quyết vấn đề gì, minh họa bằng một ví dụ cụ thể trong Ventix.
3. Chạy từng dòng như một debugger với dữ liệu mẫu: sau mỗi bước, ghi giá trị biến, khóa Redis, bản ghi DB hoặc event Kafka thay đổi thế nào.
4. Nếu xóa hoặc đổi dòng quan trọng nhất thì hệ thống hỏng ở đâu, kèm kịch bản cụ thể.
5. Nối nó với nghiệp vụ, và với mục, hình hoặc bảng nào trong báo cáo (có số trang).
6. 3 câu hội đồng có thể hỏi về nó, kèm đáp án ngắn.
   Cuối cùng, cho tôi một câu hỏi kiểm tra và chờ tôi trả lời.

===== KẾT THÚC PROMPT 3 =====

---

## PROMPT 4 — Hiểu một biểu đồ trong báo cáo và ánh xạ sang code

===== BẮT ĐẦU PROMPT 4 =====

Mở báo cáo `docs/defense-prep/BaoCao_DATN.pdf` và xem **[ĐIỀN: Hình X, trang Y]** (đọc trang PDF dưới dạng ảnh). Chỉ đọc, không sửa code, có dẫn file:dòng.

1. Hình thuộc loại biểu đồ gì; giải thích từng ký hiệu xuất hiện trong hình (ví dụ «include» và «extend» khác nhau thế nào, hợp thành và kết tập khác nhau thế nào, mũi tên nét liền và nét đứt nghĩa là gì, khung alt là gì).
2. Kể lại hình bằng lời theo đúng thứ tự đọc.
3. Lập bảng ánh xạ từng thành phần (tác nhân, ca sử dụng, lớp, thuộc tính, quan hệ, lifeline, thông điệp, trạng thái, chuyển trạng thái, khối, mũi tên) → code (file:dòng), đánh dấu khớp / khác / không có.
4. Vẽ lại hình bằng Mermaid theo đúng code hiện tại, chỉ rõ chỗ khác so với hình trong báo cáo.
5. 3 câu hội đồng có thể hỏi về hình, kèm đáp án.
6. Cuối cùng yêu cầu tôi mô tả lại hình bằng lời (hoặc viết Mermaid) mà không nhìn, rồi chấm điểm và chỉ chỗ sai.

===== KẾT THÚC PROMPT 4 =====
