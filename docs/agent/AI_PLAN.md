# AI_PLAN: kế hoạch phần AI (UC-06 gợi ý, UC-16 trợ lý RAG)

> Đọc file này cùng [ADR-0026](../adr/0026-ai-approach.md) trước khi làm bất kỳ task AI nào (`CLAUDE.md`, mục "Phần AI").
> Đặc tả use case: [docs/specs/ai-uc-06-16.md](../specs/ai-uc-06-16.md).
> Khảo sát và lý do chọn phương án: `docs/agent/runs/AI-analysis.md` và `docs/agent/runs/AI-analysis-v2.md` (nhánh `docs/ai-analysis`).
> Quy trình làm task vẫn theo `AGENTS.md`: mỗi task là 1 nhánh, 1 PR, 1 run report `docs/agent/runs/AI-xx.md`, xong thì dừng và báo cáo.

## 1. Quyết định đã chốt (2026-12-09)

| Chủ đề                    | Quyết định                                                                                                                   |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Hướng làm sâu             | **Truy xuất thông tin và xếp hạng cho nền tảng bán vé.** Hai trụ cột: gợi ý (UC-06) và trợ lý RAG (UC-16). Không fine-tune   |
| Mốc thời gian             | Nộp báo cáo **2026-12-17** · dừng code **2026-12-20** · deploy hoàn chỉnh một lần trước buổi bảo vệ **2026-12-22**           |
| Ngôn ngữ                  | `services/ai` viết bằng TypeScript/NestJS (ADR-0026, quyết định 2)                                                           |
| LLM chính                 | Gemini API **bậc miễn phí**, `gemini-3.5-flash-lite` (đổi từ `2.5-flash-lite` ngày 2026-12-10: dự án mới bị 404)             |
| LLM dự phòng              | Chế độ "chỉ truy xuất": trả đoạn tài liệu khớp nhất kèm nguồn. Bedrock đã bỏ (Tuấn, 2026-12-09)                              |
| Test / CI / load test     | Mock, không gọi API thật                                                                                                     |
| Embedding                 | `gemini-embedding-2`, 768 chiều. Lỗi thì chỉ dùng `tsvector`                                                                 |
| Ràng buộc từ bậc miễn phí | Che PII trước khi gửi; kết quả công cụ cá nhân không vào LLM; người dùng từ 18 tuổi; UI thông báo gửi dữ liệu tới bên thứ ba |
| Lưu trữ                   | Container `postgres-ai` riêng (pgvector); không dùng Redis chung                                                             |
| Dữ liệu sự kiện           | Lấy qua REST công khai; không đổi hợp đồng                                                                                   |
| Thể loại                  | ai-service suy ra, khoảng 8 thể loại ánh xạ từ Wikidata P136                                                                 |
| FE                        | Agent được sửa `apps/web`; Vũ review                                                                                         |
| Lịch sử chat              | Bản đã che PII, TTL 30 ngày                                                                                                  |
| Đã bỏ                     | Cache ngữ nghĩa, dự phòng Bedrock (AI-11), phát hiện bất thường (AI-16), buổi thử nghiệm với người dùng (AI-17)              |

## 2. Kiến trúc

```mermaid
flowchart TB
  subgraph Core[Nền tảng AI dùng chung - services/ai]
    LLM[LlmClient: Gemini free → lỗi thì chỉ truy xuất<br/>Mock cho test; timeout, circuit breaker, trần token/ngày]
    EMB[Embedder: gemini-embedding-2, 768d<br/>lỗi thì dùng tsvector]
    GR[Guardrail: che PII, chống injection,<br/>kiểm trích nguồn, công tắc AI_ENABLED]
    RET[Retrieval: pgvector + tsvector + RRF]
    EV[Eval harness: offline + CI]
  end
  subgraph P1[Trụ cột 1 - Khám phá và gợi ý UC-06]
    R1[Tương tự] & R2[Thịnh hành] & R3[Dành cho bạn + giải thích] & R4[Merch liên quan] & R5[Thể loại] & R6[Tìm kiếm ngôn ngữ tự nhiên]
  end
  subgraph P2[Trụ cột 2 - Trợ lý RAG UC-16]
    C1[RAG có trích nguồn + ý định + từ chối] & C2[Nhiều lượt + SSE] & C3[Công cụ chỉ đọc]
  end
  subgraph Ext[Mở rộng mỏng]
    X1[Nháp mô tả sự kiện] & X2[Tóm tắt bán vé]
  end
  P1 --> RET & EMB & EV
  P2 --> RET & EMB & LLM & GR & EV
  Ext --> LLM & GR
  KF[(Kafka: event.lifecycle, booking.orders)] -->|Inbox| Core
  Core -->|REST công khai| CAT[event / merch catalog]
  Core --> DB[(postgres-ai: ai_db + pgvector)]
  Kong[Kong /api/ai] --> Core
  FE[apps/web] --> Kong
```

**Ghi chú thiết kế:**

