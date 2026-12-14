# CHƯƠNG 3: CÀI ĐẶT CHƯƠNG TRÌNH (PHẦN TRÍ TUỆ NHÂN TẠO)

> _Ghi chú phạm vi tích hợp: Tài liệu này trình bày công cụ, thư viện, chi tiết cài đặt các mô-đun của dịch vụ `services/ai` và cách tích hợp vào giao diện `apps/web`, dùng để ghép vào Chương 3 của quyển đồ án chung._

---

### 3.1. Công cụ và thư viện hỗ trợ cho phân hệ Trí tuệ nhân tạo

Phân hệ Trí tuệ nhân tạo tái sử dụng cùng hệ sinh thái TypeScript và Node.js 20 của toàn bộ monorepo Ventix. Bảng 3.1 liệt kê các công cụ hạ tầng và thư viện lõi được dùng trực tiếp trong `services/ai`.

**Bảng 3.1.** Công cụ và thư viện chính sử dụng trong phân hệ Trí tuệ nhân tạo

| Nhóm                     | Công cụ / Thư viện                                              | Phiên bản                           | Vai trò trong phân hệ AI                                                                                                                                         |
| ------------------------ | --------------------------------------------------------------- | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Nền tảng ứng dụng        | NestJS (`@nestjs/core`, `@nestjs/platform-express`), TypeScript | `10.4.7`                            | Tổ chức mô-đun REST API, middleware `AiSwitch`, kiểm tra sức khỏe và tài liệu OpenAPI (`@nestjs/swagger`)                                                        |
| Giao tiếp LLM và nhúng   | `@google/genai`                                                 | `2.32.0`                            | Bộ phát triển chính thức gọi `gemini-3.5-flash-lite` và `gemini-embedding-2` (768 chiều) thông qua `GeminiLlmProvider`                                           |
| Cơ sở dữ liệu và vector  | PostgreSQL 16 (`pgvector/pgvector:pg16`), Prisma, `pg`          | Prisma `5.22.0`, `pg 8.13.1`        | Prisma quản lý lược đồ và migration sửa tay SQL; `pg` thực thi trực tiếp truy vấn `vector(768)` HNSW và `tsvector` GIN ở thời gian chạy                          |
| Sự kiện và kiểm hợp đồng | `kafkajs`, `zod`, gói nội bộ `@ticketing/*`                     | `kafkajs 2.2.4`, `zod 3.23.8`       | Đọc sự kiện Kafka qua `@ticketing/outbox-inbox`, kiểm schema `zod.strict()` cho biến môi trường và đầu ra JSON của LLM, xác thực JWT qua `@ticketing/auth-guard` |
| Giám sát và kiểm thử     | `prom-client`, OpenTelemetry, Jest, Testcontainers              | `prom-client 15.1.3`, Jest `29.7.0` | Xuất chỉ số Prometheus (`/metrics`), kiểm thử đơn vị với nhà cung cấp giả lập và kiểm thử tích hợp với `pgvector` và Kafka thật trong container                  |

---

### 3.3. Cài đặt các chức năng Trí tuệ nhân tạo

Toàn bộ giao diện lập trình của `services/ai` được đặt sau tiền tố `/api/ai/v1` trên Kong Gateway (tổng cộng 16 điểm cuối nghiệp vụ cùng `/health/*` và `/metrics`). Bảng 3.2 tổng hợp danh sách điểm cuối, phân quyền và mục đích của từng nhóm chức năng.

**Bảng 3.2.** Tổng hợp các điểm cuối API của phân hệ Trí tuệ nhân tạo

