# Khảo sát và đề xuất tích hợp AI — VENTIX (09/12/2026, hạn 15/12/2026)

Nguồn: chính repo, nhánh `main` @ `25e77a6`. Nhãn: **[ĐÃ CÓ]** có code chạy · **[CHỈ CÓ THIẾT KẾ]** chỉ có trong tài liệu · **[CHƯA CÓ]** chưa có gì.

## CẬP NHẬT sau phản hồi của Tuấn (09/12)

Tuấn đã chốt:

- **G2 được duyệt.**
- **VNPay sandbox** chạy được cả trên local lẫn bản deploy.
- **Load test T-403 để sau.**
- **Deploy một phiên bản ngay**, hoàn thiện xong thì deploy lại.
- Đặc tả UC-06 và UC-16 nằm trong ảnh và văn bản Tuấn dán vào.

Hệ quả:

- Bỏ điều kiện chặn ở mục 0. Bỏ câu Q1 và Q10.
- AI-08 chỉ cần deploy lại trên bản đã có.

### Đối chiếu UC-06 với repo

| Use case con trong sơ đồ                            | Hiện trạng                                                                                                           | Bằng chứng / cách làm                                                                                             |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Tìm kiếm, lọc giá, lọc thời gian                    | [ĐÃ CÓ]                                                                                                              | `GET /v1/events` hỗ trợ q, start_from/before, min/max_price (`public-catalog.dto.ts:32-99`)                       |
| Lọc theo địa điểm                                   | [ĐÃ CÓ một phần]                                                                                                     | Ánh xạ tỉnh làm ở phía trình duyệt (`apps/web/src/lib/catalog/provinces.ts:7`)                                    |
| **Lọc theo thể loại**                               | **[CHƯA CÓ]**                                                                                                        | Event không có cột category (`services/event/prisma/schema.prisma:24-48`). Xem Q-B                                |
| Ghi nhận hành vi xem/mua (include)                  | MUA: lấy từ `OrderConfirmed` [ĐÃ CÓ]. XEM: [CHƯA CÓ]                                                                 | Thêm `POST /v1/interactions` (VIEW) gọi từ trang chi tiết sự kiện. Chuyển từ COULD lên **MUST**                   |
| Gợi ý phổ biến (A1, A3)                             | [CHƯA CÓ]                                                                                                            | Popularity tính từ PURCHASE và VIEW                                                                               |
| Gợi ý cá nhân hóa (A2: chỉ khi đã đăng nhập)        | [CHƯA CÓ]                                                                                                            | `GET /v1/recommendations/me`, bắt buộc JWT                                                                        |
| Gợi ý merch liên quan, ưu tiên còn hàng             | [CHƯA CÓ]                                                                                                            | Có thể dùng `sku.available` từ API public (`services/merch/src/modules/catalog/public-products.controller.ts:85`) |
| Quy tắc: không gợi ý sự kiện hủy / hết vé / bị khóa | Hủy: `EventCancelled` [ĐÃ CÓ]. CLOSED: `sale_status` (`public-catalog.dto.ts:23`). **Hết vé: không có tín hiệu nào** | Ghi là hạn chế, hoặc kiểm tra lại qua REST ngay lúc trả kết quả                                                   |

### Đối chiếu UC-16 với repo

| Use case con trong sơ đồ                                                        | Cách đáp ứng                                                                                                                                                                           |
| ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phân tích ý định câu hỏi                                                        | Bộ phân loại nhẹ dùng từ khóa và tương đồng: PUBLIC_FAQ / PERSONAL_ORDER / OUT_OF_SCOPE. Không cần LLM, nên đo được trên eval                                                          |
| Hỏi thông tin cá nhân/đơn hàng → yêu cầu đăng nhập (A3)                         | Nhận ra ý định PERSONAL_ORDER: khách chưa đăng nhập thì trả yêu cầu đăng nhập; đã đăng nhập thì trả **liên kết** tới `/tickets`, `/orders/:id`. **Không đưa dữ liệu đơn hàng cho LLM** |
| Tra cứu FAQ/KB → tạo câu trả lời → đánh giá độ tin cậy → chuyển hỗ trợ (A1, A2) | Đúng pipeline đã thiết kế ở mục 4–5                                                                                                                                                    |
| Gợi ý liên kết liên quan (extend)                                               | Trả kèm link nguồn của chunk, và link sự kiện nếu chunk gắn với event_id                                                                                                               |
| Lưu lịch sử hội thoại (include)                                                 | Lưu bản đã che PII, có TTL (mặc định đề xuất 30 ngày)                                                                                                                                  |
| ADMIN quản lý FAQ/KB                                                            | Thêm vào **MUST**: CRUD `faq_documents` (role ADMIN) và reindex. Trang admin trên FE là COULD                                                                                          |
| Module chatbot không phản hồi (A4)                                              | FE hiện FAQ phổ biến (đã có sẵn `faq.json`) và thông báo thử lại sau                                                                                                                   |

**Bổ sung vào MUST:**

- ghi nhận VIEW;
- bộ phân loại ý định;
- nhánh xử lý câu hỏi cá nhân (A3);
- CRUD KB cho admin;
- loại sự kiện CLOSED/hủy và ưu tiên merch còn hàng.

Theo ước lượng thô, phần này thêm khoảng 0,5 ngày, lấy từ ngày 13.

**Q8 coi như đã chốt:** khách vãng lai được dùng chatbot, vì UC-16 có tác nhân "Khách vãng lai".

### Quyết định Tuấn đã chốt qua câu hỏi

| Câu         | Kết quả                                                                                                                                                      |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Q5 Ngôn ngữ | **TypeScript/NestJS**. Viết ADR-0026 ghi lý do lệch khỏi `architecture-v2.md:120`                                                                            |
| Thể loại    | **ai-service tự suy ra thể loại** (luật từ khóa + độ tương đồng), lưu trong ai_db. Bộ lọc "thể loại" trên FE gọi API của ai-service. Không sửa event-service |
| Q7 FE       | **Cho phép agent làm** trong `apps/web`; PR vẫn cần Vũ review. Thứ tự: widget gợi ý và ghi VIEW trước, chat sau                                              |
| Q2 LLM      | Tuấn yêu cầu chọn **phương án rẻ nhất**, chỉ dùng để làm đồ án và demo. Kết quả khảo sát ở bảng dưới                                                         |

### Khảo sát giá LLM (lấy từ trang giá chính thức ngày 09/12/2026)