- Port dev **3010**.
- `ai_db` theo ERD ở `architecture-v2.md:1015-1071`, bổ sung các bảng `item_neighbors`, `categories`, `llm_usage`. Schema chốt ở AI-01.
- Kết quả gợi ý được tính sẵn vào bảng, không dùng Redis chung, vì Redis đang `noeviction` (ADR-0002).

## 3. Danh mục tính năng theo đợt

Ước lượng ngày công là ước lượng thô.

### Đợt 1: MUST (phải có trong báo cáo ngày 17/12)

| #   | Tính năng                                                                                                                  | UC     | Giá trị               | Phụ thuộc                                       | Tái dùng                               | Rủi ro chính                          | Ngày | Cách đo                                             | Task  |
| --- | -------------------------------------------------------------------------------------------------------------------------- | ------ | --------------------- | ----------------------------------------------- | -------------------------------------- | ------------------------------------- | ---- | --------------------------------------------------- | ----- |
| F1  | Nền tảng: service, `postgres-ai`, Kong, LlmClient (Gemini + Mock), Embedder, Guardrail, `AI_ENABLED`                       | chung  | Nền cho mọi tính năng | Image pgvector, khóa Gemini                     | `auth-guard`, `common`, `outbox-inbox` | Quota Gemini chưa rõ                  | 1,0  | Health qua Kong, test Mock                          | AI-01 |
| F2  | Ingest sự kiện, merch và lượt mua qua Inbox                                                                                | 06     | Dữ liệu cho gợi ý     | `EventApproved`, `OrderConfirmed`, REST catalog | `InboxConsumer`                        | Message trùng hoặc cũ                 | 1,0  | Test idempotent                                     | AI-02 |
| F3  | Gợi ý tương tự (TF-IDF/embedding + đồng mua)                                                                               | 06     | Trụ cột 1             | F2                                              | Embedder                               | Dữ liệu thưa                          | 0,5  | HR@K, MRR                                           | AI-03 |
| F4  | Thịnh hành (suy giảm theo thời gian) cho A1/A3                                                                             | 06     | Cold start            | F2                                              | —                                      | Thiên lệch phổ biến                   | 0,25 | coverage                                            | AI-03 |
| F5  | Suy luận thể loại và API lọc                                                                                               | 06     | Bộ lọc thể loại       | Nhãn Wikidata                                   | Embedder                               | Sai nhãn                              | 0,25 | Accuracy, macro-F1                                  | AI-03 |
| F6  | Gợi ý merch liên quan, ưu tiên còn hàng                                                                                    | 06     | Bán kèm               | `sku.available`                                 | F3                                     | Hàng hết                              | 0,25 | HR trên UCI                                         | AI-03 |
| F7  | Eval offline cho gợi ý (tổng hợp + UCI)                                                                                    | 06     | Chiều sâu, số liệu    | F3–F6                                           | EV                                     | Dữ liệu tổng hợp tự khớp với chính nó | 0,75 | Bảng 4 phương pháp                                  | AI-04 |
| F8  | Kho tri thức, chunking, truy xuất lai RRF, API admin cho KB                                                                | 16     | Trụ cột 2             | F1                                              | RET, EMB                               | Chunk sai ranh giới                   | 0,75 | hit@k, MRR                                          | AI-05 |
| F9  | Chat RAG: ý định, ngưỡng từ chối, trích nguồn, che PII, A3 yêu cầu đăng nhập, lưu log TTL                                  | 16     | Trụ cột 2             | F8                                              | LLM, GR                                | Ảo giác, injection                    | 1,25 | Test injection và PII                               | AI-06 |
| F10 | Eval RAG ≥ 50 câu                                                                                                          | 16     | Chiều sâu, số liệu    | F9                                              | EV                                     | Quota bậc miễn phí                    | 0,75 | hit@k, MRR, độ trung thực, từ chối đúng, p95, token | AI-07 |
| F11 | FE: widget tương tự/thịnh hành/merch, lọc thể loại, ghi xem/click, khung chat có thông báo bên thứ ba và FAQ dự phòng (A4) | 06, 16 | Ứng dụng thật         | F3–F9                                           | —                                      | AI lỗi làm vỡ UI                      | 1,0  | E2E, timeout ẩn widget                              | AI-09 |

### Đợt 2: SHOULD (làm trước 17/12 nếu kịp; nếu không thì làm 18–20/12, chỉ đưa vào demo)