| Nhóm chức năng    | Phương thức và đường dẫn (`/api/ai/v1/...`)                                                      | Xác thực                | Chức năng chính                                                                     |
| ----------------- | ------------------------------------------------------------------------------------------------ | ----------------------- | ----------------------------------------------------------------------------------- |
| Trạng thái        | `GET /status`                                                                                    | Công khai               | Báo trạng thái `AI_ENABLED`, nhà cung cấp, mô hình và trạng thái bộ ngắt mạch       |
| Gợi ý và thể loại | `GET /recommendations/similar`, `/trending`, `/merch`, `/categories`, `/categories/:slug/events` | Công khai               | Đọc gợi ý tương tự, thịnh hành, vật phẩm liên quan và danh sách 8 thể loại          |
| Gợi ý cá nhân     | `GET /recommendations/me`                                                                        | Bắt buộc JWT            | Gợi ý "Dành cho bạn" theo lịch sử riêng kèm lý do giải thích (`private, no-store`)  |
| Hành vi           | `POST /interactions`                                                                             | Công khai hoặc JWT      | Ghi lượt `VIEW`/`CLICK` (chống trùng 30 phút bằng khóa tư vấn)                      |
| Tìm kiếm tự nhiên | `POST /search/parse`                                                                             | Công khai               | Tách câu tiếng Việt thành bộ lọc kiểm `zod.strict()`, gọi danh mục sự kiện          |
| Hỏi đáp RAG       | `POST /chat`, `PUT /chat/messages/:message_id/feedback`                                          | Công khai hoặc JWT      | Hỏi đáp đa lượt, thông tin sự kiện, công cụ cá nhân A3 và chấm phản hồi 👍/👎       |
| Quản trị KB       | `GET/PUT/DELETE /admin/kb/documents`, `POST /admin/kb/reindex`                                   | JWT vai trò `ADMIN`     | Thêm, sửa, lưu trữ tài liệu kho tri thức và lập lại chỉ mục vector                  |
| Trợ giúp BTC      | `POST /organizer/description-draft`                                                              | JWT `ORGANIZER`/`ADMIN` | Sinh bản nháp mô tả sự kiện từ tên, địa điểm và prompt tự do có kiểm số & injection |

---

#### 3.3.1. Cài đặt nền tảng dùng chung, bảo vệ và đồng bộ dữ liệu

**a. Lớp gọi LLM chịu lỗi và quản lý ngân sách (`LlmClient`, `ResilientExecutor`, `BudgetLedger`)**

Mọi yêu cầu tới mô hình ngôn ngữ hoặc mô hình nhúng đều đi qua lớp bao `LlmClient`. Ngay tại cửa vào, `LlmClient` chuẩn hóa văn bản, áp dụng bộ che dữ liệu định danh cá nhân `maskPii` và không cho phép truyền danh sách `tools` xuống nhà cung cấp.

Bên dưới `LlmClient`, lớp `ResilientExecutor` thực thi theo chuỗi 4 bước:

1. **Kiểm tra ngân sách dùng chung (`BudgetLedger`):** Đọc tổng token đã dùng trong ngày UTC từ bảng `llm_usage` cộng phần giữ chỗ đang bay; nếu vượt trần `LLM_DAILY_TOKEN_BUDGET` (mặc định 200.000 token/ngày cho cả LLM và nhúng), ném lỗi `LlmBudgetExceededError`.
2. **Kiểm tra bộ ngắt mạch (`CircuitBreaker`):** Sau 5 lỗi nhà cung cấp liên tiếp, mạch chuyển sang trạng thái mở trong 30 giây và từ chối nhanh để không làm nghẽn hàng đợi.
3. **Thực thi có thời gian chờ và phân loại lỗi:** Áp dụng `AbortSignal` với thời gian chờ mặc định 8 giây và phân chia lỗi thành bốn nhóm: lỗi tạm thời (5xx, 429, lỗi mạng) được thử lại tối đa 1 lần theo giãn cách lũy thừa có nhiễu ngẫu nhiên (_full jitter_) và tính vào ngắt mạch; lỗi quá thời gian chờ và lỗi cấu hình phía nhà cung cấp (401, 402, 403, 404, sai hợp đồng) tính vào ngắt mạch nhưng không thử lại; lỗi 4xx từ yêu cầu không tính vào ngắt mạch.
4. **Ghi sổ sử dụng:** Mỗi lần thử đều ghi một bản ghi vào `llm_usage` (chỉ gồm nhãn mục đích `purpose`, mô hình, số token, độ trễ và mã lỗi, không ghi văn bản đầu vào hay đầu ra). Mọi lỗi đều quy về lớp `AiDegradedError` để tầng điều phối hạ cấp êm hoặc trả `503 AI_DEGRADED` thay vì lỗi 500.

**b. Lớp bảo vệ dữ liệu và an toàn (`Guardrail`)**