| Nhà cung cấp / model               | Giá vào / ra mỗi 1M token           | Gói miễn phí                                                                                    | Nguồn                                                 |
| ---------------------------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| **Google `gemini-2.5-flash-lite`** | $0,10 / $0,40 (gói trả phí)         | **Có**. Không thấy yêu cầu thẻ: "Active project or free trial; some projects need verification" | aistudio.google.com/docs/pricing và /docs/rate-limits |
| Google `gemini-embedding-001`      | $0,15 (gói trả phí)                 | **Có**, "Free of charge"                                                                        | như trên                                              |
| Anthropic `claude-haiku-5-5`       | $0,10 / $0,50 (prompt ≤ 100K token) | **Không**. Phải nạp tối thiểu **$5**. Anthropic không có model embedding                        | platform.claude.com/docs/en/about-claude/pricing      |
| OpenAI `gpt-5-nano`                | $0,05 / $0,40                       | Không có cho model text                                                                         | developers.openai.com/api/docs/pricing                |
| OpenAI `text-embedding-3-small`    | $0,02                               | Không                                                                                           | như trên                                              |

**Lưu ý quan trọng:**

- Với gói miễn phí của Gemini, bảng giá ghi nội dung gửi lên **được dùng để cải thiện sản phẩm Google**. Gói trả phí thì không.
- **Giới hạn tần suất của gói miễn phí không xác minh được.** Trang tài liệu chỉ ghi "can be viewed in Google AI Studio".
- Chưa đo chất lượng tiếng Việt của bất kỳ model nào.

**Ước tính chi phí.** Đây là giả định, sẽ đo lại trong AI-07:

- Mỗi lượt khoảng 2.000 token vào và 300 token ra.
- Tổng khoảng 500 lượt, gồm 50 câu eval × vài vòng chạy cộng phần demo.
- Như vậy tổng khoảng 1M token vào và 0,15M token ra.

| Phương án           | Chi phí ước tính                                                                                           |
| ------------------- | ---------------------------------------------------------------------------------------------------------- |
| Gemini gói miễn phí | **$0**                                                                                                     |
| Gemini trả phí      | khoảng $0,16                                                                                               |
| Claude Haiku 5.5    | khoảng $0,18, nhưng phải nạp tối thiểu $5. Tokenizer của Claude 4.7+ sinh nhiều hơn khoảng 30% token       |
| gpt-5-nano          | khoảng $0,11. Không rõ mức nạp tối thiểu, và output có thể tính cả token suy luận: **không xác minh được** |

**Đề xuất:**

- **LLM:** `gemini-2.5-flash-lite` gói miễn phí.
- **Điều kiện bắt buộc:**
  - Chỉ gửi câu hỏi đã che PII và các đoạn FAQ công khai.
  - Ghi rõ trong báo cáo rằng dữ liệu gói miễn phí có thể được Google dùng.
- **Dự phòng:**
  - Adapter `LLM_PROVIDER=gemini|anthropic|mock`.
  - Nếu gói miễn phí bị giới hạn tần suất khi chạy eval thì chạy chậm có nghỉ, hoặc chuyển sang Haiku 5.5 với $5.
- **Embedding:**
  - Dùng `gemini-embedding-001` gói miễn phí. Lý do: không tốn RAM trên VPS, vốn chưa biết còn trống bao nhiêu, và dùng chung khóa API.
  - Đường lùi khi không gọi được API: chỉ tìm bằng tsvector.
  - **Số chiều của vector phải xác minh trong tài liệu embedding của Google ở AI-00, trước khi viết migration.**
  - Nếu Tuấn muốn không phụ thuộc mạng: chạy e5-small cục bộ, 384 chiều.
- **Việc Tuấn cần làm:** tạo khóa API trên Google AI Studio, xem giới hạn tần suất tại trang rate-limit, rồi nhập khóa vào `.env` / `.env.prod`. Agent không chạm vào khóa này.

**Câu còn mở** (đã có mặc định, Tuấn có thể sửa khi duyệt plan):

- **Q6 Lưu chat:** mặc định lưu bản đã che PII, TTL 30 ngày.
- **Q9 Phạm vi:** mặc định MUST + SHOULD, cắt theo các mốc ở mục 10.

---

## 0. Tình trạng dự án

| Hạng mục          | STATUS.md                                                                          | git log (main)                                                                                                                                                                                                                                        | Lệch nhau?                                            |
| ----------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| T-301 Checkout    | Done #55 (`STATUS.md:29`)                                                          | `6d40639 T-301 … (#55)`                                                                                                                                                                                                                               | Khớp                                                  |
| T-302 Payment     | Done #56 (`STATUS.md:30`); ghi chú "E2E VNPay sandbox thật chưa được xác minh lại" | `b2f3e5a feat(payment)… (#56)` (tiêu đề không có tiền tố T-302)                                                                                                                                                                                       | Khớp; còn thiếu E2E VNPay thật                        |
| T-303 IPN/sweeper | Done #57 (`STATUS.md:31`)                                                          | `0dd9cdc T-303 … (#57)`                                                                                                                                                                                                                               | Khớp                                                  |
| **Cổng G2**       | **Không có dòng G2**; chỉ xuất hiện như phụ thuộc (`STATUS.md:36,68,73`)           | Bằng chứng G2 chỉ nằm ở nhánh **local chưa merge** `feat/loadtest-t403-round1` (`66b0ea4`, `1d68691`, ngày 10/11): test `g2-full-flow` **2 pass / 0 fail** theo phương án Mock + finance. Run report trên nhánh đó ghi "phát vé thật chưa kiểm chứng" | **LỆCH**: G2 chưa được nghiệm thu chính thức ở đâu cả |
| S-301 (phát vé)   | `STATUS.md:68` ghi "In review", nhưng `STATUS.md:8` ghi "S-301 đã merge #70"       | —                                                                                                                                                                                                                                                     | Lệch ngay trong cùng file                             |

Tiêu chí G2: `plan-6-weeks.md:274-278` yêu cầu VNPay sandbox. `TUAN_PLAN.md:497` cho phép "VNPay sandbox hoặc Mock".