| #   | Tính năng                                                                    | UC    | Giá trị                | Phụ thuộc               | Rủi ro                                   | Ngày | Cách đo                    | Task          |
| --- | ---------------------------------------------------------------------------- | ----- | ---------------------- | ----------------------- | ---------------------------------------- | ---- | -------------------------- | ------------- |
| F12 | "Dành cho bạn" (A2) + giải thích lý do ("Vì bạn đã xem X")                   | 06    | Cá nhân hóa, minh bạch | F2, F3, JWT             | Lộ sở thích                              | 0,5  | HR@K theo người dùng       | AI-10         |
| F13 | Chat streaming SSE + nhiều lượt (viết lại câu hỏi theo ngữ cảnh)             | 16    | Trải nghiệm            | F9                      | Ngữ cảnh dài gây injection               | 0,5  | p50/p95 đến token đầu tiên | AI-09 / AI-06 |
| F15 | Eval trong CI (truy xuất với embedding cố định, LLM Mock)                    | chung | Độ nghiêm túc          | F10                     | Ngưỡng bị nới để cho qua (AGENTS luật 7) | 0,5  | Gate CI                    | AI-12         |
| F16 | Dashboard chất lượng AI (độ trễ, token, tỷ lệ từ chối, CTR) + feedback 👍/👎 | chung | Vận hành               | Metrics, Grafana sẵn có | —                                        | 0,5  | Có panel                   | AI-12         |

### Đợt 3: COULD (đã chọn)

| #   | Tính năng                                                                                            | UC      | Giá trị                                 | Phụ thuộc                             | Rủi ro                                                       | Ngày  | Cách đo                           | Task  |
| --- | ---------------------------------------------------------------------------------------------------- | ------- | --------------------------------------- | ------------------------------------- | ------------------------------------------------------------ | ----- | --------------------------------- | ----- |
| F17 | Tìm kiếm ngôn ngữ tự nhiên: LLM tách câu thành bộ lọc kiểm bằng zod, rồi gọi catalog và lọc thể loại | 06      | Rất dễ thấy khi demo; làm sâu trụ cột 1 | F1, F5, catalog                       | Bộ lọc bị bịa: luôn kiểm schema, lỗi thì quay về tìm từ khóa | 0,75  | Độ khớp bộ lọc trên khoảng 30 câu | AI-13 |
| F18 | Công cụ chỉ đọc cho chatbot ("vé của tôi", "đơn của tôi")                                            | 16      | A3 có nội dung thật                     | F9, `GET /tickets`, `GET /orders/:id` | IDOR, confused deputy, injection, PII sang bậc miễn phí      | 0,75  | Test IDOR và injection            | AI-14 |
| F19 | Nháp mô tả sự kiện cho Organizer; tóm tắt bán vé nếu còn thời gian                                   | mở rộng | Hỗ trợ ban tổ chức                      | F1, form organizer, finance stats     | Bịa thông tin: luôn ghi "nháp", người dùng phải sửa và duyệt | 0,5–1 | Kiểm khớp số (tóm tắt)            | AI-15 |

### Đã bỏ (không làm)

| Tính năng                              | Lý do                                                                                |
| -------------------------------------- | ------------------------------------------------------------------------------------ |
| Cache ngữ nghĩa                        | Tuấn bỏ ngày 2026-12-09                                                              |
| Phát hiện bất thường / đầu cơ (AI-16)  | Tạo thành trụ cột thứ ba làm loãng hướng làm sâu; không có nhãn để đánh giá          |
| Kiểm duyệt nội dung tin rao resale     | Tin rao không có trường văn bản tự do (`services/resale/prisma/schema.prisma:14-29`) |
| Buổi thử nghiệm với người dùng (AI-17) | Tuấn bỏ. Báo cáo ghi rõ không có dữ liệu người dùng thật                             |
| F14 Dự phòng LLM bằng Bedrock (AI-11)  | Tuấn bỏ ngày 2026-12-09. Dự phòng khi Gemini lỗi là chế độ "chỉ truy xuất" (F9)      |

## 4. Đặc tả task

Mỗi task: mục tiêu · phụ thuộc · ước lượng · phạm vi · tiêu chí xong · kiểm chứng · mục báo cáo.

**Quy tắc chung cho mọi task:**

- Review bằng subagent `ai-reviewer`.
- Task chạm prompt, guardrail hoặc công cụ chatbot thì ghi "Cần 2 người đọc" trong PR.

### AI-00: Kế hoạch, ADR, đặc tả UC

- **Mục tiêu:** chốt hướng AI bằng tài liệu.
- **Phụ thuộc:** không.
- **Ước lượng:** 0,25 ngày.
- **Phạm vi:** `AI_PLAN.md`, ADR-0026, `docs/specs/ai-uc-06-16.md`, sửa các tham chiếu tới ADR 0011, bảng task AI trong `STATUS.md`.
- **Tiêu chí xong:** tài liệu đã merge.
- **Mục báo cáo:** 1–3.

### AI-01: Nền tảng ai-service