- **Che dữ liệu định danh cá nhân (`maskPii`):** Chuẩn hóa chuỗi theo NFKC, xóa ký tự định dạng ẩn (`\p{Cf}`), đồng nhất các loại dấu gạch ngang rồi lần lượt che email (`[EMAIL]`), hộ chiếu Việt Nam (`[ID_NUMBER]`), cụm số và họ tên đứng sau cụm dẫn (`[NAME]`). Riêng với cụm chữ số (cho phép phân cách bằng khoảng trắng, dấu chấm, phẩy, gạch ngang), thuật toán quy hoạch động chọn cách phân đoạn che tối đa các chuỗi hợp lệ (SĐT quốc tế `(00)84`, SĐT nội địa 10–11 số, CCCD 12 số, CMND 9 số, dãy liền từ 13 số trở lên). Để tránh che nhầm giá vé, bộ lọc kiểm tra ngoại lệ tiền tệ khi có từ dẫn tiền hoặc đơn vị (`đồng`, `vnd`, `triệu`, `tỷ`) mà không có từ chỉ giấy tờ đứng trước.
- **Chống tấn công chèn chỉ dẫn (`looksLikeInjection`, `neutralizeDelimiters`):** Hàm `foldVietnamese` bỏ dấu tiếng Việt và chuyển chữ thường để một bộ mẫu biểu thức chính quy bắt được cả câu có dấu lẫn không dấu (yêu cầu bỏ qua hướng dẫn, tiết lộ chỉ thị hệ thống, đổi vai, chèn thẻ `<source>`/`<system>`). Hàm `neutralizeDelimiters` chuẩn hóa NFKC rồi đổi ký tự `<`, `>` thành `‹`, `›` nhằm ngăn dữ liệu người dùng hoặc mô tả sự kiện tự đóng thẻ bọc của prompt.
- **Hậu kiểm trích nguồn (`extractCitations`):** Trích mọi nhãn dạng `[S1]`, `[S1, S3]` từ câu trả lời LLM và đối chiếu với tập nhãn cho phép; nếu tồn tại bất kỳ nhãn lạ nào, câu trả lời bị loại bỏ.

**c. Đồng bộ sự kiện bất đồng bộ qua Kafka Inbox (`IngestService`)**

Hai bộ tiêu thụ sử dụng `InboxConsumer` dùng chung:

- **`ai-event-lifecycle` (topic `event.lifecycle`):** Khi nhận `EventApproved` hoặc `EventUpdated`, handler gọi REST công khai qua Kong (`GET /api/event/v1/events/:id` và `GET /api/merch/v1/products?event_id=`) trong thời gian chờ 3 giây để nạp mô tả, địa điểm và vật phẩm rồi cập nhật bảng `items`. Nếu `event_version` nhỏ hơn `source_version` đã lưu thì bỏ qua; nếu nội dung thay đổi thì xóa `embedding` cũ để tác vụ nền tính lại. Khi nhận `EventCancelled`, dịch vụ ẩn sự kiện cùng vật phẩm đi kèm và đánh dấu `metadata.cancelled = true` (trạng thái cuối, thông điệp đến sau không khôi phục lại).
- **`ai-booking-orders` (topic `booking.orders`):** Khi nhận `OrderConfirmed`, ghi lượt `PURCHASE` vào `interactions` cho sự kiện và vật phẩm liên quan. Giao dịch ghi `processed_events` và nghiệp vụ nằm trong cùng một phiên cơ sở dữ liệu; thông điệp sai lược đồ hoặc thất bại quá 8 lần thử được chuyển sang hàng đợi thư chết `<topic>.dlq`.

---

#### 3.3.2. Cài đặt Trụ cột 1 — Hệ gợi ý lai và Tìm kiếm ngôn ngữ tự nhiên

**a. Tác vụ nền tính sẵn gợi ý (`RecommenderJob` và `scoring.ts`)**

Tác vụ nền `RecommenderJob` chạy theo chu kỳ `RECO_REFRESH_INTERVAL_S` (mặc định 600 giây) hoặc kích hoạt thủ công qua công cụ dòng lệnh. Để tránh nhiều tiến trình chạy chồng nhau, hàm `run()` giữ một khóa tư vấn (`advisory lock`) trên PostgreSQL trong suốt phiên chạy và thực hiện ba bước:

