# ai service

Nền tảng AI dùng chung cho gợi ý (UC-06) và trợ lý RAG (UC-16). Đọc trước:

- [ADR-0026](../../docs/adr/0026-ai-approach.md): các quyết định đã chốt;
- [AI_PLAN.md](../../docs/agent/AI_PLAN.md): đặc tả task và quy ước riêng cho code AI (§10).

Cổng dev **3010**. Qua Kong: `/api/ai`.

> **Người mới kéo repo về chạy thử?** Xem ngay mục [Hướng dẫn chạy nhanh](#hướng-dẫn-chạy-nhanh) bên dưới.

## Hướng dẫn chạy nhanh

### Cách 1 — Chạy cùng toàn bộ hệ thống bằng Docker (khuyên dùng)

Đây là cách nhanh nhất để đồng nghiệp kéo `main` về và chạy đủ 10 service + `postgres-ai` + Frontend.

1. **Tạo và cấu hình `.env` ở thư mục gốc repo** (nếu chưa có):

   ```bash
   make env
   ```

   Mở `.env` (không commit file này):
   - **Chạy không cần khóa API (mặc định — Mock):** giữ nguyên `AI_ENABLED=true`, `LLM_PROVIDER=mock`, `GEMINI_API_KEY=` để trống. Hệ thống vẫn hoạt động đầy đủ nhưng câu trả lời AI là chế độ giả lập/trích nguồn.
   - **Chạy với Gemini thật:** cập nhật các biến sau trong `.env`:

     ```env
     AI_ENABLED=true
     LLM_PROVIDER=gemini
     GEMINI_API_KEY=<khóa-Gemini-API-của-bạn>
     LLM_DAILY_TOKEN_BUDGET=500000
     ```

2. **Build và khởi động toàn bộ hệ thống** (tự dựng `postgres-ai`, chạy Prisma migration cho `ai_db` và bật container `ai` ở cổng `3010`):

   ```bash
   make up
   ```

3. **Seed dữ liệu mẫu và nạp kho tri thức (KB) vào `ai_db`**:

   ```bash
   make seed
   ```

   Lệnh `make seed` đã tự động chạy `seed-kb.js` để nạp toàn bộ **12 tài liệu chính sách + 12 FAQ** và tạo vector embedding trong `ai_db`.

   - Nếu sau này chỉ muốn nạp lại kho tri thức AI (ví dụ sau khi `git pull` có thêm tài liệu KB mới):

     ```bash
     make seed-ai
     ```

   - **Quan trọng khi đổi từ `LLM_PROVIDER=mock` sang `LLM_PROVIDER=gemini`:** sau khi sửa `.env` và chạy `make up`, cần chạy kèm `--reindex` để thay toàn bộ vector mock cũ bằng vector Gemini thật:

     ```bash
     make seed-ai ARGS=--reindex
     ```

### Cách 2 — Chạy riêng `ai` service trên máy host (dev / watch mode)

Dùng khi cần phát triển hoặc debug trực tiếp mã nguồn trong `services/ai/`:

```bash
# 1. Bật hạ tầng (gồm postgres-ai cổng 5433, Kafka, Kong...)
make up-infra

# 2. Tạo file cấu hình riêng của service (không commit)
cp services/ai/.env.example services/ai/.env
# Sửa LLM_PROVIDER=gemini và GEMINI_API_KEY (hoặc GEMINI_API_KEY_FILE) nếu muốn gọi Gemini thật

# 3. Chạy migration & nạp kho tri thức vào ai_db
pnpm --filter @ticketing/ai exec prisma migrate deploy
pnpm --filter @ticketing/ai kb:seed

# 4. Chạy service ở chế độ watch (cổng 3010)
pnpm --filter @ticketing/ai dev
```

### Kiểm tra nhanh AI đã sẵn sàng và gọi được Gemini thật

```bash
# Kiểm tra service sống và kết nối được ai_db
curl http://localhost:3010/health/ready

# Kiểm tra trạng thái qua Kong (xem enabled, provider, model, circuit_state)
curl http://localhost:8000/api/ai/v1/status

# Gửi thử một câu hỏi tới chatbot
curl -X POST http://localhost:8000/api/ai/v1/chat \
  -H "Content-Type: application/json" \
  -d '{"question":"Giữ ghế được tối đa bao lâu?"}'
```

Kiểm tra riêng khóa Gemini thật (không ghi DB, không in khóa hay nội dung):

```bash
LLM_PROVIDER=gemini GEMINI_API_KEY_FILE=/path/to/gemini.key pnpm --filter @ticketing/ai smoke:llm
```

### Xử lý sự cố thường gặp

| Triệu chứng                                                                        | Nguyên nhân & cách khắc phục                                                                                                                                                              |
| ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/ai/v1/status` báo `provider: "mock"` dù đã có key                            | Chưa đặt `LLM_PROVIDER=gemini` trong `.env` gốc hoặc chưa chạy lại `make up` để container nhận biến môi trường mới.                                                                       |
| Chatbot trả `RETRIEVAL_ONLY` hoặc không tìm trúng tài liệu sau khi bật Gemini      | KB trước đó được seed lúc còn là `mock`. Chạy `make seed-ai ARGS=--reindex` để tạo lại vector bằng `gemini-embedding-2`.                                                                  |
| Chatbot trả `RETRIEVAL_ONLY` kèm lý do `LLM_BUDGET_EXCEEDED`                       | Tổng token trong bảng `llm_usage` hôm nay (UTC) đã chạm `LLM_DAILY_TOKEN_BUDGET`. Tăng `LLM_DAILY_TOKEN_BUDGET` trong `.env` rồi `make up`, hoặc đợi qua ngày UTC mới.                    |
| `/api/ai/v1/*` trả `503 AI_DEGRADED`                                               | `AI_ENABLED=false` trong `.env`, hoặc circuit breaker đang mở sau nhiều lỗi provider liên tiếp (tự thử lại sau `LLM_CB_COOLDOWN_MS`).                                                     |
| Sửa/thêm file trong `data/kb/policies/*.md` nhưng CI `ai-eval` báo `FIXTURE_STALE` | Cần cập nhật lại fixture vector Gemini trước khi push: chạy `pnpm --filter @ticketing/ai eval:fixture` rồi kiểm lại bằng `pnpm --filter @ticketing/ai eval:ci` (xem `data/kb/README.md`). |

## Kiến trúc (AI-01)

| Thành phần          | File                                    | Ghi chú                                                                                                                          |
| ------------------- | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `LlmClient`         | `src/modules/llm/llm-client.ts`         | Che PII ngay tại client → `ResilientExecutor` → adapter `GeminiLlmProvider` hoặc `MockLlmProvider`. Không bao giờ truyền `tools` |
| `ResilientExecutor` | `src/modules/llm/resilient-executor.ts` | Kiểm trần token/ngày (UTC, đọc `llm_usage`) → circuit breaker → timeout → ghi `llm_usage`. Không log prompt hay câu trả lời      |
| `BudgetLedger`      | `src/modules/llm/budget-ledger.ts`      | Sổ giữ chỗ ngân sách DÙNG CHUNG cho LLM và embedding (một trần `LLM_DAILY_TOKEN_BUDGET`); giả định một instance                  |
| `Embedder`          | `src/modules/embedding/embedder.ts`     | `gemini-embedding-2`, 768 chiều, chuẩn hóa L2; Mock cho ra vector cố định theo nội dung. Sai số chiều được tính là lỗi           |
| Guardrail           | `src/modules/guardrail/pii.ts`          | `maskPii`: email, hộ chiếu, SĐT Việt Nam, CCCD/CMND (che theo cụm chữ số), họ tên đi sau cụm dẫn. Xem giới hạn ở đầu file        |
| `AI_ENABLED`        | `src/modules/ai-core/ai-switch.ts`      | Khi tắt: mọi `/v1/*` trả 503 `AI_DEGRADED` kèm `Retry-After`. `/health/*` và `/metrics` không bị ảnh hưởng                       |
| Lỗi AI              | `src/modules/llm/llm.errors.ts`         | Mọi lỗi LLM/embedding là `AiDegradedError`, tức 503 `AI_DEGRADED` kèm `reason`; không bao giờ thành 500                          |

**Cơ sở dữ liệu `ai_db`:**

- Nằm trên container **`postgres-ai`** riêng, image `pgvector/pgvector:pg16` ghim digest; cổng host 5433.
- Schema: `prisma/schema.prisma`. Migration được sửa tay: thêm HNSW cosine, cột `tsv` sinh tự động có chỉ mục GIN, các ràng buộc CHECK, outbox/inbox.
- Code runtime truy vấn bằng `pg`. Prisma chỉ dùng cho schema và migration.
- Extension `vector` không "trusted", nên phải do superuser tạo trong script init (`infra/postgres/ai-init`).

## Ingest dữ liệu (AI-02)

Hai consumer Inbox (`src/modules/ingest/ingest.service.ts`) giữ `items` và `interactions` đồng bộ. Ghi `processed_events` và handler nằm trong cùng một transaction. Message sai schema hoặc hết `AI_INGEST_MAX_ATTEMPTS` lượt thử thì vào `<topic>.dlq`.

| Consumer (group)     | Topic             | Message                               | Việc                                                                                                                                                                                                             |
| -------------------- | ----------------- | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ai-event-lifecycle` | `event.lifecycle` | `EventApproved` v1/v2, `EventUpdated` | Gọi `GET /api/event/v1/events/:id` và `GET /api/merch/v1/products?event_id=` qua Kong (`CATALOG_BASE_URL`), rồi upsert item EVENT và MERCH. Bản có `event_version` cũ hơn bị bỏ qua. Catalog trả 404 thì ẩn item |
|                      |                   | `EventCancelled` v1/v2                | Ẩn sự kiện và merch của nó, đặt `metadata.cancelled=true`. Đây là trạng thái cuối: message đến sau không làm hiện lại                                                                                            |
| `ai-booking-orders`  | `booking.orders`  | `OrderConfirmed`                      | Ghi tương tác `PURCHASE` cho item sự kiện và cho product merch (tra theo `metadata.sku_ids`). Unique `(order_id, item_id)` chặn ghi trùng                                                                        |

- Nội dung đổi thì xóa `embedding` để AI-03 tính lại.
- Consumer chỉ log id và loại message, không log nội dung hay số tiền.
- Ingest chạy cả khi `AI_ENABLED=false`, để dữ liệu không bị lệch. Đặt `AI_INGEST_ENABLED=false` để tắt hẳn ingest. Khi `NODE_ENV=test`, ingest mặc định tắt.
- Dữ liệu catalog có nhãn (nghệ sĩ Wikidata, persona, seed sự kiện): xem [`data/README.md`](data/README.md).

## Gợi ý (AI-03)

Module `src/modules/recommend/`. Mọi API trả 503 `AI_DEGRADED` khi `AI_ENABLED=false`. Các API gợi ý và thể loại là công khai (không cần JWT) và không trả dữ liệu cá nhân. Riêng `/v1/recommendations/me` (AI-10) bắt buộc JWT và chỉ trả dữ liệu dựa trên lịch sử của chính người gọi.

| API                                                     | Việc                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /v1/recommendations/similar?event_id=&k=`          | Sự kiện tương tự theo `item_neighbors`. Thiếu hàng xóm thì dự phòng: thịnh hành cùng thể loại → thịnh hành → sắp diễn ra                                                                                                                                                  |
| `GET /v1/recommendations/trending?k=&category=`         | Thịnh hành: Σ w·2^(−tuổi/72 h), w = PURCHASE 3, CLICK 2, VIEW 1, cửa sổ 30 ngày                                                                                                                                                                                           |
| `GET /v1/recommendations/merch?event_id=&k=`            | Merch của sự kiện (điểm 1 + độ quan tâm chuẩn hóa từ xem/click/mua) và của sự kiện tương tự; còn hàng đứng trước                                                                                                                                                          |
| `GET /v1/recommendations/me?k=` (bắt buộc JWT, AI-10)   | "Dành cho bạn": điểm lai lớn nhất so với 20 sự kiện gần nhất người dùng đã xem/click/mua; `reason` lấy từ thành phần trội (`SIMILAR_TO`, `ALSO_BOUGHT`), dự phòng `CATEGORY` → `TRENDING` → `UPCOMING`. Chỉ đọc lịch sử của người gọi, `Cache-Control: private, no-store` |
| `GET /v1/categories`, `GET /v1/categories/:slug/events` | 8 thể loại (seed ở migration `ai_categories_seed`, ánh xạ Wikidata P136) và sự kiện theo thể loại; `scope=all` trả cả sự kiện đã đóng bán/đã diễn ra (FE lọc catalog)                                                                                                     |

- **Điểm lai** (`algo_version=hybrid-v1`): `0,6·content + 0,3·cooccurrence + 0,1·popularity`. `content` là trung bình cosine TF-IDF (âm tiết + bigram, NFC, chữ thường) và cosine embedding; thiếu embedding thì chỉ TF-IDF. `cooccurrence = n_ab / √(n_a·n_b)` theo người dùng đã mua cả hai.
- **Loại trừ:** sự kiện ẩn, đã hủy, đã bắt đầu, hoặc đã hết đợt bán cuối (`metadata.sale_ends_at`, ingest ghi từ `sale_phases`).
- **Thể loại:** luật từ khóa (khớp dài nhất, không chồng lấn); không khớp thì lấy tâm cụm embedding gần nhất.
- **Job tính sẵn** (`recommend.job.ts`): embed item còn thiếu (tối đa 200/lượt, chia lô `EMBED_MAX_BATCH`, nghỉ `RECO_EMBED_PAUSE_MS` giữa hai lô, mặc định 30 s vì bậc miễn phí chặn sau khoảng 100 đoạn/phút; vector được lưu sau mỗi lô, lô lỗi như 429 thì giữ các lô đã lưu, phần còn lại dùng TF-IDF và được embed ở lượt sau — AI-18), gán thể loại, thay toàn bộ `item_neighbors` trong một transaction. Khóa advisory để hai instance không chạy chồng. Chạy mỗi `RECO_REFRESH_INTERVAL_S` giây (mặc định 600; 0 = tắt) hoặc chạy tay bằng `reco:rebuild`.

## Tín hiệu xem/click (AI-09)

`POST /v1/interactions` với body `{ item_type: EVENT|MERCH, ref_id, kind: VIEW|CLICK, anonymous_id? }`, trả 204. FE gửi VIEW khi mở trang sự kiện và CLICK khi bấm một gợi ý; các lượt này là trọng số VIEW/CLICK của "thịnh hành".

- Khách gửi `anonymous_id` (chuỗi ngẫu nhiên do trình duyệt sinh, kiểm bằng `ANONYMOUS_ID_PATTERN`). Có `Authorization: Bearer` thì JWT phải hợp lệ và chỉ ghi `user_id` (không nối `anonymous_id` với tài khoản). Không có cả hai thì 400 `ACTOR_REQUIRED`.
- Item không tồn tại hoặc đã ẩn thì bỏ qua (vẫn 204). Cùng người + item + kind trong 30 phút chỉ ghi một lượt (khóa advisory trong transaction, nên cả request trùng chạy song song), gửi lại an toàn và không cần `Idempotency-Key`.
- Kong giới hạn riêng route này 60 request/phút/IP (`ai-interactions` trong `infra/kong/kong.yml`) để hạn chế bơm điểm "thịnh hành".
- Không nhận văn bản tự do, nên không có PII.

## Đánh giá offline (AI-04)

`eval:reco` chạy leave-last-out cho Random, Popularity, Content và Hybrid, grid α/β/γ trên tập validation tách riêng, và đo accuracy thể loại. Công cụ tính trong bộ nhớ: không đọc DB, không gọi LLM, không cần khóa. Mã nằm trong `src/modules/recommend/eval/`. Kết quả và giới hạn: [docs/test-reports/ai-recommender-eval.md](../../docs/test-reports/ai-recommender-eval.md).

- `--dataset synthetic`: persona × nghệ sĩ Wikidata, seed 20261212, dữ liệu **tổng hợp**.
- `--dataset uci`: đọc mọi `.xlsx`/`.csv` trong `data/uci/` (gitignore), xem `data/README.md`.
- `--out <file.json>`: ghi thêm kết quả đầy đủ.

## Kho tri thức và truy xuất lai (AI-05)

Module `src/modules/kb/`. Dữ liệu nguồn và giấy phép: [data/kb/README.md](data/kb/README.md).

- **Nguồn:** 12 tài liệu chính sách (`data/kb/policies/*.md`) và 12 câu FAQ trong `apps/web/src/mocks/seed/faq.json` (chỉ đọc). Nạp bằng `make seed` / `make seed-ai` (hoặc `pnpm --filter @ticketing/ai kb:seed`); id tài liệu tất định nên chạy lại an toàn, tài liệu không đổi thì không embed lại.
- **Chunk theo mục:** mỗi tiêu đề `##` là một chunk (mục dài quá 1.200 ký tự thì tách theo đoạn văn); nguồn (`source`, `source_url`) nằm ở tài liệu.
- **Index:** embed theo lô `EMBED_MAX_BATCH`, nghỉ ít nhất `KB_EMBED_PAUSE_MS` giữa hai lượt gọi. Embedder lỗi thì chunk vẫn được lưu với embedding rỗng và tìm được bằng `tsvector`; `POST /v1/admin/kb/reindex` bổ sung vector sau.
- **Truy xuất** (`KbRetriever`, dùng cho chat ở AI-06): `tsvector` (`to_tsquery('simple')` nối OR, `ts_rank_cd`) và vector (cosine, chỉ so vector cùng model), mỗi nhánh 20 ứng viên, gộp bằng RRF (k = 60). Chỉ tìm tài liệu `ACTIVE` và `trusted`. Embedder lỗi (timeout, 429, breaker mở, hết ngân sách) thì tự quay về chỉ `tsvector` (`mode: "lexical"`). Câu hỏi không được ghi log.
- **API admin (role ADMIN):**

| API                                         | Việc                                                                        |
| ------------------------------------------- | --------------------------------------------------------------------------- |
| `GET /v1/admin/kb/documents?cursor=&limit=` | Danh sách tài liệu (phân trang cursor theo id)                              |
| `GET /v1/admin/kb/documents/:id`            | Chi tiết tài liệu                                                           |
| `PUT /v1/admin/kb/documents/:id`            | Tạo hoặc thay (id do client cấp, gửi lại cùng nội dung là no-op), rồi index |
| `DELETE /v1/admin/kb/documents/:id`         | Lưu trữ (`ARCHIVED`) và xóa chunk                                           |
| `POST /v1/admin/kb/reindex?document_id=`    | Chunk và embed lại một hoặc mọi tài liệu còn hiệu lực                       |

- **Đánh giá nhanh:** `eval:kb` đo hit@1/3/5 và MRR@10 cho chỉ `tsvector`, chỉ vector và RRF trên `data/kb/eval-draft.jsonl` (20 câu nháp, tổng hợp). Cần chạy `kb:seed` trước. Với `LLM_PROVIDER=mock` thì chỉ cột `tsvector` có ý nghĩa. Số liệu chính thức thuộc AI-07.

## Chat RAG (AI-06, AI-19)

Module `src/modules/chat/`, guardrail ở `src/modules/guardrail/{pii,injection,citations}.ts`, prompt có phiên bản ở `src/prompts/{chat-answer,chat-route,chat-event-answer}.v1.md` (nest-cli copy sang `dist/prompts`). Thiết kế mở rộng AI-19: [ADR-0033](../../docs/adr/0033-ai-chat-multiturn-event-context.md).

`POST /v1/chat` với body `{ question, session_id?, event_id? }`. Khách vãng lai gọi được; nếu có header `Authorization: Bearer` thì JWT phải hợp lệ (sai → 401). Luồng xử lý:

1. **Bỏ ký tự điều khiển** (NUL…; câu chỉ gồm khoảng trắng hoặc ký tự điều khiển trả 400), rồi **che PII một lần ở cửa vào.** Truy xuất, prompt, DB và log chỉ thấy bản đã che; `LlmClient` che thêm một lớp.
2. **Chặn prompt injection bằng heuristic** (tiếng Việt, tiếng Anh, có dấu và không dấu). Khớp thì trả `REFUSED`/`INJECTION_SUSPECTED`, không truy xuất và không gọi LLM.
3. **Ý định cá nhân tầng 1 (`PERSONAL_ORDER`, A3)** kiểm trên câu gốc (vì che PII làm hỏng UUID). Nhận ra khi có UUID, mẫu _"tôi + kiểm tra/tra cứu + đơn/vé"_, mẫu tiếng Việt tự nhiên (_"tôi đang có vé nào"_, _"liệt kê vé của tôi"_), hoặc đủ sở hữu + bản ghi + tra cứu (trừ câu hỏi hướng dẫn vị trí hiển thị vé điện tử chung). Khách thì `LOGIN_REQUIRED` kèm `/login`; đã đăng nhập thì gọi công cụ chỉ đọc AI-14, kết quả không vào LLM.
4. **Hội thoại nhiều lượt & Router 1 lượt (AI-19):** khi phiên có lịch sử (`CHAT_HISTORY_TURNS`, mặc định 4 cặp, lọc bỏ `[TOOL_RESULT:%`), hoặc có `event_id`, hoặc câu có dấu hiệu hỏi sự kiện, hoặc lượt 1 trượt FAQ có ngôi thứ nhất → gọi `chat-route.v1.md` (`purpose="intent"`, `temperature=0`, JSON kiểm `zod.strict()`) để phân loại `PUBLIC_FAQ | EVENT_INFO | PERSONAL_TICKETS | PERSONAL_ORDER | OUT_OF_SCOPE` và viết lại câu hỏi độc lập. Router lỗi/timeout/injection thì hạ cấp êm về câu hỏi gốc.
5. **Nhánh sự kiện (`EVENT_INFO`, AI-19):** gọi REST catalog công khai (`getEvent` kèm `venue.capacity` + `listProducts`, hoặc `searchEvents` khi không có `event_id`). Prompt `chat-event-answer.v1.md` tách `<event_facts>` và `<event_description>` (untrusted); hậu kiểm số `UNGROUNDED_NUMBER`, LLM lỗi thì trả `RETRIEVAL_ONLY` có cấu trúc kèm link `/events/:id`.
6. **Nhánh FAQ — Truy xuất `CHAT_TOP_K` đoạn và kiểm ngưỡng.** Đạt khi cosine nhánh vector ≥ `CHAT_MIN_VECTOR_SCORE` **hoặc** độ phủ từ khóa ≥ `CHAT_MIN_LEXICAL_COVERAGE`. Không đạt thì trả `REFUSED`/`LOW_CONFIDENCE` kèm `CHAT_SUPPORT_URL`.
7. **Gọi LLM (FAQ):** ngữ cảnh bọc `<context>`/`<source id="Sx">`, câu hỏi bọc `<question>` (neutralize `<`/`>`), `temperature = 0,1`, không dùng tool. Hậu kiểm trích nguồn (`CITATION_INVALID`/`CITATION_MISSING`), `KHONG_CO_THONG_TIN` (`NO_ANSWER_IN_CONTEXT`), và số liệu (`UNGROUNDED_NUMBER`).
8. **LLM lỗi** (timeout, 5xx, 429, breaker mở, hết ngân sách, input quá dài) → 200 `RETRIEVAL_ONLY` kèm nguồn/tóm tắt sự kiện. AI tắt thì middleware trả 503 `AI_DEGRADED`.
9. **Lưu** `chat_sessions` và `chat_messages` (đã che PII, TTL 30 ngày, `ChatPurgeScheduler` dọn định kỳ). Session chỉ dùng lại khi còn hạn và đúng chủ.

Log và metric chỉ chứa mã (intent, mode, reason), không chứa văn bản hỏi hay đáp.

## Công cụ chỉ đọc cho chatbot (AI-14)

Code ở `src/modules/chat/personal-tools.ts`. Dùng cho câu hỏi A3 của người đã đăng nhập.

- **Chọn công cụ bằng luật, không dùng LLM.** Danh sách trắng chỉ có 2 công cụ:
  - Câu có UUID thì gọi `get_my_order`, tức `GET /api/booking/v1/orders/:id`.
  - Câu nhắc "vé" thì gọi `list_my_tickets`, tức `GET /api/ticket/v1/tickets?limit=5`. Đây là trang đầu, theo thứ tự ticket-service sắp (`id` tăng dần, tức vé cũ trước), nên chat ghi "Một số vé của bạn" và trỏ về `/tickets` khi còn vé khác.
  - Câu nhắc "đơn" mà không có mã thì trả mẫu `ORDER_ID_REQUIRED`.
- **Gọi qua Kong bằng chính JWT của người hỏi.** Không dùng internal key. Gốc URL là `CHAT_TOOL_BASE_URL`; bỏ trống thì dùng `CATALOG_BASE_URL`. Timeout `CHAT_TOOL_TIMEOUT_MS`.
- **Kết quả theo mẫu cố định** (`answer_mode: TEMPLATE`, reason `TOOL_TICKETS` / `TOOL_ORDER`). Kết quả **không vào LLM**. `chat_messages` chỉ lưu `[TOOL_RESULT:<tool>:<reason>]`, log không ghi mã đơn hay token.
- **Lỗi không làm vỡ chat** (vẫn trả 200):
  - 404 thành `ORDER_NOT_FOUND`. Booking lọc theo chủ đơn, nên đơn của người khác cũng ra 404.
  - 401 thành `LOGIN_REQUIRED`.
  - 5xx hoặc timeout thành `PERSONAL_LOOKUP_UNAVAILABLE`, kèm link `/tickets`.
- **Rate limit** theo người dùng: `CHAT_TOOL_RATE_LIMIT_PER_MIN` lượt mỗi phút (mặc định 10), giữ trong bộ nhớ. Vượt thì trả `TOOL_RATE_LIMITED`.

## Đánh giá RAG (AI-07)

`eval:rag` chạy bộ `data/kb/eval-rag.jsonl` (tổng hợp, gồm câu trong phạm vi, ngoài phạm vi và injection) tuần tự, nghỉ `--pause-ms` (mặc định 4000) giữa các câu:

1. **Truy xuất** (câu trong phạm vi): hit@1/3/5 và MRR@10 cho chỉ `tsvector`, chỉ vector và RRF. Mỗi câu chỉ embed một lần cho cả hai lượt.
2. **Trả lời** (mọi câu): đi đúng luồng `ChatService` của production (che PII, chặn injection, ý định, ngưỡng, prompt có phiên bản, hậu kiểm). Khác production ở hai điểm:
   - không ghi `chat_messages`;
   - LLM được gọi với `purpose=eval`.
   - Đo: tỷ lệ từ chối đúng, trích nguồn hợp lệ, trích đúng đoạn gold, p50/p95 và token lấy từ usage.

```bash
pnpm --filter @ticketing/ai kb:seed -- --reindex     # KB phải được embed bằng đúng Embedder đang dùng
pnpm --filter @ticketing/ai eval:rag -- --out ../../docs/test-reports/ai-rag-eval.json --sheet-dir ../../docs/test-reports
# chấm cột điểm trong ai-rag-eval.grades.csv (0/1/2), rồi tổng hợp lại mà không gọi API:
pnpm --filter @ticketing/ai eval:rag -- --from ../../docs/test-reports/ai-rag-eval.json --grades ../../docs/test-reports/ai-rag-eval.grades.csv
```

- Nếu KB không có vector nào cùng model với Embedder hiện tại, tool dừng với `KB_NOT_EMBEDDED`.
- Từ AI-18, backend Gemini gửi mỗi đoạn một Content nên lô `EMBED_MAX_BATCH` trả đủ vector; không cần đặt `EMBED_MAX_BATCH=1` nữa (lỗi cũ ghi ở `docs/agent/runs/AI-07.md`).
- Kết quả và cách đọc: `docs/test-reports/ai-rag-eval.md`.

## Tìm kiếm ngôn ngữ tự nhiên (AI-13)

Module `src/modules/search/`, prompt có phiên bản ở `src/prompts/search-parse.v1.md`.

`POST /v1/search/parse` nhận body `{ query (1–200 ký tự), k? (1–50, mặc định 10) }`. Khách vãng lai gọi được. Kong giới hạn route này 20 lượt/phút/IP, giống chat.

1. **Tách bộ lọc bằng LLM.** Purpose là `search-parse`, temperature 0. `LlmClient` che PII trước khi gửi. Câu tìm kiếm được bọc trong `<query>` và đi qua `neutralizeDelimiters`. LLM chỉ trả JSON gồm `q`, `category`, `date_from`, `date_to` (ngày Việt Nam, bao gồm cả hai đầu), `min_price_vnd`, `max_price_vnd`.
2. **Kiểm bằng zod** (`.strict()`, khóa lạ là sai), rồi **hậu kiểm chống bịa**:
   - slug thể loại phải có trong bảng `categories`;
   - `q` phải là chuỗi con của câu gốc (so không dấu);
   - ngày phải có thật trên lịch;
   - khoảng ngày và khoảng giá không được ngược.
3. **Dự phòng tìm từ khóa.** Dùng khi LLM lỗi (timeout, 429, 5xx, breaker mở, hết ngân sách) hoặc đầu ra trượt bước 2. Cách làm: lấy thể loại theo luật từ khóa AI-03; nếu không ra thể loại thì `q` là nguyên câu. Phản hồi có `mode: "KEYWORD"` và mã `reason`.
4. **Gọi catalog.** Gọi `GET /api/event/v1/events` qua Kong, sắp theo `start_at`. Chỉ lấy sự kiện chưa bắt đầu, hoặc từ `date_from` nếu có. Nếu có thể loại thì lấy 1 trang (tối đa 100 sự kiện) rồi giao với các sự kiện cùng thể loại trong `ai_db`. Catalog lỗi thì trả 503 `CATALOG_UNAVAILABLE`.

Không lưu và không log câu tìm kiếm. Log chỉ ghi `mode`, `reason`, tên các trường có giá trị và độ trễ. Đánh giá độ khớp bộ lọc trên 30 câu tổng hợp: `pnpm --filter @ticketing/ai eval:search`, kết quả ở `docs/test-reports/ai-search-eval.md`.

## Lệnh

| Lệnh                      | Việc                                                                                                       |
| ------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `dev` / `build` / `start` | chạy watch / biên dịch / chạy bản build                                                                    |
| `lint` / `typecheck`      | ESLint / tsc                                                                                               |
| `test`                    | unit (`src/**/*.spec.ts`), chỉ dùng Mock                                                                   |
| `test:int`                | integration, Testcontainers với image pgvector đã ghim (cần Docker)                                        |
| `test:conc`               | concurrency (`test/concurrency/*.conc-spec.ts`)                                                            |
| `openapi:export`          | ghi `openapi.json` (commit file này)                                                                       |
| `smoke:llm`               | gọi Gemini thật một lần (cần khóa; không chạy trong CI)                                                    |
| `reco:rebuild`            | chạy một lượt job tính sẵn gợi ý (cần `DATABASE_URL`)                                                      |
| `eval:reco`               | đánh giá recommender offline (`--dataset synthetic\|uci`, AI-04)                                           |
| `kb:seed`                 | nạp tài liệu chính sách + FAQ vào kho tri thức (cần `DATABASE_URL`; `--reindex` embed lại tất cả)          |
| `eval:kb`                 | hit@k / MRR trên tập câu nháp (`--cases`, `--out`; AI-05)                                                  |
| `eval:rag`                | đánh giá RAG đầy đủ trên bộ câu AI-07 (`--out`, `--sheet-dir`, `--from --grades`)                          |
| `eval:fixture`            | sinh/cập nhật `data/kb/embeddings.fixture.json` (tái sử dụng vector cũ; `--fresh` để tạo lại toàn bộ)      |
| `eval:ci`                 | chạy gate đánh giá RAG trong CI bằng fixture vector + LLM Mock, đối chiếu `data/kb/eval-gate.json` (AI-12) |
| `eval:search`             | độ khớp bộ lọc tìm kiếm ngôn ngữ tự nhiên so với tìm từ khóa (`--out`, `--pause-ms`; AI-13)                |
| `prisma:migrate:create`   | `prisma migrate dev --create-only --name <mô_tả>`, rồi sửa SQL                                             |

## Metric

Ngoài `http_server_request_duration_seconds`:

- `ai_provider_calls_total{provider,purpose,status,reason}`;
- `ai_provider_tokens_total{provider,direction}`;
- `ai_provider_latency_seconds{provider,purpose}`;
- `ai_pii_masked_total{kind}`;
- `ai_ingest_messages_total{consumer,result}`;
- `ai_kb_search_total{mode}` (`lexical` tăng nghĩa là Embedder đang lỗi);
- `ai_chat_answers_total{intent,mode,reason}`, `ai_chat_latency_seconds{mode}` (AI-06);
- `ai_search_parse_total{mode,reason}`, `ai_search_latency_seconds{mode}` (AI-13). Tỷ lệ `mode="KEYWORD"` tăng nghĩa là LLM đang lỗi hoặc trả sai.

Nhãn chỉ nhận giá trị hữu hạn. Không public `/metrics` (Kong đã chặn).