- **Mục tiêu:** có service chạy được qua Kong, cùng các thành phần dùng chung.
- **Phụ thuộc:** AI-00.
- **Ước lượng:** 1,0.
- **Phạm vi:**
  - Sinh từ `scripts/new-service.sh`, port 3010.
  - Schema env bằng zod, đồng thời cập nhật `.env.example`. Tên biến dự kiến: `AI_ENABLED`, `LLM_PROVIDER` (`gemini|mock`), `GEMINI_API_KEY`, `LLM_MODEL`, `EMBEDDING_MODEL`, `EMBEDDING_DIM=768`, `LLM_DAILY_TOKEN_BUDGET`, `CATALOG_BASE_URL`.
  - Container `postgres-ai` (image `pgvector/pgvector:pg16`, ghim digest qua biến `POSTGRES_AI_IMAGE`; phải `docker pull` thành công trước khi commit). Có trong compose dev và prod.
  - Prisma schema `ai_db` gồm cột `vector(768)`; migration dùng `--create-only` rồi sửa tay SQL: `CREATE EXTENSION vector`, chỉ mục HNSW, `tsvector`.
  - Kong route `/api/ai` trong `kong.yml` và `kong.demo.yml`, rate-limit riêng cho chat.
  - `LlmClient` (Gemini + Mock), `Embedder`, `Guardrail` (che PII), công tắc `AI_ENABLED`.
  - Chọn SDK Gemini chính thức cho JS, nêu lý do theo `CONVENTIONS.md` mục 8.
- **Tiêu chí xong:**
  - `/health/ready` đạt qua Kong.
  - Test che PII đạt (email, số điện thoại, CCCD).
  - Test LlmClient với Mock đạt (timeout, circuit breaker, trần token).
  - Test integration chạy migration trên Testcontainers có pgvector.
- **Kiểm chứng:** lint, typecheck, test, test:int, `make verify`.
- **Mục báo cáo:** 4.

### AI-02: Ingest dữ liệu và catalog có nhãn

- **Mục tiêu:** `items` và `interactions` luôn đồng bộ, và có catalog đủ đa dạng cho demo và đánh giá.
- **Phụ thuộc:** AI-01.
- **Ước lượng:** 1,0.
- **Phạm vi:**
  - Consumer `event.lifecycle` (`EventApproved` v1/v2, `EventCancelled`): gọi REST `GET /v1/events/:id` và `GET /v1/products?event_id=`, rồi upsert `items`; sự kiện bị hủy thì ẩn.
  - Consumer `booking.orders` (`OrderConfirmed`): ghi `interactions` loại PURCHASE.
  - Script lấy nghệ sĩ Việt Nam kèm thể loại từ Wikidata (CC0), cùng cách với `scripts/fetch-venues.mjs`.
  - Seed sự kiện "nghệ sĩ × venue" qua **API organizer của event-service** (không ghi thẳng DB); gắn nhãn tổng hợp.
  - Tải persona (Nemotron-Personas-Vietnam, CC BY 4.0) thành file dữ liệu cho AI-04.
- **Tiêu chí xong:**
  - Gửi trùng message 2 lần thì kết quả vẫn như 1 lần.
  - Message sai schema thì vào DLQ.
  - Sự kiện bị hủy không còn trong kết quả.
  - Nguồn và giấy phép được ghi trong README của dữ liệu.
- **Kiểm chứng:** test:int với Kafka thật (Testcontainers).
- **Mục báo cáo:** 4.

### AI-03: Recommender

- **Mục tiêu:** làm F3–F6.
- **Phụ thuộc:** AI-02.
- **Ước lượng:** 1,25.
- **Phạm vi:**
  - TF-IDF tiếng Việt (chuẩn hóa NFC, chữ thường, unigram và bigram âm tiết) và embedding.
  - Đồng mua item–item.
  - Thịnh hành với suy giảm theo thời gian.
  - Điểm lai `α·content + β·cooccurrence + γ·popularity`.
  - Job tính sẵn `item_neighbors`.
  - Suy luận thể loại: luật từ khóa cộng tâm cụm embedding.
  - API: `GET /v1/recommendations/similar?event_id=&k=`, `/trending`, `/merch?event_id=`, `GET /v1/categories`, `GET /v1/categories/:slug/events`.
  - Loại sự kiện đã hủy hoặc đã đóng bán; merch ưu tiên `available > 0`.
- **Tiêu chí xong:**
  - Unit test cho công thức, cold start và loại trừ.
  - OpenAPI đã export.
- **Mục báo cáo:** 5.1, 7.1.

### AI-04: Đánh giá recommender offline

- **Mục tiêu:** có số liệu thật cho chương đánh giá.
- **Phụ thuộc:** AI-03.
- **Ước lượng:** 0,75.
- **Phạm vi:**
  - Bộ sinh tương tác từ persona, có seed cố định.
  - Đánh giá leave-last-out cho Random, Popularity, Content và Hybrid.
  - Chạy lại trên UCI Online Retail II (giao dịch thật, CC BY 4.0).
  - Grid α/β/γ trên tập validation tách riêng.
  - Accuracy của bộ suy luận thể loại so với nhãn Wikidata.
- **Tiêu chí xong:** có `docs/test-reports/ai-recommender-eval.md` với lệnh chạy, seed, bảng HR@5/10, P@K, R@K, MRR, coverage và phần ghi rõ giới hạn của dữ liệu tổng hợp.
- **Mục báo cáo:** 5.1, 7.1.

### AI-05: Kho tri thức và truy xuất lai