1. **Tạo vector nhúng theo lô có kiểm soát nhịp:** Lấy tối đa 200 đối tượng chưa có `embedding` mỗi lượt (`EMBED_PER_RUN`), chia thành từng lô kích thước `EMBED_MAX_BATCH` (mặc định 50) và nghỉ giữa hai lô theo `RECO_EMBED_PAUSE_MS` (mặc định 30 giây) để tránh chạm giới hạn tốc độ bậc miễn phí. Vector được lưu vào `items` ngay sau từng lô; nếu gặp lỗi `429` hoặc quá thời gian chờ, tác vụ giữ nguyên các lô đã lưu và để phần còn lại dùng TF-IDF.
2. **Suy luận 8 thể loại (`inferCategories`):** Áp dụng trước luật từ khóa khớp dài nhất không chồng lấn (`inferCategoryByKeywords`, giúp `"pop rock"` không bị đếm đúp thành `"pop"`). Các đối tượng không khớp từ khóa nhưng đã có vector nhúng sẽ được gán theo tâm cụm (trung bình vector các đối tượng đã gán nhãn) gần nhất theo độ tương đồng cosine. Vật phẩm kế thừa thể loại của sự kiện gắn kèm.
3. **Tính điểm lai và ghi `item_neighbors`:** Hàm `buildRecommendations()` gọi `trendingScores()` (bán rã 72 giờ, cửa sổ 30 ngày, trọng số `VIEW = 1`, `CLICK = 2`, `PURCHASE = 3`), `normalizeByMax()`, `cooccurrenceScores()` (chỉ số Ochiai) và `computeNeighbors()` (`DEFAULT_WEIGHTS = 0,6 / 0,3 / 0,1`), chỉ giữ cặp có tín hiệu nội dung hoặc đồng mua lớn hơn 0 rồi thay thế toàn bộ 20 hàng xóm mỗi đối tượng (`NEIGHBORS_PER_ITEM`) trong một giao dịch.

**b. Các API gợi ý và gợi ý cá nhân hóa "Dành cho bạn" (`rankForYou`)**

- **`GET /v1/recommendations/similar`, `/trending`, `/merch`, `/categories`:** Đọc trực tiếp từ `item_neighbors` và `items`, lọc qua hàm `isRecommendable()` (đang `ACTIVE`, chưa hủy, chưa bắt đầu và chưa qua `sale_ends_at`). Với gợi ý vật phẩm (`/merch`), vật phẩm thuộc chính sự kiện và còn hàng (`available > 0`) được xếp trước, tiếp đến vật phẩm của sự kiện tương tự.
- **`GET /v1/recommendations/me` (bắt buộc JWT):** Hàm `rankForYou()` lấy tối đa 20 sự kiện gần nhất trong lịch sử của chính người dùng (`FOR_YOU_HISTORY_LIMIT`) làm tập hạt giống, loại bỏ mọi sự kiện đã tương tác và lấy điểm lai lớn nhất trên các cạnh `item_neighbors`. Hàm `dominantReason()` chọn mã lý do theo thành phần đóng góp lớn nhất (`α·content` cho `SIMILAR_TO`, `β·cooccur` cho `ALSO_BOUGHT`, `γ·popularity` cho `TRENDING`). Riêng lý do `ALSO_BOUGHT` chỉ hiển thị khi có ít nhất 3 người mua chung (`MIN_CO_BUYERS_FOR_REASON`) nhằm tránh làm lộ thói quen mua của một vài cá nhân; khi thiếu ứng viên thì lùi theo chuỗi thể loại ưa thích (`preferredCategories`, mua tính trọng số 3, xem/nhấp tính 1) → `TRENDING` → `UPCOMING`.
- **`POST /v1/interactions`:** Tiếp nhận `VIEW`/`CLICK` từ trình duyệt (chấp nhận JWT hoặc `anonymous_id` hợp lệ dài 8–64 ký tự). Dịch vụ dùng khóa tư vấn theo cặp `(actor, item_id, kind)` trong giao dịch để khử trùng trong cửa sổ 30 phút kể cả khi trình duyệt gửi song song.

**c. Tìm kiếm bằng ngôn ngữ tự nhiên (`SearchService`)**

Điểm cuối `POST /v1/search/parse` nhận câu truy vấn dài 1–200 ký tự và thực hiện bốn bước:

1. **Tách bộ lọc bằng LLM (`parse()`):** Gọi `LlmClient` với tệp prompt có phiên bản `search-parse.v1.md` ở `temperature = 0`, cung cấp ngày hiện tại theo múi giờ Việt Nam và danh sách 8 slug thể loại để LLM trả JSON gồm 6 trường (`q`, `category`, `date_from`, `date_to`, `min_price_vnd`, `max_price_vnd`).
2. **Hậu kiểm chống bịa bộ lọc (`validateLlmFilters()`):** Kiểm tra chặt bằng `zod.strict()` (từ chối mọi khóa lạ), kiểm slug thể loại phải thuộc bảng `categories`, kiểm `q` phải là chuỗi con không dấu của câu truy vấn gốc (`UNGROUNDED_KEYWORD`), kiểm ngày tồn tại trên lịch và khoảng ngày/giá không bị đảo ngược.
3. **Hạ cấp tìm từ khóa (`keywordFilters()`):** Khi LLM lỗi, quá thời gian chờ hoặc đầu ra trượt bước 2, dịch vụ suy luận thể loại theo luật từ khóa AI-03 (nếu không khớp thể loại thì gán `q` bằng nguyên câu truy vấn) và trả kèm `mode = "KEYWORD"` cùng mã lý do.
4. **Truy vấn danh mục:** Gọi `GET /api/event/v1/events` qua Kong (lấy tối đa 100 thẻ sự kiện sắp theo thời gian diễn ra) rồi giao với danh sách sự kiện cùng thể loại trong `ai_db` nếu bộ lọc có `category`. Câu tìm kiếm không được ghi log hay lưu cơ sở dữ liệu.