Các việc **không được cắt** chưa xong (`plan-6-weeks.md:485`): load test T-403 vẫn **Todo** (`STATUS.md:36`), deploy T-501 đang **In review** (#119/#120). Ngoài ra AI được ghi rõ là **ngoài phạm vi 6 tuần** (`plan-6-weeks.md:487`, `architecture-v2.md:1151`).

**Kết luận:** lõi T-301/302/303 đã Done và đã merge, nên về mặt kỹ thuật AI có thể bắt đầu, vì AI chỉ là consumer mới, không sửa lõi. Tuy nhiên AI đang **tranh thời gian** với hai hạng mục bắt buộc là T-403 và T-501. Trước khi viết code AI (từ AI-01) cần:

1. Chốt G2 bằng giấy tờ: merge hoặc ghi nhận bằng chứng G2 trên nhánh T-403, sửa chỗ STATUS ghi lệch về S-301. Việc này mất khoảng nửa giờ, Tuấn tự làm.
2. Quyết định T-403 và T-501 có được ưu tiên hơn AI không (Q10).

AI-00 (chỉ viết tài liệu) có thể làm ngay.

---

## 1. Hiện trạng liên quan AI

| Thành phần                                                                                                            | Nhãn                          | Bằng chứng                                                                                                                                                                                                                         |
| --------------------------------------------------------------------------------------------------------------------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ai-service                                                                                                            | [CHỈ CÓ THIẾT KẾ]             | `architecture-v2.md:120` (FastAPI, "Giai đoạn sau"), `:1196`; không có thư mục `services/ai`                                                                                                                                       |
| ERD ai_db: items, interactions, faq_documents, faq_chunks (embedding + tsv), chat_sessions, chat_messages, eval_cases | [CHỈ CÓ THIẾT KẾ]             | `architecture-v2.md:1015-1071`                                                                                                                                                                                                     |
| Database `ai_db` và user `ai`                                                                                         | [ĐÃ CÓ]                       | `infra/postgres/init/01-create-databases.sh:27`; prod: `docker-compose.prod.yml:35,42`                                                                                                                                             |
| pgvector                                                                                                              | [CHƯA CÓ]                     | image `postgres:${POSTGRES_VERSION:-16}-alpine` (`infra/compose/docker-compose.yml:9`); prod `postgres:16-alpine@sha256…` (`.env.prod.example:3`); không có lệnh `CREATE EXTENSION` nào                                            |
| Hợp đồng `EventApproved` v1/v2                                                                                        | [ĐÃ CÓ]                       | `packages/event-contracts/src/events.ts:12-41,54-58`. Có title, start/end, ticket_classes (giá), sale_phases. **Không có** mô tả, thể loại, địa điểm, tag                                                                          |
| Tín hiệu mua hàng `OrderConfirmed`                                                                                    | [ĐÃ CÓ]                       | `events.ts:113-174`: user_id, event_id, items[item_type, ref_id, quantity]; phát tại `services/booking/src/orders/order-saga.ts:82-99`                                                                                             |
| Sự kiện catalog cho merch                                                                                             | [CHƯA CÓ]                     | `merch.stock` chỉ có Stock* (`events.ts:195-218`)                                                                                                                                                                                  |
| API catalog công khai (có mô tả và venue)                                                                             | [ĐÃ CÓ]                       | `services/event/src/…/public-catalog.controller.ts:34,48`; DTO `public-catalog.dto.ts:130-149`; tìm kiếm bằng ILIKE (`public-catalog.repository.ts:46-51`)                                                                         |
| Model Event                                                                                                           | [ĐÃ CÓ]                       | `services/event/prisma/schema.prisma:24-48`: title, description, venueId; **không có category, tag, artist, city**                                                                                                                 |
| Product merch                                                                                                         | [ĐÃ CÓ]                       | `services/merch/prisma/schema.prisma:15-45` (Category, Product.name, description, eventId); `GET /products?event_id=` bắt buộc truyền event_id                                                                                     |
| Seed                                                                                                                  | [ĐÃ CÓ]                       | 3 sự kiện (`services/event/src/tools/seed-events.ts:10-35`); 62 venue thật kèm 62 sự kiện mẫu có tiêu đề rập khuôn "Đêm nhạc tại {venue}" (`import-venues.ts:16-35`); 3 mẫu merch cho mỗi sự kiện (`import-sample-merch.ts:20-46`) |
| Kho FAQ                                                                                                               | [ĐÃ CÓ] (dữ liệu mock của FE) | `apps/web/src/mocks/seed/faq.json`, 12 cặp hỏi–đáp tiếng Việt, ví dụ thời gian giữ ghế                                                                                                                                             |
| Xác thực JWT                                                                                                          | [ĐÃ CÓ]                       | RS256 + JWKS, `packages/auth-guard/src/jwt-verifier.ts:12,20-25,36-42`                                                                                                                                                             |
| Inbox/Outbox (TypeScript)                                                                                             | [ĐÃ CÓ]                       | `packages/outbox-inbox/src/index.ts`                                                                                                                                                                                               |
| Route Kong `/ai`                                                                                                      | [CHƯA CÓ]                     | `infra/kong/kong.yml:56-142` chỉ có 9 service                                                                                                                                                                                      |
| Biến môi trường LLM/embedding                                                                                         | [CHƯA CÓ]                     | `.env.example` chỉ có `DB_PASSWORD_AI` (`:28`)                                                                                                                                                                                     |
| FE: widget gợi ý, khung chat                                                                                          | [CHƯA CÓ]                     | `apps/web/src/pages/home.tsx:52-65` (Hero, Provinces, Upcoming, Merch); `lib/catalog/suggestions.ts` chỉ là autocomplete từ khóa, không phải AI                                                                                    |
| Code AI dưới bất kỳ dạng nào                                                                                          | [CHƯA CÓ]                     | grep openai/anthropic/gemini/llm/embedding trong code: 0 kết quả liên quan                                                                                                                                                         |
| AI_PLAN.md, ADR AI, docs/report/ai                                                                                    | [CHƯA CÓ]                     | Có subagent `.claude/agents/ai-reviewer.md` và `ai-report-writer.md` (commit #213)                                                                                                                                                 |

---

## 2. Yêu cầu

- **UC-06 Gợi ý** (`architecture-v2.md:1155-1158`):
  - Baseline: TF-IDF + cosine trên nội dung sự kiện/merch.
  - Hybrid: `α·content + β·cooccurrence + γ·popularity`.
  - Cold start: dùng content-based.
  - Đánh giá: P@K, R@K, Hit-rate trên dữ liệu giả lập (ghi rõ cách sinh), so sánh baseline với hybrid.
- **UC-16 Chatbot RAG** (`:1160-1165`):
  - Pipeline: chunk → embedding đa ngôn ngữ → hybrid search (vector + tsvector) → LLM chỉ trả lời từ ngữ cảnh, có trích nguồn.
  - Khi confidence thấp: trả "không chắc" và chuyển sang kênh hỗ trợ.
  - Chống prompt injection, giới hạn tốc độ, ghi log `chat_messages`.
  - Đánh giá trên ≥ 50 `eval_cases`: hit-rate, độ đúng, p95.
  - Tắt AI khi có flash sale (`:309`).
- **Tích hợp** (§11.5, `:1250-1258`): AI là consumer mới của `event.lifecycle` và `booking.orders`; Kong thêm `/ai/*`; FE thêm widget và chat; làm recommender trước; ước lượng thô 1–1,5 tuần-người.
- **Tiêu chí đồ án** (theo lời bạn và `architecture-v2.md:1153`):
  - khảo sát nhiều hướng rồi chọn một hướng làm sâu, không fine-tune;
  - có tính ứng dụng thực tế;
  - deploy ở mức sản phẩm.

---

## 3. Khảo sát các hướng AI

|                                | (A) Gợi ý TF-IDF/cosine/đồng mua                             | (B) Chatbot RAG                                                   | (C) Fine-tune                        | (D) Tự thu thập dữ liệu + huấn luyện          | (E) LLM thuần, không truy xuất        |
| ------------------------------ | ------------------------------------------------------------ | ----------------------------------------------------------------- | ------------------------------------ | --------------------------------------------- | ------------------------------------- |
| Giá trị cho người dùng         | Khám phá sự kiện, upsell merch                               | Trả lời chính sách (giữ ghế, hoàn tiền, resale) 24/7              | Thấp so với chi phí bỏ ra            | Thấp                                          | Trung bình, dễ trả lời sai chính sách |
| Khả thi trong 1 tuần với agent | **Cao** (thuật toán thuần, không phụ thuộc bên ngoài)        | **Trung bình** (thêm embedding, LLM, guardrail, eval)             | Thấp                                 | Rất thấp                                      | Cao                                   |
| Dữ liệu cần                    | Nội dung item (đã có qua REST) + lịch sử mua (phải tổng hợp) | Kho FAQ/chính sách (đang có 12 FAQ, cần viết thêm)                | Hàng nghìn cặp đã gán nhãn (chưa có) | Crawl + gán nhãn (chưa có, có vấn đề pháp lý) | Không cần                             |
| Chi phí                        | 0 (chạy cục bộ)                                              | Phí API LLM theo token (**giá không xác minh được**)              | GPU / phí fine-tune                  | GPU + công gán nhãn                           | Phí API LLM                           |
| Tài nguyên VPS                 | Thấp (ma trận nhỏ)                                           | Embedding cục bộ tốn RAM/CPU (**chưa đo**); LLM gọi API bên ngoài | Không chạy được trên 2 vCPU          | Không                                         | Thấp                                  |
| Rủi ro                         | Dữ liệu tổng hợp làm số liệu kém thuyết phục                 | Ảo giác, prompt injection, phụ thuộc khóa API                     | Không kịp, không có dữ liệu          | Không kịp                                     | Ảo giác cao, khó bảo vệ               |
| Dễ đo lường                    | Cao (offline P@K, HR, MRR)                                   | Trung bình (hit@k tự động; độ trung thực chấm tay)                | Khó                                  | Khó                                           | Khó                                   |
| Dễ bảo vệ                      | Cao (công thức minh bạch)                                    | Cao nếu có bảng đánh giá                                          | Thấp                                 | Thấp                                          | Thấp                                  |

---

## 4. Đề xuất

**Phương án chính: (A) + (B) đúng như `architecture-v2.md:1153`**, trong đó phần làm sâu là **RAG** (thuật toán truy xuất lai và đánh giá), còn recommender là phần chắc chắn có số liệu.

**Phương án dự phòng:** chỉ làm sâu (A) với đánh giá offline đầy đủ. Khi đó RAG chỉ làm bản rút gọn: truy xuất bằng `tsvector` và trả về đoạn FAQ khớp nhất, không gọi LLM. Bản này vẫn có hit@k và MRR để báo cáo, và không phụ thuộc khóa API.

| Bậc        | Phạm vi                                                                                                                                                                                                                                                                                                                                                              |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **MUST**   | `services/ai` chạy được và có route Kong. Ingest sự kiện/merch và `OrderConfirmed` qua Inbox. Recommender content + co-purchase + popularity, có API. Bộ sinh dữ liệu tổng hợp và báo cáo đánh giá offline (baseline với hybrid). RAG: chunk FAQ/chính sách, tìm kiếm lai, có ngưỡng từ chối. Có ≥ 50 eval_cases và đo hit@k/MRR. Có công tắc tắt AI. Deploy lên VPS |
| **SHOULD** | Bước LLM sinh câu trả lời có trích nguồn (adapter nhà cung cấp + mock), giới hạn ngân sách token, chấm tay độ trung thực trên eval, đo p95. FE có widget "Có thể bạn thích" ở trang chi tiết sự kiện                                                                                                                                                                 |
| **COULD**  | Khung chat trên FE; ghi interaction VIEW/CLICK từ FE; feedback 👍/👎; dashboard Grafana cho AI                                                                                                                                                                                                                                                                       |

**Đường cắt giảm** (theo thứ tự):

1. Bỏ FE chat, demo bằng Swagger/curl.
2. Bỏ vector, chỉ dùng `tsvector`.
3. Bỏ bước LLM, chuyển sang phương án dự phòng.
4. Recommender chỉ dùng content + popularity.

**Vì sao không fine-tune hay tự huấn luyện:**

- Không có dữ liệu đã gán nhãn. Seed chỉ có 3 + 62 sự kiện mẫu.
- VPS chỉ có 2 vCPU / 8 GiB, không có GPU (`docs/ops/vps-setup.md:5`).
- Còn 6 ngày, không đủ thời gian cho vòng huấn luyện–đánh giá.
- Kiến thức cần cho chatbot là chính sách hay thay đổi, nên RAG cập nhật được mà không phải huấn luyện lại.
- Kiến trúc đã chốt "không fine-tune" (`architecture-v2.md:1153`).

---

## 5. Kiến trúc tích hợp

**Ngôn ngữ: đề xuất TypeScript/NestJS** (`services/ai` sinh từ `scripts/new-service.sh` / `_template`). Đây là một **lệch khỏi** `architecture-v2.md:120` (FastAPI), nên phải ghi ADR.

| Tiêu chí         | TS/NestJS                                                                                                    | Python/FastAPI                                                                   |
| ---------------- | ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| Hợp đồng sự kiện | Dùng thẳng zod `@ticketing/event-contracts`                                                                  | Phải viết lại bằng tay, dễ lệch (không có codegen hay JSON Schema export)        |
| Inbox/auth/log   | Dùng lại `outbox-inbox`, `auth-guard`, `common`                                                              | Phải viết lại cả ba                                                              |
| CI / CONVENTIONS | Áp dụng nguyên trạng (`.github/workflows/ci.yml:13-27`)                                                      | CI không có job Python; CONVENTIONS chỉ cho TS (`CONVENTIONS.md:12-28,34,69-74`) |
| Hệ sinh thái ML  | TF-IDF/cosine tự viết được; embedding cục bộ qua `@huggingface/transformers` (ONNX). **RAM thực tế chưa đo** | Mạnh hơn (sentence-transformers, sklearn)                                        |
| Tài nguyên       | Một tiến trình Node                                                                                          | Thêm image Python và torch, **dung lượng chưa xác minh**, có thể nặng            |

```mermaid
flowchart LR
  subgraph FE[apps/web]
    W[Widget gợi ý] --- C[Khung chat]
  end
  FE -->|/api/ai/*| K[Kong :8000<br/>rate-limit riêng cho chat]
  K --> AI[ai-service NestJS :3010]
  AI -->|verify JWT JWKS| ID[identity]
  KF[(Kafka)] -->|event.lifecycle: EventApproved/Cancelled| AI
  KF -->|booking.orders: OrderConfirmed| AI
  AI -->|REST GET /v1/events/:id, /v1/products?event_id| EV[event / merch public API]
  AI --> DB[(ai_db trên postgres-ai<br/>pgvector/pgvector:pg16)]
  AI -->|HTTPS, chỉ gửi câu hỏi + đoạn FAQ| LLM[LLM API]
  AI -.embedding cục bộ e5-small hoặc API.-> EMB[Embedding]
```

**Luồng vào**

- Nhận `EventApproved` (chỉ có event_id), sau đó gọi REST công khai để lấy mô tả và venue, rồi upsert `items`. Cách này **không cần đổi hợp đồng**.
- `EventCancelled`: ẩn item.
- `OrderConfirmed`: ghi `interactions(PURCHASE)`.
- Mọi consumer đều đi qua `InboxConsumer`.

**API ra**

- `GET /v1/recommendations?event_id=&k=` (public).
- `GET /v1/recommendations/me` (cần JWT).
- `POST /v1/chat` (bạn chọn khách được dùng hay phải đăng nhập, Q8).
- `POST /v1/admin/reindex` (role ADMIN).

**Cơ sở dữ liệu:** dùng container `postgres-ai` riêng với image pgvector. Như vậy không phải đổi image của cluster dùng chung prod, và vẫn đúng ADR-0001. Image này phải `docker pull` thành công trước khi commit (AGENTS §1).

**Cache:** **không dùng Redis chung**, vì Redis đang `noeviction` với 512 MB và key giữ ghế là dữ liệu (`docker-compose.yml:36-48`). Kết quả gợi ý được tính sẵn vào bảng `item_neighbors` trong ai_db, cộng thêm LRU trong tiến trình.

**Chế độ suy giảm khi flash sale**

- Biến `AI_ENABLED` hoặc công tắc admin: khi tắt, API trả 503 kèm `Retry-After`.
- FE đặt timeout khoảng 1 giây; nếu lỗi hay hết giờ thì ẩn widget, không chặn luồng mua vé.
- Kong rate-limit chat chặt hơn hẳn các route khác.
- Đặt `mem_limit`/`cpus` cho container AI.

---

## 6. Khoảng trống phải xử lý

| #   | Khoảng trống                                                                                  | Bằng chứng                                                                                                                 | Hướng xử lý                                                                                                    |
| --- | --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| 1   | Image Postgres không có pgvector                                                              | `docker-compose.yml:9`, `.env.prod.example:3`                                                                              | Tách container `postgres-ai` dùng `pgvector/pgvector:pg16`, ghim digest; init chạy `CREATE EXTENSION vector`   |
| 2   | `EventApproved` thiếu mô tả, thể loại, địa điểm                                               | `events.ts:12-41`                                                                                                          | Gọi REST catalog công khai; không đổi hợp đồng                                                                 |
| 3   | Event không có category/tag                                                                   | `event/prisma/schema.prisma:24-48`                                                                                         | TF-IDF trên title + description + venue name/address; nói rõ hạn chế                                           |
| 4   | Seed rập khuôn, TF-IDF sẽ gần như chỉ phân cụm theo venue                                     | `import-venues.ts:16-35`                                                                                                   | Bộ dữ liệu tổng hợp đa dạng hơn, **gắn nhãn tổng hợp**                                                         |
| 5   | CONVENTIONS và CI chỉ cho TS                                                                  | `CONVENTIONS.md:12-28`, `ci.yml`                                                                                           | Chọn TS thì khoảng trống này biến mất                                                                          |
| 6   | Hợp đồng zod có thể lệch với Python                                                           | Không có codegen                                                                                                           | Chọn TS thì khoảng trống này biến mất                                                                          |
| 7   | Redis dùng chung đang `noeviction`                                                            | `docker-compose.yml:36-48`, ADR-0002                                                                                       | AI không dùng Redis                                                                                            |
| 8   | Kế hoạch chưa có task FE cho AI; `apps/web` thuộc vùng của Vũ                                 | `plan-6-weeks.md:487`, CODEOWNERS, AGENTS luật 3                                                                           | Cần Vũ làm, hoặc Tuấn cho phép rõ ràng (Q7)                                                                    |
| 9   | VPS 2 vCPU / 8 GiB; observability đã giới hạn ở 2,59 GiB; container app không có giới hạn RAM | `vps-setup.md:5`, `observability.md:27`                                                                                    | **RAM còn trống: không xác minh được** từ repo. Phải đo `docker stats` trên VPS trước AI-08                    |
| 10  | Dữ liệu đánh giá: không có người dùng thật, FAQ chỉ có 12 mục                                 | `faq.json`                                                                                                                 | Sinh tương tác tổng hợp; viết thêm tài liệu chính sách lấy từ ADR (giữ ghế, hoàn tiền, resale) và ≥ 50 câu hỏi |
| 11  | Số ADR 0011 đã bị dùng, trong khi CLAUDE.md và ai-reviewer trỏ tới `0011-ai-approach.md`      | `docs/adr/0011-versioned-event-lifecycle.md`, `CLAUDE.md:7`, `.claude/agents/ai-reviewer.md:9`; số 0022 cũng đang bị trùng | Dùng **ADR-0026**, sửa các tham chiếu trong AI-00                                                              |
| 12  | Không có API "danh sách đơn của tôi"                                                          | `booking/src/orders/order-read.ts:66-69`                                                                                   | Không cần: lịch sử mua lấy từ `OrderConfirmed`                                                                 |
| 13  | `GET /products` bắt buộc có event_id                                                          | `public-products.controller.ts:46-89`                                                                                      | Gọi theo từng sự kiện khi nhận `EventApproved`                                                                 |

---

## 7. Dữ liệu và đánh giá

**Dữ liệu**

- Nội dung item là dữ liệu thật trong hệ thống (các sự kiện đã seed và sự kiện ban tổ chức tạo).
- Tương tác là **tổng hợp**. Bộ sinh gán cho mỗi người dùng ảo một sở thích ẩn (thể loại/khu vực), rồi sinh chuỗi mua có nhiễu.
- **Giới hạn phải nói thẳng:** số liệu đo trên dữ liệu tổng hợp chỉ cho thấy thuật toán khôi phục được đúng quy luật mà bộ sinh cài vào. Số đó không chứng minh hiệu quả với người dùng thật. Seed ghi được (seed cố định) và công bố mã bộ sinh.

**Recommender (offline, leave-last-out)**

- Chỉ số: HitRate@K, Precision@K, Recall@K, MRR, với K = 5 và 10; catalog coverage.
- So sánh: Random, Popularity, TF-IDF, Hybrid.
- Quy mô đề xuất: khoảng 200 item, khoảng 500 người dùng ảo, khoảng 3–8 lần mua mỗi người. Đây là đề xuất, chưa có số liệu.
- Grid nhỏ cho α, β, γ trên tập validation tách riêng.

**RAG**

- Bộ đánh giá: ≥ 50 eval_cases, trong đó khoảng 10 câu ngoài phạm vi để đo tỷ lệ từ chối đúng, và khoảng 5 câu có cài prompt injection.
- Chỉ số truy xuất:
  - hit@1/3/5 và MRR theo `expected_chunk_id`;
  - so sánh tsvector, vector và lai (RRF).
- Chỉ số câu trả lời:
  - độ trung thực và độ đúng chấm tay theo rubric 0/1/2 (một người chấm, đây là hạn chế);
  - trích nguồn hợp lệ (tự động);
  - tỷ lệ từ chối đúng.
- Vận hành: p50/p95 độ trễ, và token cùng chi phí mỗi câu lấy từ trường usage của API.
- Baseline: chỉ dùng tsvector, và LLM không truy xuất (E).

---

## 8. Rủi ro AI

| Rủi ro                      | Biện pháp                                                                                                                                                                                                                   |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ảo giác                     | Chỉ trả lời từ ngữ cảnh; bắt buộc trích `[chunk_id]`; kiểm tra id trích dẫn nằm trong tập đã truy xuất; điểm truy xuất dưới ngưỡng thì từ chối và chuyển hỗ trợ                                                             |
| Prompt injection            | Mô tả sự kiện do ban tổ chức viết là nội dung **không tin cậy**, nên MUST chỉ index FAQ/chính sách nội bộ. Bọc ngữ cảnh bằng delimiter; không cho LLM dùng tool; giới hạn độ dài input; có ca kiểm thử injection trong eval |
| Lộ PII                      | Không gửi user_id, email, sđt cho LLM; regex che email/sđt trước khi gửi và trước khi ghi log; chính sách lưu chat (Q6)                                                                                                     |
| Chi phí                     | Đặt `max_tokens`, top-k nhỏ, rate-limit theo IP/người dùng, trần ngân sách token mỗi ngày trong ai_db; vượt trần thì chuyển sang chế độ chỉ truy xuất                                                                       |
| Độ trễ khi flash sale       | Có công tắc `AI_ENABLED`; FE timeout và ẩn widget; container có giới hạn CPU/RAM; gợi ý được tính sẵn                                                                                                                       |
| Thiên lệch phổ biến         | γ nhỏ, đo coverage, báo cáo cả popularity baseline                                                                                                                                                                          |
| Cold start                  | Người dùng mới: popularity + content theo sự kiện đang xem. Item mới: content-based ngay khi có `EventApproved`                                                                                                             |
| Khóa API / nhà cung cấp lỗi | Adapter có Mock cho test và CI; khi lỗi thì trả "chỉ truy xuất" kèm link FAQ                                                                                                                                                |

---

## 9. Chi phí và tài nguyên

- **Cách ước tính:** chi phí = số câu × (token vào + token ra) × đơn giá. Token đo thật từ trường `usage` trong AI-07; đơn giá lấy từ **trang giá chính thức của nhà cung cấp tại thời điểm dùng**. **Hiện chưa xác minh được giá**, nên tôi không đưa con số nào.
- **Embedding cục bộ (multilingual-e5-small):**
  - Theo model card, vector có 384 chiều và cần tiền tố `query:`/`passage:`. Cần kiểm tra lại model card khi cài.
  - RAM/CPU khi chạy trên Node ONNX: **không xác minh được**, phải đo trong AI-05.
  - Kho khoảng 100–300 chunk, nên chi phí index nhỏ. Mỗi câu hỏi tốn một lần embed.
- **Embedding qua API:** không tốn RAM nhưng thêm độ trễ mạng và phụ thuộc khóa API; giá không xác minh được.
- **VPS:** 2 vCPU / 8 GiB (`vps-setup.md:5`). Observability chiếm tới 2,59 GiB (`observability.md:27`); Kafka heap 512m (`docker-compose.prod.yml:117`); có 4 container Postgres (`prod.yml:31-75`); Redis 512 MB. **Phần còn trống không xác minh được.** Đề xuất đặt `mem_limit` cho ai-service và postgres-ai, con số cụ thể chốt sau khi đo.

---

## 10. Kế hoạch (09/12 → 15/12)

Ngày 09/12 là thứ Tư; buổi bảo vệ là 15/12 (thứ Ba). Còn **6 ngày làm việc** (09–14), trong đó 09 chỉ còn nửa ngày. Đề xuất **dừng code tối 13/12**, ngày 14/12 chỉ dành cho báo cáo và tập bảo vệ.

| Ngày               | Task                                                                                                                                         | Phụ thuộc           | Tiêu chí xong                                               | Review                       | Mục báo cáo viết sau task |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- | ----------------------------------------------------------- | ---------------------------- | ------------------------- |
| 09 tối             | **AI-00** AI_PLAN.md, ADR-0026 (lệch FastAPI sang TS, pgvector container riêng, chọn LLM/embedding), đặc tả UC-06/UC-16, sửa tham chiếu 0011 | Q1–Q10 đã chốt      | Tài liệu đã merge                                           | Tuấn                         | 1–3                       |
| 10 sáng            | **AI-01** scaffold `services/ai`, schema ai_db + migration, postgres-ai pgvector, compose, Kong `/api/ai`, env + `.env.example`              | AI-00               | `make verify` xanh, `/health/ready` OK qua Kong             | ai-reviewer                  | 4                         |
| 10 chiều           | **AI-02** consumer `event.lifecycle` (gọi REST) và `booking.orders` qua Inbox                                                                | AI-01               | Test int: chạy trùng message 2 lần vẫn idempotent           | ai-reviewer                  | 4                         |
| 11 sáng            | **AI-03** recommender TF-IDF + co-purchase + popularity, `item_neighbors`, API                                                               | AI-02               | Unit test công thức, cold-start, item bị hủy                | ai-reviewer                  | 5.1, 7.1                  |
| 11 chiều           | **AI-04** bộ sinh dữ liệu tổng hợp + eval offline → `docs/test-reports/ai-recommender-eval.md`                                               | AI-03               | Bảng 4 phương pháp × chỉ số, ghi rõ seed                    | ai-reviewer                  | 5.1, 7.1                  |
| 12 sáng            | **AI-05** kho FAQ/chính sách, chunking, embedding, hybrid search (RRF)                                                                       | AI-01               | hit@k chạy được trên eval                                   | ai-reviewer                  | 4.4, 5.2                  |
| 12 chiều – 13 sáng | **AI-06** `POST /chat`: adapter LLM + Mock, guardrail, ngưỡng từ chối, trích nguồn, log, trần ngân sách                                      | AI-05, Q2           | Test injection, từ chối, PII bị che                         | ai-reviewer, **2 người đọc** | 4.4, 5.3                  |
| 13 trưa            | **AI-07** ≥ 50 eval_cases, đo hit@k/MRR/từ chối/p95/token → `ai-rag-eval.md`                                                                 | AI-06               | Bảng số liệu đo thật                                        | ai-reviewer                  | 7.2                       |
| 13 chiều – tối     | **AI-08** FE widget/chat (nếu được phép), deploy VPS, demo công tắc tắt AI, đo `docker stats`                                                | AI-03, AI-06, T-501 | Chạy trên VPS, có ảnh chụp và số đo                         | ai-reviewer + Tuấn           | 6, 8, 9                   |
| 14                 | Hoàn thiện báo cáo (ai-report-writer), slide, tập trả lời hội đồng                                                                           | tất cả              | Báo cáo đủ UC tổng quan, 2 UC chi tiết, 1–2 biểu đồ hành vi | Tuấn                         | —                         |

**Có kịp không:**

- Kịp phần **MUST** nếu không phải làm T-403 song song.
- **SHOULD** chỉ kịp khi không có trục trặc nào lớn.
- Nếu cuối 11/12 AI-03 chưa xong: chuyển sang phương án dự phòng (RAG không LLM).
- Nếu cuối 12/12 AI-05 chưa xong: chỉ dùng tsvector.
- Nếu FE không được phép: demo bằng Swagger/curl.

Mỗi task vẫn là 1 nhánh, 1 PR, 1 run report (AGENTS §2).

---

## 11. Quyết định bạn cần chốt

1. **Đặc tả UC-06/UC-16:** gửi lại file đính kèm, hoặc cho phép tôi viết đặc tả trong AI-00 dựa trên §9. _Đề xuất:_ gửi file nếu có. _Nếu chọn sai:_ UC trong báo cáo lệch với tài liệu đặc tả chung.
2. **Nhà cung cấp LLM:** Anthropic (Claude Haiku 5.5), Google Gemini, hay OpenAI.
   - Gói chat hoặc IDE (kể cả gói Claude Code) **thường không bao gồm quyền gọi API**. Phải tạo khóa trên console API của nhà cung cấp và kiểm tra hạn mức hay billing.
   - _Đề xuất:_ chọn nhà cung cấp mà bạn **lấy được khóa API ngay hôm nay**; code qua adapter có Mock.
   - _Nếu chọn sai:_ bị chặn ở AI-06.
3. **Embedding:** chạy cục bộ multilingual-e5-small (384 chiều), qua API, hay không dùng embedding (chỉ tsvector).
   - _Đề xuất:_ chạy cục bộ, có đường lùi tsvector.
   - _Nếu chọn sai:_ hết RAM trên VPS, hoặc phụ thuộc thêm một khóa API.
   - Số chiều phải chốt trước khi viết migration, vì cột `vector(n)` cố định.
4. **Lấy nội dung sự kiện:** gọi REST công khai, hay đổi hợp đồng `EventApproved` (CONTRACT CHANGE).
   - _Đề xuất:_ REST.
   - _Nếu chọn sai:_ đổi hợp đồng kéo theo 5 consumer cùng review.
5. **Ngôn ngữ ai-service:** TS/NestJS hay Python/FastAPI.
   - _Đề xuất:_ TS, kèm ADR ghi lệch khỏi `architecture-v2:120`.
   - _Nếu chọn Python:_ phải tự làm thêm CI, viết lại hợp đồng và inbox, mất khoảng 1 ngày (ước lượng).
6. **Lưu lịch sử chat:**
   - Lựa chọn: không lưu; lưu đã che PII kèm TTL (ví dụ 30 ngày); hoặc lưu đầy đủ.
   - _Đề xuất:_ lưu đã che PII, có TTL, không gắn user_id với khách.
   - _Nếu chọn sai:_ rủi ro PII, hoặc không có dữ liệu để đánh giá.
7. **FE trong `apps/web`** (vùng của Vũ): Vũ làm, Tuấn cho phép agent làm, hay bỏ FE.
   - _Đề xuất:_ cho phép agent làm widget gợi ý (SHOULD); chat là COULD.
8. **Ai được dùng chat:** khách hay chỉ người đã đăng nhập. _Đề xuất:_ khách được dùng, rate-limit theo IP.
9. **Phạm vi:** MUST + SHOULD như mục 4, hay chỉ MUST. _Đề xuất:_ nhắm MUST + SHOULD, cắt theo mốc.
10. **Ưu tiên so với T-403 (load test) và T-501 (deploy)**, cả hai đều thuộc danh sách "không được cắt".
    - _Đề xuất:_ chốt G2 và T-501 trước vì AI-08 cần deploy; T-403 làm tối thiểu song song nếu được.
    - _Nếu chọn sai:_ mất hạng mục bắt buộc của đồ án.

---

## 12. Mười câu hội đồng có thể hỏi

1. _Vì sao không fine-tune?_ Không có dữ liệu gán nhãn, không có GPU, kiến thức là chính sách hay đổi nên RAG cập nhật được ngay. Đây là quyết định có chủ đích (`architecture-v2:1153`).
2. _Số liệu gợi ý có thật không?_ Đo trên tương tác **tổng hợp**. Số liệu chỉ chứng minh thuật toán đúng với quy luật đã giả định, chưa chứng minh hiệu quả trên người dùng thật. Hướng tiếp theo là A/B test.
3. _Chatbot bịa thì sao?_ Chỉ trả lời từ ngữ cảnh, kiểm tra trích nguồn, có ngưỡng từ chối. Báo cáo tỷ lệ từ chối đúng và các ca thất bại.
4. _Chống prompt injection thế nào?_ Chỉ index nguồn nội bộ, có delimiter, không có tool, có ca kiểm thử. Hạn chế: không chặn được tuyệt đối.
5. _AI có làm sập flash sale không?_ Có công tắc tắt, FE timeout và ẩn widget, container bị giới hạn tài nguyên, AI không dùng Redis chung.
6. _Vì sao TS mà không Python?_ Dùng lại hợp đồng zod, inbox, auth, CI. Đánh đổi là hệ sinh thái ML yếu hơn; chấp nhận được vì thuật toán đơn giản.
7. _Vì sao lại dùng TF-IDF?_ Minh bạch, làm được cold-start, có baseline để so sánh. Hạn chế: không hiểu ngữ nghĩa, không có thể loại.
8. _Chi phí vận hành?_ Trình bày số token mỗi câu đã đo, nhân với giá chính thức tại ngày đo, cộng với trần ngân sách.
9. _Dữ liệu cá nhân?_ Không gửi định danh cho LLM, che PII, lưu chat có TTL.
10. _Đánh giá RAG có khách quan không?_ 50 câu do nhóm tự viết, một người chấm. Cách khắc phục là thêm người chấm hoặc dùng LLM-judge trên tập lớn hơn.

---

CHƯA VIẾT CODE.

---

## BỔ SUNG LẦN 2 (09/12): ngân sách, dữ liệu, phạm vi tối đa

### LLM: dùng credit của gói Google AI Pro (đã xác minh trên trang chính thức)

- Gói AI Pro có **$10/tháng credit Google Cloud** dùng được cho **khóa Gemini API trả phí**. Mỗi đợt credit có hạn 12 tháng. Nhận trong AI Studio qua mục "Claim monthly credits" (aistudio.google.com/docs/google-ai-plans).
- Điều kiện:
  - tài khoản billing Prepay phải nạp tối thiểu **$5**;
  - số dư phải lớn hơn $0;
  - chỉ áp dụng cho chủ gói chính.
- **Quota hằng ngày của gói AI Pro chỉ áp dụng trên giao diện web AI Studio**, không dùng được cho khóa API.
- Ở gói trả phí, nội dung gửi lên **không được dùng để cải thiện sản phẩm** (ghi trên trang giá). Như vậy hết vấn đề quyền riêng tư của gói miễn phí.
- Kết luận: anh nạp $5, nhận $10 credit/tháng, dùng khóa trả phí cho `gemini-2.5-flash-lite` (chat) và `gemini-embedding-001`. Một model mạnh hơn có thể dùng làm LLM-judge khi chấm eval. Phương án này nằm trong ngân sách $5–10.

### AWS (anh còn khoảng $100 credit, máy chỉ bật khi test/demo)

- Mặc định giữ 8 GiB, đo `docker stats` trước khi quyết định.
- Nếu thiếu RAM: nâng instance trong lúc demo, hoặc chạy reranker/embedding cục bộ. **Giá EC2 chưa xác minh**, cần xem trên trang AWS.

### Nguồn dữ liệu bổ sung (giấy phép đã xác minh)

| Dữ liệu                                                                                                                      | Giấy phép                                                      | Dùng để làm gì                                                                                                                        |
| ---------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Wikidata: nghệ sĩ/ban nhạc Việt Nam kèm thể loại (P136)                                                                      | **CC0**                                                        | Dựng catalog sự kiện thực tế hơn (nghệ sĩ × 62 venue thật), có **nhãn thể loại thật** để đánh giá bộ suy luận thể loại                |
| nvidia/Nemotron-Personas-Vietnam (khoảng 1M persona: tuổi, vùng, nghề, sở thích, arts_persona)                               | **CC BY 4.0**                                                  | Người dùng ảo có sở thích sát thực tế, dùng để sinh tương tác. Vẫn là dữ liệu tổng hợp nhưng có cơ sở                                 |
| UCI Online Retail II (1.067.371 giao dịch thật, 2009–2011)                                                                   | **CC BY 4.0**                                                  | Đánh giá thuật toán đồng mua và hybrid trên **giao dịch thật**. Kết quả chỉ dùng để kiểm chứng thuật toán, không phải miền vé sự kiện |
| nhatnguyet/le-hoi-viet-nam (dưới 1K lễ hội)                                                                                  | **CC BY 4.0**                                                  | Thêm item và nội dung văn hóa (COULD)                                                                                                 |
| KB chatbot: chính sách của chính hệ thống (lấy từ các ADR về giữ ghế, thanh toán, hoàn tiền, resale, check-in) và 12 câu FAQ | Của nhóm                                                       | RAG                                                                                                                                   |
| Văn bản luật về bảo vệ người tiêu dùng / thương mại điện tử                                                                  | Văn bản QPPL; **cần kiểm tra lại cơ sở pháp lý** về bản quyền  | KB mở rộng (COULD)                                                                                                                    |
| MovieLens                                                                                                                    | **Chưa xác minh được giấy phép** (lỗi chứng chỉ khi tải trang) | Không dùng                                                                                                                            |

### Phạm vi tối đa: toàn bộ MUST + SHOULD + COULD, chia thành các đợt

- **Đợt 1 (lõi):** ai-service, ingest dữ liệu, recommender hybrid, gợi ý merch còn hàng, ghi VIEW/CLICK, suy luận thể loại, RAG hybrid + RRF, phân loại ý định, ngưỡng từ chối, trích nguồn, adapter Gemini/Mock, che PII, công tắc AI, eval offline.
- **Đợt 2 (SHOULD):** widget "Có thể bạn thích" và "Merch liên quan", gợi ý cá nhân `/me`, "Vì bạn đã xem X" (giải thích lý do gợi ý), xử lý A1 (không có kết quả thì gợi ý tương tự), khung chat có streaming SSE, ngữ cảnh nhiều lượt (viết lại câu hỏi), A3 trả link vé/đơn, A4 hiện FAQ dự phòng, feedback 👍/👎, trần ngân sách token, LLM-judge.
- **Đợt 3 (COULD):**
  - tìm kiếm ngữ nghĩa bằng ngôn ngữ tự nhiên (LLM tách câu tìm kiếm thành bộ lọc);
  - reranker;
  - trang admin quản lý KB, xem log chat, bật/tắt AI;
  - dashboard Grafana cho AI (CTR, độ trễ, token);
  - A/B giữa các thuật toán gợi ý, đo CTR;
  - trả lời "vé của tôi" bằng cách gọi ticket API bằng chính JWT của người dùng, theo mẫu cố định, không qua LLM.
- **Đánh giá thật:** không phải ước lượng nào cũng thực hiện được. Đợt 1 kịp. Đợt 2 kịp nếu không có trục trặc. Đợt 3 chỉ làm phần còn thời gian. **Mốc cắt cứng là tối 13/12.**