- **Mục tiêu:** làm F8.
- **Phụ thuộc:** AI-01.
- **Ước lượng:** 0,75.
- **Phạm vi:**
  - Tài liệu gồm: chính sách viết lại từ các ADR (giữ ghế, thanh toán, hoàn tiền, resale, check-in) và `apps/web/src/mocks/seed/faq.json`.
  - Chunk theo mục, có metadata nguồn.
  - Embedding theo lô, có nghỉ giữa các lượt gọi để không vượt quota bậc miễn phí.
  - `tsvector`.
  - Kết hợp kết quả bằng RRF.
  - API admin: CRUD `faq_documents` và reindex (role ADMIN).
- **Tiêu chí xong:**
  - hit@k chạy được trên tập câu nháp.
  - Khi Embedder lỗi thì tự quay về chỉ dùng `tsvector`.
- **Mục báo cáo:** 4.4, 5.2.

### AI-06: Chat RAG

- **Mục tiêu:** làm F9 (và F13 nếu kịp).
- **Phụ thuộc:** AI-05.
- **Ước lượng:** 1,25.
- **Phạm vi:**
  - `POST /v1/chat`, khách vãng lai dùng được.
  - Phân loại ý định.
  - Ngưỡng điểm truy xuất; dưới ngưỡng thì từ chối và đưa liên hệ hỗ trợ.
  - Prompt đặt trong file có phiên bản; ngữ cảnh bọc bằng delimiter; không cho LLM dùng tool.
  - Kiểm tra `chunk_id` được trích phải nằm trong tập đã truy xuất.
  - Che PII trước khi gửi.
  - A3: chưa đăng nhập thì yêu cầu đăng nhập.
  - Trả kèm link liên quan.
  - Lưu `chat_messages` (đã che PII, TTL 30 ngày, có job xóa).
  - Trần token theo ngày; khi vượt hoặc LLM lỗi thì chuyển sang chế độ chỉ truy xuất.
- **Tiêu chí xong:** test cho injection, PII, từ chối, trích nguồn sai, vượt ngân sách và LLM lỗi (tiêm lỗi timeout/5xx/429 → chế độ chỉ truy xuất, vì không còn LLM dự phòng sau khi bỏ AI-11).
- **Cần 2 người đọc.**
- **Mục báo cáo:** 4.4, 5.3.

### AI-07: Đánh giá RAG

- **Mục tiêu:** có số liệu thật cho chương đánh giá.
- **Phụ thuộc:** AI-06.
- **Ước lượng:** 0,75.
- **Phạm vi:**
  - Bộ câu: ≥ 50 câu trong phạm vi, khoảng 10 câu ngoài phạm vi, khoảng 5 câu prompt injection.
  - So sánh tsvector, vector và RRF.
  - Chấm tay độ trung thực theo rubric 0/1/2.
  - Đo p50/p95 và số token từ trường usage.
  - Chạy tuần tự có nghỉ để không vượt quota.
- **Tiêu chí xong:** có `docs/test-reports/ai-rag-eval.md` với lệnh chạy, phiên bản prompt và model, và bảng số liệu.
- **Mục báo cáo:** 7.2.

### AI-08: Deploy hoàn chỉnh

- **Mục tiêu:** toàn hệ thống cùng AI chạy trên EC2 trước ngày 22/12.
- **Phụ thuộc:** các task đã xong tới 20/12.
- **Ước lượng:** 0,5.
- **Phạm vi:**
  - Compose prod cho `ai` và `postgres-ai`, có `mem_limit`/`cpus`.
  - Kong prod.
  - Env prod (Tuấn nhập khóa).
  - Nâng instance lên 16 GB nếu `docker stats` cho thấy cần.
  - Kiểm tra nhanh và demo công tắc `AI_ENABLED`.
- **Tiêu chí xong:** có ảnh chụp và số đo `docker stats`.
- **Mục báo cáo:** 6, 8, 9. Sau ngày 17/12 thì chỉ đưa vào slide.

### AI-09: FE cho AI

- **Mục tiêu:** làm F11 (và F13 phía FE).
- **Phụ thuộc:** AI-03, AI-06.
- **Ước lượng:** 1,0.
- **Phạm vi:**
  - Widget tương tự ở trang chi tiết sự kiện (`apps/web/src/pages/event/event-detail-page.tsx`).
  - Widget thịnh hành ở trang chủ (`apps/web/src/pages/home.tsx`).
  - Merch liên quan trong `apps/web/src/pages/booking/merch-picker.tsx`.
  - Lọc thể loại ở trang khám phá.
  - Gửi lượt xem/click về `POST /v1/interactions`.
  - Khung chat: thông báo gửi dữ liệu tới bên thứ ba, FAQ dự phòng (A4), streaming nếu có.
  - Timeout khoảng 1 giây thì ẩn widget.
- **Tiêu chí xong:**
  - Test Vitest đạt.
  - AI tắt thì luồng mua vé không bị ảnh hưởng.