---

#### 3.3.3. Cài đặt Trụ cột 2 — Kho tri thức, Trợ lý hỏi đáp RAG đa lượt và Công cụ chỉ đọc

**a. Nạp kho tri thức và truy xuất lai (`KbIndexer`, `KbRetriever`)**

- **Phân đoạn và lập chỉ mục (`chunker.ts`, `kb-indexer.ts`):** Tài liệu Markdown trong kho tri thức được tách theo tiêu đề `##`; mục vượt 1.200 ký tự (`KB_CHUNK_MAX_CHARS`) tách tiếp theo ranh giới đoạn văn. Công cụ nạp sinh mã tài liệu tất định nên chạy lại nhiều lần không tạo bản sao và không nhúng lại tài liệu chưa đổi. Khi lập chỉ mục, các đoạn được gửi theo lô kèm khoảng nghỉ `KB_EMBED_PAUSE_MS`; nếu `Embedder` lỗi, phân đoạn vẫn được lưu với `embedding = NULL` để phục vụ qua `tsvector` và bổ sung vector sau bằng `POST /v1/admin/kb/reindex`.
- **Truy xuất lai (`KbRetriever.search()`):** Chạy đồng thời hai truy vấn SQL trên các phân đoạn thuộc tài liệu `ACTIVE` và `trusted = true`: truy vấn `tsvector` (`to_tsquery('simple')` nối OR, xếp hạng `ts_rank_cd`) và truy vấn vector (toán tử khoảng cách cosine `<=>` trên chỉ mục HNSW, lọc khớp đúng `embedding_model`), mỗi nhánh lấy 20 ứng viên (`KB_CANDIDATES`). Hàm `fuseRrf()` hợp nhất bằng RRF với `k = 60` và giữ thứ tự xuất hiện đầu tiên khi hòa điểm. Nếu `Embedder` gặp bất kỳ lỗi nào, `KbRetriever` tự chuyển sang `mode = "lexical"` (chỉ `tsvector`) và tăng bộ đếm giám sát `ai_kb_search_total{mode="lexical"}`.

**b. Điều phối hỏi đáp đa lượt và ngữ cảnh sự kiện (`ChatService`, `routeChatTurn`)**

Hàm xử lý `POST /v1/chat` triển khai quy trình 9 bước đồng bộ với Hình 2.3 ở Chương 2:

1. Gọi `stripControlChars()` loại ký tự điều khiển C0/C1 (ngăn ký tự NUL làm lỗi ghi PostgreSQL), sau đó che PII một lần bằng `maskPii()`.
2. Kiểm tra `looksLikeInjection()` trên văn bản đã lọc; nếu khớp trả `REFUSED / INJECTION_SUSPECTED` (0 token).
3. Kiểm tra ý định cá nhân tầng 1 (`isPersonalOrderQuestion()`) trên câu gốc (vì bước che PII có thể che cụm số trong mã UUID). Nhánh này nhận diện mã UUID, mẫu sở hữu kết hợp từ khóa đơn/vé và các câu tiếng Việt tự nhiên (như _"tôi đang có vé nào"_), đồng thời giữ ngoại lệ cho câu hỏi hướng dẫn chung (_"vé điện tử hiển thị ở đâu"_).
4. Với câu chưa khớp tầng 1, nạp tối đa 4 cặp lịch sử gần nhất (`CHAT_HISTORY_TURNS`) của cùng phiên chưa hết hạn và đúng chủ sở hữu (`PgChatStore.loadRecentTurns`), lọc cứng ngay trong SQL điều kiện `content NOT LIKE '[TOOL_RESULT:%'` để dữ liệu vé/đơn không bao giờ lọt vào lịch sử gửi LLM.
5. **Bộ định tuyến thông minh (`routeChatTurn`):** Chỉ kích hoạt lời gọi `chat-route.v1.md` (`temperature = 0`, cắt tối đa 350 ký tự mỗi tin lịch sử, kiểm JSON bằng `zod.strict()` và kiểm lại `looksLikeInjection` trên câu viết lại) khi có lịch sử, có `event_id`, câu có dấu hiệu hỏi sự kiện hoặc trượt nhánh FAQ có đại từ ngôi thứ nhất. Nếu bộ định tuyến lỗi thì quay êm về câu hỏi gốc.
6. **Nhánh thông tin sự kiện (`EVENT_INFO`):** Gọi `HttpCatalogClient` đọc `GET /api/event/v1/events/:id` (kèm sức chứa địa điểm và hạng vé) cùng `GET /api/merch/v1/products?event_id=`, hoặc `searchEvents` khi người dùng nêu tên sự kiện từ trang khác. Prompt `chat-event-answer.v1.md` tách bạch thẻ `<event_facts>` (dữ liệu có cấu trúc đáng tin) và `<event_description>` (mô tả của ban tổ chức, gắn nhãn không tin cậy). Hậu kiểm `ungroundedEventNumbers()` đối chiếu mọi con số trong câu trả lời với dữ liệu sự kiện; khi LLM lỗi hoặc sai số, hàm `formatEventFallback()` trả bảng thông tin cấu trúc kèm liên kết `/events/:id` (`RETRIEVAL_ONLY`).
7. **Nhánh hỏi đáp chính sách (`PUBLIC_FAQ`):** Truy xuất tốp 5 phân đoạn (`CHAT_TOP_K`), kiểm ngưỡng `assessConfidence()` (đạt khi cosine ≥ `0,6` hoặc độ phủ từ khóa ≥ `0,5`), gọi `chat-answer.v1.md` (`temperature = 0,1`), hậu kiểm `extractCitations()`, kiểm mã `KHONG_CO_THONG_TIN` và hậu kiểm số liệu. Khi LLM lỗi hoặc trượt hậu kiểm, hệ thống hạ cấp về `RETRIEVAL_ONLY` trả tối đa 2 phân đoạn nguồn liên quan nhất (`RETRIEVAL_ONLY_CHUNKS`).
8. Lưu câu hỏi và câu trả lời đã che PII vào `chat_sessions`/`chat_messages` (hạn 30 ngày, dọn định kỳ bởi `ChatPurgeScheduler`).
9. **Phản hồi người dùng (`PUT /v1/chat/messages/:message_id/feedback`):** Hàm `setFeedback()` thực thi cập nhật nguyên tử bằng `SELECT ... FOR UPDATE` kèm điều kiện đúng phiên, đúng chủ sở hữu và vai trò `ASSISTANT` (sai chủ trả đồng nhất `404` để không lộ sự tồn tại tin nhắn), đồng thời cập nhật chỉ số `ai_chat_feedback_total{rating, change}` phân biệt lần chấm mới (`new`) và đổi ý (`switch`).

**c. Công cụ chỉ đọc tra cứu vé và đơn hàng (`PersonalToolRunner`)**

Hàm `selectTool()` chọn công cụ thuần bằng luật trong danh sách trắng gồm đúng hai công cụ: có UUID thì gọi `get_my_order` (`GET /api/booking/v1/orders/:id`), nhắc đơn không kèm mã thì trả `ORDER_ID_REQUIRED`, nhắc vé thì gọi `list_my_tickets` (`GET /api/ticket/v1/tickets?limit=5`). `HttpPersonalDataClient` gửi kèm đúng `Authorization: Bearer` của người hỏi với thời gian chờ 3 giây (`CHAT_TOOL_TIMEOUT_MS`), chịu giới hạn 10 lượt/phút/người (`FixedWindowRateLimiter`). Dịch vụ đích tự lọc theo chủ sở hữu nên đơn của người khác cũng trả 404 (`ORDER_NOT_FOUND`). Kết quả được dựng theo mẫu cố định (`answer_mode = "TEMPLATE"`), không đưa vào LLM và chỉ ghi chuỗi đánh dấu `[TOOL_RESULT:<tool>:<reason>]` vào `chat_messages`.

---

#### 3.3.4. Cài đặt mở rộng hỗ trợ Ban tổ chức (`OrganizerAiService`)

Điểm cuối `POST /v1/organizer/description-draft` yêu cầu JWT vai trò `ORGANIZER` hoặc `ADMIN` (phía giao diện ưu tiên gửi token tenant của tổ chức đang chọn kèm cơ chế thử lại một lần khi hết hạn) và áp dụng giới hạn 5 lượt/phút/người (`ORGANIZER_AI_RATE_LIMIT_PER_MIN`):