- **Review:** Vũ.
- **Mục báo cáo:** 6.

### AI-10: "Dành cho bạn" và giải thích gợi ý

- **Mục tiêu:** làm F12.
- **Phụ thuộc:** AI-03.
- **Ước lượng:** 0,5.
- **Phạm vi:** `GET /v1/recommendations/me` (bắt buộc JWT), lý do lấy từ các thành phần điểm.
- **Tiêu chí xong:** HR@K theo người dùng được bổ sung vào báo cáo của AI-04.
- **Mục báo cáo:** 5.1.

### AI-11: Dự phòng LLM bằng Bedrock Nova (ĐÃ BỎ)

- Tuấn bỏ ngày 2026-12-09. Không làm adapter Bedrock.
- Khi Gemini lỗi, hết quota hoặc circuit breaker mở, `LlmClient` chuyển sang chế độ "chỉ truy xuất" (phần việc của AI-06). Test tiêm lỗi cho đường này nằm trong AI-06.
- Giữ số AI-11 để không đánh lại số các task sau.

### AI-12: Đánh giá trong CI và dashboard

- **Mục tiêu:** làm F15 và F16.
- **Phụ thuộc:** AI-07.
- **Ước lượng:** 1,0.
- **Phạm vi:**
  - Job CI chạy eval truy xuất với embedding cố định và LLM Mock, có ngưỡng gate.
  - Metric Prometheus và panel Grafana.
  - Feedback 👍/👎.
- **Tiêu chí xong:** CI xanh và có panel.
- **Mục báo cáo:** 7, 8 (hoặc chỉ đưa vào slide).

### AI-13: Tìm kiếm ngôn ngữ tự nhiên

- **Mục tiêu:** làm F17.
- **Phụ thuộc:** AI-01, AI-03.
- **Ước lượng:** 0,75.
- **Phạm vi:**
  - `POST /v1/search/parse`: LLM tách câu thành bộ lọc, kiểm bằng zod, rồi gọi catalog cộng lọc thể loại.
  - Lỗi thì quay về tìm từ khóa.
  - Bộ khoảng 30 câu có đáp án.
- **Tiêu chí xong:** có số đo độ khớp bộ lọc.
- **Mục báo cáo:** 5.1.

### AI-14: Công cụ chỉ đọc cho chatbot

- **Mục tiêu:** làm F18.
- **Phụ thuộc:** AI-06.
- **Ước lượng:** 0,75.
- **Phạm vi:**
  - LLM hoặc bộ phân loại ý định chỉ **chọn công cụ** trong danh sách trắng.
  - Service gọi `GET /tickets` và `GET /orders/:id` **bằng JWT của người dùng**, không bao giờ dùng internal key.
  - Kết quả hiển thị theo mẫu cố định và **không đưa vào LLM**.
  - Có rate limit.
- **Tiêu chí xong:** test IDOR (đơn của người khác), injection đòi gọi công cụ khác, và trường hợp không có JWT.
- **Cần 2 người đọc.**
- **Mục báo cáo:** 5.3, 8.

### AI-15: Nháp mô tả sự kiện (và tóm tắt bán vé)

- **Mục tiêu:** làm F19.
- **Phụ thuộc:** AI-01.
- **Ước lượng:** 0,5–1.
- **Phạm vi:**
  - `POST /v1/organizer/description-draft`, đầu vào là title, venue và thể loại; chỉ trả bản nháp.
  - Tóm tắt bán vé (nếu còn thời gian): số liệu lấy từ `finance` (`services/finance/src/modules/finance.controller.ts:49,58`), LLM chỉ diễn đạt, có bước kiểm khớp số.
- **Tiêu chí xong:** test cho đầu ra và kiểm số.
- **Mục báo cáo:** 5.4 (hoặc chỉ đưa vào slide).

### AI-19: Nâng cấp Chatbot — Hội thoại nhiều lượt, ngữ cảnh sự kiện và phân loại ý định lai

- **Mục tiêu:** giải quyết 3 giới hạn thực tế của UC-16 phát hiện qua kiểm thử 51 câu hỏi (hội thoại nhiều lượt F13 không streaming, ngữ cảnh sự kiện `event_id`, và nhận diện ý định cá nhân tiếng Việt tự nhiên). Xem [ADR-0033](../adr/0033-ai-chat-multiturn-event-context.md).
- **Phụ thuộc:** AI-06, AI-09, AI-13, AI-14.
- **Ước lượng:** 0,75.
- **Phạm vi:**
  - Thêm `loadRecentTurns` trong `PgChatStore` (lọc bỏ `[TOOL_RESULT:%`, kiểm đúng chủ và TTL) + biến `CHAT_HISTORY_TURNS`.
  - Prompt router/rewriter 1 lượt `chat-route.v1.md` (`purpose="intent"`, JSON kiểm bằng `zod.strict()`), có Smart Trigger để giữ 1 call LLM cho FAQ lượt 1.
  - `CONTRACT CHANGE` (additive): thêm `event_id?: uuid` vào `POST /v1/chat` và `"EVENT_INFO"` vào enum `intent` của `ChatResponse`; FE `ChatWidget` tự gửi `event_id` khi ở trang `/events/:id`.
  - Nhánh `EVENT_INFO` gọi REST catalog công khai (`getEvent` có `venue.capacity` + `listProducts`, hoặc `searchEvents` khi không có `event_id`), prompt `chat-event-answer.v1.md` tách `<event_facts>` và `<event_description>` (chống indirect prompt injection) + hậu kiểm số `UNGROUNDED_NUMBER` + hạ cấp `RETRIEVAL_ONLY`.
  - Nhận diện câu hỏi cá nhân 2 tầng (mở rộng regex tiếng Việt tự nhiên trong `chat-policy.ts` + LLM Router), dữ liệu cá nhân vẫn đi qua `PersonalToolRunner` + `TEMPLATE`, không vào LLM.
- **Tiêu chí xong:** unit + integration test xanh, OpenAPI & FE types đồng bộ, có bảng đánh giá so sánh Trước vs. Sau trên Gemini thật (`docs/test-reports/ai-chat-v2-eval.md`) và run report `docs/agent/runs/AI-19.md`.
- **Mục báo cáo:** 5.3, 7.2, 8.

## 5. Lịch

| Ngày           | Việc                                                                                                                |
| -------------- | ------------------------------------------------------------------------------------------------------------------- |
| 09/12 (T4) tối | AI-00                                                                                                               |
| 10/12 (T5)     | AI-01                                                                                                               |
| 11/12 (T6)     | AI-02                                                                                                               |
| 12/12 (T7)     | AI-03, AI-04                                                                                                        |
| 13/12 (CN)     | AI-05, bắt đầu AI-06                                                                                                |
| 14/12 (T2)     | AI-06, AI-07. **Mốc kiểm tra 1:** nếu AI-07 chưa xong thì AI-10 và AI-13 chuyển sang sau ngày 17                    |
| 15/12 (T3)     | AI-09, AI-10                                                                                                        |
| 16/12 (T4)     | AI-13. Viết báo cáo (`ai-report-writer`) bằng số liệu thật. **Mốc kiểm tra 2:** chốt phạm vi được ghi trong báo cáo |
| **17/12 (T5)** | **Hoàn thiện và nộp báo cáo**                                                                                       |
| 18/12 (T6)     | AI-12                                                                                                               |
| 19/12 (T7)     | AI-14, AI-15                                                                                                        |
| **20/12 (CN)** | Sửa lỗi, **dừng code**                                                                                              |
| 21/12 (T2)     | AI-08: deploy hoàn chỉnh, slide, tập trả lời                                                                        |
| **22/12 (T3)** | Bảo vệ                                                                                                              |

**Nguyên tắc trung thực:** báo cáo nộp ngày 17/12 chỉ mô tả những gì đã chạy và đã đo. Tính năng làm từ 18 đến 20/12 chỉ xuất hiện trong demo và slide, ghi là "phát triển sau khi nộp báo cáo".

**Cảnh báo ước lượng:** tổng các task từ 10 đến 16/12 khoảng 8 ngày công thô, lớn hơn 7 ngày lịch. Hai mốc kiểm tra ở trên dùng để kích hoạt thứ tự cắt giảm bên dưới.

## 6. Thứ tự cắt giảm (cắt mục 1 trước tiên)

1. AI-15 (tóm tắt bán vé trước, sau đó tới nháp mô tả).
2. Phần dashboard của AI-12 (giữ eval trong CI).
3. AI-14.
4. AI-13.
5. Streaming (giữ chat thường).
6. AI-10.
7. Khung chat trên FE (giữ widget gợi ý; demo chat qua Swagger).
8. Bước LLM sinh câu trả lời (chỉ còn truy xuất). Đây là lựa chọn cuối cùng.

## 7. Dữ liệu, giấy phép, gắn nhãn

| Nguồn                                                       | Giấy phép                                                               | Dùng cho                                           | Gắn nhãn                                               |
| ----------------------------------------------------------- | ----------------------------------------------------------------------- | -------------------------------------------------- | ------------------------------------------------------ |
| Venue thật (`services/event/src/tools/real-venues.data.ts`) | Wikidata CC0; mô tả vi.wikipedia CC BY-SA 4.0 (`real-venues.data.ts:1`) | Nội dung item                                      | `source=wikipedia`, phải ghi nguồn                     |
| Nghệ sĩ và thể loại từ Wikidata (P136)                      | CC0                                                                     | Catalog, nhãn thể loại thật                        | Sự kiện ghép: `synthetic=true`                         |
| Nemotron-Personas-Vietnam                                   | CC BY 4.0                                                               | Người dùng ảo                                      | `synthetic=true`, ghi seed                             |
| UCI Online Retail II                                        | CC BY 4.0                                                               | Kiểm chứng thuật toán đồng mua trên giao dịch thật | `domain=retail`                                        |
| Chính sách từ ADR, `faq.json`                               | Của nhóm                                                                | Kho tri thức                                       | `source=adr-xxxx` / `faq`                              |
| Văn bản pháp luật (COULD)                                   | Khoản 2 Điều 15 Luật SHTT (cần tra lại bản sửa đổi 2025)                | Kho tri thức mở rộng                               | `source=law`, kèm miễn trừ "không phải tư vấn pháp lý" |