- **Tiếp nhận đầu vào và phòng vệ cửa vào:** Nhận tên sự kiện (`title`), địa điểm (`venue`), thể loại tùy chọn (`category`) và yêu cầu gợi ý tự do của ban tổ chức (`prompt`, tối đa `1.000` ký tự theo `USER_PROMPT_MAX_CHARS`; vẫn hỗ trợ trường cũ `style_prompt` làm bí danh tương thích ngược). Toàn bộ đầu vào được loại ký tự điều khiển, che PII (`maskPii`) và kiểm tra bằng `looksLikeInjection()`. Nếu phát hiện mẫu chèn chỉ dẫn, dịch vụ **không gọi LLM** mà trả ngay bản mẫu cố định (`mode = "TEMPLATE"`, `reason = "INJECTION_SUSPECTED"`, `is_draft = true`).
- **Đóng gói prompt và hậu kiểm đầu ra:** Dữ liệu được vô hiệu hóa thẻ (`neutralizeDelimiters`) và bọc trong `<event>` cùng thẻ `<user_prompt>` rồi gửi tới Gemini theo tệp prompt có phiên bản `description-draft.v1.md` (`temperature = 0,5`, giới hạn đầu ra tối đa `900` token và `3.000` ký tự `DRAFT_MAX_CHARS`). Khi nhận phản hồi, dịch vụ bóc các thẻ XML khung rò rỉ (`stripLeakedDraftTags`) và chạy `draftHasUngroundedNumber()` kiểm tra cả chữ số (hỗ trợ chuẩn hóa số Việt Nam như `1.200.000`, `500k`) lẫn từ chỉ số tiếng Việt (`hai`, `bốn`, `trăm`, `nghìn`, `triệu`, `tỷ`..., gồm quy đổi tương đương chữ số ↔ chữ tiếng Việt). Các con số do chính ban tổ chức cung cấp trong `title`, `venue`, `category` hoặc `prompt` đều được chấp nhận; mọi con số LLM tự bịa thêm hoặc lỗi từ lớp LLM đều hạ cấp êm về bản mẫu cố định (`mode = "TEMPLATE"`) kèm cảnh báo kiểm duyệt.

---

#### 3.3.5. Tích hợp giao diện web (`apps/web`) và cơ chế cô lập lỗi

Phía giao diện React 18 + Vite tích hợp toàn bộ tính năng AI thông qua lớp máy khách tách biệt và các thành phần phòng thủ nhằm bảo vệ trải nghiệm mua vé lõi:

- **Tách riêng HTTP client và thời gian chờ:** Tệp máy khách AI không gắn bộ đánh chặn xoay refresh token của luồng chính, nhờ đó lỗi `401`, `503` hay quá thời gian chờ từ AI không làm đăng xuất hay gián đoạn trang thanh toán. Các khung gợi ý dùng thời gian chờ ngắn 1 giây (`AI_WIDGET_TIMEOUT_MS = 1000`); riêng khung chat và công cụ ban tổ chức dùng thời gian chờ 20 giây (`AI_CHAT_TIMEOUT_MS = 20000`). Nếu `askAssistant` gặp `401` do phiên hết hạn, hàm tự thử lại một lần ở chế độ khách.
- **Cô lập lỗi giao diện (`AiBoundary`):** Mọi khung AI (`RecommendationStrip`, `CategoryChips`, `ChatWidget`, `DescriptionDraftAssist`) được bọc trong React ErrorBoundary `AiBoundary`; khi có lỗi hiển thị bất thường, khung tự trả `null` và biến mất thay vì làm hỏng trang sự kiện.
- **Trải nghiệm minh bạch và dự phòng trên giao diện:**
  - `RecommendationStrip` và `CategoryChips` hiển thị gợi ý tương tự, thịnh hành, vật phẩm liên quan, mục "Dành cho bạn" kèm nhãn lý do, lọc 8 thể loại và gửi tín hiệu `VIEW`/`CLICK`.
  - `ChatWidget` tự động trích `event_id` khi người dùng đang đứng trên trang sự kiện công khai, hiển thị thông báo rõ nội dung được gửi tới dịch vụ AI bên thứ ba ở lần dùng đầu, tự ẩn các nhãn trích nguồn `[Sx]` nội tuyến để câu trả lời tự nhiên kèm danh sách nguồn dạng gạch đầu dòng gọn, hỗ trợ nút chấm 👍/👎 và danh sách FAQ phổ biến dự phòng (luồng A4) khi dịch vụ AI không phản hồi.
  - `DescriptionDraftAssist` (nằm trong bước _Thông tin sự kiện_ của trình tạo sự kiện) cung cấp 4 chip mẫu khởi đầu nhanh (_Trẻ trung, sôi động_, _Trang trọng, chuyên nghiệp_, _Nêu bật điểm nhấn_, _Ấm cúng, gần gũi_), ô `<textarea>` nhập prompt tự do tối đa 1.000 ký tự (hỗ trợ phím tắt `Ctrl+Enter`) và nút **Gợi ý mô tả bằng AI** kèm thông báo rõ khi thiếu tên/địa điểm. Kết quả luôn hiển thị dạng bản nháp riêng; khi ô mô tả đã có chữ, giao diện yêu cầu ban tổ chức chọn _Thay mô tả hiện tại_ hoặc _Thêm vào cuối mô tả_, không ghi đè ngầm.