**Không** crawl trang bán vé thương mại. **Không** chép nội dung có bản quyền.

## 8. Đánh giá

| Đối tượng                  | Chỉ số                                                                                 | Dữ liệu                               | Baseline                    |
| -------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------- | --------------------------- |
| Gợi ý                      | HR@5/10, P@K, R@K, MRR, coverage                                                       | Tổng hợp (persona + catalog), UCI     | Random, Popularity, Content |
| Thể loại                   | Accuracy, macro-F1                                                                     | Nhãn Wikidata                         | Luật từ khóa                |
| Truy xuất RAG              | hit@1/3/5, MRR                                                                         | ≥ 50 câu                              | Chỉ tsvector, chỉ vector    |
| Câu trả lời RAG            | Độ trung thực 0/1/2 (chấm tay, một người chấm), trích nguồn hợp lệ, tỷ lệ từ chối đúng | ≥ 50 + 10 ngoài phạm vi + 5 injection | LLM không truy xuất         |
| Tìm kiếm ngôn ngữ tự nhiên | Độ khớp bộ lọc                                                                         | Khoảng 30 câu                         | Tìm từ khóa                 |
| Vận hành                   | p50/p95, token/câu, tỷ lệ lỗi                                                          | Log thật                              | —                           |

Số liệu chỉ lấy từ lần chạy thật và ghi vào `docs/test-reports/`. Không chỉnh số cho đẹp. Không để tập test rò rỉ vào tập dùng để chọn tham số.

## 9. Rủi ro và biện pháp

| Rủi ro                                                 | Biện pháp                                                                                                                                            |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Quota bậc miễn phí của Gemini không đủ (chưa xác minh) | Embedding một lần rồi lưu; chạy eval tuần tự có nghỉ; dùng Mock khi phát triển; phương án nâng cấp là credit của gói AI Pro (cần Tuấn đồng ý nạp $5) |
| Lộ dữ liệu sang bậc miễn phí                           | Che PII; công cụ cá nhân không vào LLM; UI thông báo; KB chỉ chứa nội dung công khai                                                                 |
| Ảo giác                                                | Chỉ trả lời từ ngữ cảnh; kiểm trích nguồn; ngưỡng từ chối                                                                                            |
| Prompt injection                                       | KB nội bộ; delimiter; không cho LLM dùng tool tự do; danh sách trắng công cụ; có ca test                                                             |
| AI làm chậm flash sale                                 | `AI_ENABLED`; FE timeout và ẩn widget; giới hạn tài nguyên container; không dùng Redis chung                                                         |
| Thiên lệch phổ biến, cold start                        | γ nhỏ, đo coverage; dùng thịnh hành và nội dung cho người dùng hoặc item mới                                                                         |
| Thiếu RAM trên VPS                                     | Đo `docker stats`; nâng EC2 tạm khi demo                                                                                                             |
| Không có dữ liệu người dùng thật                       | Ghi rõ trong mục hạn chế; dùng UCI để có kiểm chứng trên giao dịch thật                                                                              |

## 10. Quy ước riêng cho code AI (bổ sung `docs/agent/CONVENTIONS.md`)

- **Test và CI không gọi API thật và không cần khóa.** Mặc định `LLM_PROVIDER=mock`. Embedding trong test dùng vector cố định.
- Prompt đặt trong file có phiên bản, ví dụ `services/ai/src/prompts/*.md`. Mỗi `chat_messages` lưu `model` và `prompt_version`.
- Mọi văn bản người dùng phải qua `Guardrail.maskPii` trước khi tới LLM, embedding, log hoặc DB.
- Dữ liệu tổng hợp luôn có cờ `synthetic` và seed. Báo cáo không trình bày dữ liệu tổng hợp như dữ liệu thật.
- Gọi API bên ngoài luôn có timeout và retry có giới hạn, rồi ghi `llm_usage` (token, độ trễ, model).
- Khóa API chỉ nằm trong `.env` / `.env.prod`. Agent không đọc và không in khóa.

## 11. Việc của Tuấn

- ~~Tạo khóa Gemini API bậc miễn phí~~: đã tạo (2026-12-09). Xem giới hạn tốc độ trong trang rate-limit của AI Studio, rồi tự ghi khóa vào `.env` khi tới AI-01 (agent không đọc khóa).
- ~~Duyệt ADR-0026~~: đã duyệt (2026-12-09). Sơn và Vũ vẫn nên xem vì ADR chạm Kong và `apps/web`.
- Quyết định có nâng EC2 lên 16 GB khi deploy ngày 21/12 hay không.