Các ảnh chụp giao diện thực tế minh họa kết quả tích hợp bốn nhóm tính năng AI: Hình 3.1 minh họa khung gợi ý và lọc thể loại; Hình 3.2 minh họa tìm kiếm bằng ngôn ngữ tự nhiên; Hình 3.3 minh họa khung trợ lý hỏi đáp RAG; và Hình 3.4 minh họa công cụ hỗ trợ ban tổ chức.

[MISSING: ảnh chụp giao diện thực tế trang chủ và trang chi tiết sự kiện hiển thị mục Gợi ý tương tự, Thịnh hành, Dành cho bạn kèm lý do và lọc 8 thể loại — chụp từ `apps/web` và lưu vào `docs/report/ai/images/fig-3-1-ui-recommendations.png`]

**Hình 3.1.** Giao diện gợi ý sự kiện tương tự, gợi ý cá nhân hóa kèm lý do và lọc theo thể loại.

[MISSING: ảnh chụp giao diện thanh tìm kiếm ngôn ngữ tự nhiên hiển thị câu tiếng Việt tự nhiên, bộ lọc đã tách và danh sách sự kiện trả về — lưu vào `docs/report/ai/images/fig-3-2-ui-nl-search.png`]

**Hình 3.2.** Giao diện tìm kiếm sự kiện bằng ngôn ngữ tự nhiên kèm bộ lọc trích xuất.

[MISSING: ảnh chụp khung ChatWidget đang hội thoại nhiều lượt hoặc hỏi thông tin sự kiện đang xem, hiển thị thông báo bên thứ ba, nguồn trích dẫn `[S1]` và nút chấm phản hồi 👍/👎 — lưu vào `docs/report/ai/images/fig-3-3-ui-chat-rag.png`]

**Hình 3.3.** Giao diện khung trợ lý hỏi đáp RAG kèm thông báo bên thứ ba, trích nguồn và phản hồi người dùng.

[MISSING: ảnh chụp giao diện Ban tổ chức (`DescriptionDraftAssist`) hiển thị 4 chip mẫu nhanh, ô nhập prompt tự do và bản nháp mô tả sự kiện bằng AI — lưu vào `docs/report/ai/images/fig-3-4-ui-organizer-ai.png`]

**Hình 3.4.** Giao diện hỗ trợ ban tổ chức: gợi ý bản nháp mô tả sự kiện theo yêu cầu prompt tự do.

---

### 3.4. Kết luận chương 3 (phần Trí tuệ nhân tạo)

Chương 3 đã trình bày chi tiết công cụ, thư viện và quá trình cài đặt 16 điểm cuối nghiệp vụ của phân hệ Trí tuệ nhân tạo trên cả tầng máy chủ (`services/ai`) và giao diện (`apps/web`). Điểm nhấn xuyên suốt quá trình cài đặt là cơ chế chịu lỗi và phòng vệ nhiều tầng: `ResilientExecutor` kiểm soát ngân sách và ngắt mạch, `Guardrail` che PII và chặn chèn chỉ dẫn, `RecommenderJob` tách lô có nhịp nghỉ, `ChatService` định tuyến hai tầng kèm công cụ chỉ đọc bằng JWT, `OrganizerAiService` hỗ trợ prompt tự do kèm hậu kiểm số và chặn injection, và giao diện cô lập lỗi qua `AiBoundary`. Hiệu quả định lượng của từng trụ cột được đánh giá thực nghiệm chi tiết ở Chương 4.
