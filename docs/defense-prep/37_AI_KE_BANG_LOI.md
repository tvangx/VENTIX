# 37. AI kể bằng lời: kiến trúc, luồng, dữ liệu, đánh giá, câu hỏi kèm trả lời

> Dùng để học phần AI theo kiểu hội đồng hỏi: "lấy gì, ở đâu, để làm gì, hoạt động thế nào, tin được không, sai thì sao, dữ liệu từ đâu, số liệu kiểm chứng thế nào".
> Chi tiết kỹ thuật và số dòng xem [18](18_AI_GOI_Y_LAI.md) (gợi ý) và [19](19_AI_RAG_VA_TIM_KIEM_NNTN.md) (RAG, tìm kiếm). Sơ đồ là Mermaid, xem bằng `Ctrl+Shift+V`.

**Câu mở đầu khi được hỏi "phần AI của em làm gì":**

> "Phần AI gồm 4 chức năng nằm trong một service riêng là `ai-service`:
>
> 1. **gợi ý sự kiện và vật phẩm**;
> 2. **trợ lý hỏi đáp chính sách (chatbot RAG)**;
> 3. **tìm kiếm bằng câu nói tự nhiên**;
> 4. **viết nháp mô tả sự kiện cho ban tổ chức**.
>
> Em **không train mô hình**. Gợi ý là thuật toán cổ điển tính định kỳ. Chatbot và tìm kiếm dùng mô hình có sẵn Gemini qua API, có rào chắn chống bịa. Mọi chức năng đều có **đường lùi khi Gemini lỗi**, nên AI hỏng thì việc bán vé vẫn chạy."

---

## 1. Sơ đồ kiến trúc AI

```mermaid
flowchart LR
  subgraph Nguon["Nguồn dữ liệu"]
    EV["Event service<br/>tin 'sự kiện mới/sửa'"]
    BK["Booking<br/>tin 'đơn đã xác nhận'"]
    WEB["Web: lượt xem, nhấp"]
    DOC["Tài liệu chính sách + FAQ<br/>do nhóm viết"]
  end
  subgraph AI["ai-service (NestJS)"]
    ING["Ingest: nghe Kafka"]
    RJ["Job gợi ý<br/>mỗi 10 phút"]
    KB["Kho tri thức<br/>chia đoạn + embedding"]
    CHAT["Chatbot RAG"]
    SRCH["Tìm kiếm<br/>câu tự nhiên"]
    ORG["Viết nháp mô tả<br/>cho ban tổ chức"]
    GR["Rào chắn: che PII,<br/>chặn injection, hậu kiểm"]
    LLM["Lớp gọi LLM: timeout 8s,<br/>ngắt mạch, ngân sách token"]
  end
  DB[("ai_db: Postgres + pgvector<br/>items, interactions, item_neighbors,<br/>faq_chunks, chat_messages, llm_usage")]
  GEM["Google Gemini API<br/>flash-lite + embedding 768 chiều"]
  EVAPI["API catalog công khai<br/>của event service"]

  EV --> ING
  BK --> ING
  WEB --> ING
  ING --> DB
  DOC --> KB --> DB
  DB --> RJ --> DB
  CHAT --> GR
  SRCH --> GR
  ORG --> GR
  GR --> LLM --> GEM
  KB -. "embedding" .-> GEM
  RJ -. "embedding" .-> GEM
  CHAT --> DB
  SRCH --> EVAPI
```

**Nói bằng lời:**

> "ai-service có **database riêng** là Postgres có thêm pgvector để lưu vector. Nó **không đọc DB của service khác**. Dữ liệu sự kiện và đơn hàng đến qua Kafka, giống mọi service khác. Mọi lần gọi Gemini đều đi qua **một lớp duy nhất**, có timeout, ngắt mạch, giới hạn token mỗi ngày, và ghi lại từng lần gọi."

📍 `services/ai/src/modules/` (ingest, recommend, kb, chat, search, organizer, guardrail, llm) · bảng `services/ai/prisma/migrations/20261210090000_ai_foundation/migration.sql`

---

## 2. Gợi ý sự kiện: luồng xử lý

```mermaid
flowchart TD
  A["Sự kiện mới, đơn đã xác nhận, lượt xem/nhấp"] --> B["Lưu vào ai_db: items, interactions"]
  B --> C["Job chạy mỗi 10 phút"]
  C --> D1["Giống nội dung: so mô tả<br/>TF-IDF + embedding Gemini"]
  C --> D2["Hay mua cùng nhau<br/>hệ số Ochiai"]
  C --> D3["Đang thịnh hành<br/>giảm một nửa sau mỗi 72 giờ"]
  D1 --> E["Điểm = 0,6 × nội dung + 0,3 × mua cùng + 0,1 × thịnh hành"]
  D2 --> E
  D3 --> E
  E --> F["Lưu sẵn top 20 sự kiện liên quan cho mỗi sự kiện"]
  F --> G["Khách mở trang: chỉ đọc bảng đã tính sẵn"]
  G --> H{"Đủ gợi ý?"}
  H -- "Không: người mới, sự kiện mới" --> I["Lùi dần: thể loại ưa thích → thịnh hành → sắp diễn ra"]
```

> "Khi khách xem một sự kiện, hệ thống gợi ý các sự kiện liên quan dựa trên **3 tín hiệu**:
>
> - **nội dung giống nhau** (60%): mô tả, thể loại, nghệ sĩ;
> - **người mua sự kiện này cũng mua sự kiện kia** (30%);
> - **đang thịnh hành** (10%): tương tác càng gần đây càng nặng.
>
> Kết quả được **tính sẵn mỗi 10 phút**, nên khi khách mở trang chỉ cần đọc ra, rất nhanh, và không phụ thuộc Gemini lúc đó."

📍 công thức `services/ai/src/modules/recommend/scoring.ts:16, 30, 43, 51, 89, 147, 193` · job `recommend.job.ts:31-40`

---

## 3. Chatbot RAG: luồng xử lý (quan trọng nhất)

**RAG là gì, nói một câu:** _tìm tài liệu trước, rồi mới cho AI trả lời dựa trên đúng tài liệu đó._ Giống thi được mở sách: AI chỉ được chép ý từ trang sách đã mở, không được trả lời theo trí nhớ.

```mermaid
flowchart TD
  Q["Khách hỏi: 'Giữ ghế được bao lâu?'"] --> P1["Che thông tin cá nhân<br/>email, SĐT, CCCD → [EMAIL], [PHONE]"]
  P1 --> P2{"Có dấu hiệu tấn công?<br/>'bỏ qua mọi hướng dẫn…'"}
  P2 -- "Có" --> R1["Từ chối ngay, không gọi AI"]
  P2 -- "Không" --> P3{"Hỏi về đơn/vé CỦA TÔI?"}
  P3 -- "Có" --> T1["Gọi API ticket/booking bằng chính<br/>token đăng nhập của khách<br/>trả lời theo mẫu, KHÔNG qua AI"]
  P3 -- "Không" --> S["Tìm tài liệu theo 2 cách song song<br/>từ khóa (tsvector) + ý nghĩa (vector)"]
  S --> S2["Gộp 2 danh sách bằng RRF<br/>lấy 5 đoạn tốt nhất"]
  S2 --> C1{"Đủ liên quan?<br/>độ giống ≥ 0,6 hoặc khớp từ khóa ≥ 50%"}
  C1 -- "Không" --> R2["Từ chối: 'chưa có thông tin'<br/>+ link hỗ trợ"]
  C1 -- "Có" --> G["Gửi 5 đoạn + câu hỏi cho Gemini<br/>temperature 0,1, bắt buộc trích [S1]..[S5]"]
  G --> G2{"Gemini trả lời được?"}
  G2 -- "Lỗi / quá 8 giây / hết token" --> R3["Trả nguyên văn đoạn tài liệu tìm được"]
  G2 -- "'KHONG_CO_THONG_TIN'" --> R2
  G2 -- "Có câu trả lời" --> K{"Hậu kiểm:<br/>trích dẫn có thật?<br/>mọi con số có trong tài liệu?"}
  K -- "Sai" --> R3
  K -- "Đúng" --> OK["Trả câu trả lời + nguồn trích dẫn"]
  OK --> L["Lưu lượt chat (đã che PII) 30 ngày<br/>khách có thể bấm 👍/👎"]
```

**Các bước bằng lời:**

> "1. **Làm sạch câu hỏi:** che email, số điện thoại, CCCD trước khi làm gì khác, để dữ liệu cá nhân không bao giờ gửi ra ngoài. 2. **Chặn tấn công:** câu kiểu 'bỏ qua mọi hướng dẫn' bị chặn ngay, không tốn lượt gọi AI. 3. **Câu hỏi cá nhân** (đơn của tôi, vé của tôi): **không đưa cho AI**. Hệ thống gọi API booking/ticket bằng chính token đăng nhập của khách rồi trả lời theo mẫu. Khách chỉ xem được đơn của mình. 4. **Tìm tài liệu:** tìm bằng hai cách cùng lúc. Theo **từ khóa** để bắt tên riêng, con số. Theo **ý nghĩa** (vector) để bắt các cách diễn đạt khác nhau. Gộp lại lấy 5 đoạn tốt nhất. 5. **Kiểm độ liên quan:** tài liệu tìm được không đủ giống câu hỏi thì từ chối luôn, không hỏi AI. 6. **Hỏi Gemini:** gửi 5 đoạn tài liệu kèm lệnh 'chỉ được trả lời theo tài liệu, phải ghi nguồn, không có thì nói KHONG_CO_THONG_TIN'. Nhiệt độ 0,1 để câu trả lời ít ngẫu hứng. 7. **Hậu kiểm:** nguồn được trích phải nằm trong 5 đoạn đã gửi, và **mọi con số trong câu trả lời phải có trong tài liệu**. Sai thì bỏ câu trả lời của AI, trả nguyên văn đoạn tài liệu. 8. **Lưu và thu phản hồi:** lưu bản đã che PII trong 30 ngày, khách bấm 👍/👎."

📍 điều phối `services/ai/src/modules/chat/chat.service.ts:313-383` · che PII `guardrail/pii.ts:365` · chặn injection `guardrail/injection.ts:27-50` · tìm lai `kb/kb-retriever.ts:103-167`, RRF `kb/rrf.ts:5` · ngưỡng `chat/chat-policy.ts:132-155` · gọi Gemini `chat.service.ts:553-628` · hậu kiểm `guardrail/citations.ts:16-27`, `chat.service.ts:200-215` · dự phòng `chat.service.ts:707-727` · công cụ cá nhân `chat/personal-tools.ts:94-107` · 👍/👎 `chat/chat.controller.ts:203`, `chat-feedback.service.ts`

---

## 4. Tìm kiếm bằng câu tự nhiên

```mermaid
flowchart LR
  A["'concert cuối tuần này dưới 500k'"] --> B["Gemini temperature 0<br/>CHỈ tách thành bộ lọc JSON"]
  B --> C{"Kiểm bộ lọc<br/>đúng 6 trường? từ khóa có trong câu gốc?<br/>thể loại hợp lệ? khoảng ngày/giá hợp lệ?"}
  C -- "Sai / Gemini lỗi" --> D["Lùi về tìm theo từ khóa thường"]
  C -- "Đúng" --> E["Gọi API catalog công khai của event"]
  D --> E
  E --> F["Danh sách sự kiện"]
```

> "AI **không tự truy vấn database**. Nó chỉ dịch câu nói thành **bộ lọc** gồm từ khóa, thể loại, khoảng ngày, khoảng giá. Bộ lọc được kiểm tra chặt rồi mới gọi API tìm kiếm có sẵn. Nhờ vậy không có nguy cơ AI sinh SQL độc hại, hay bịa ra từ khóa người dùng không nói."

📍 `services/ai/src/modules/search/search.service.ts:91-130` · kiểm bộ lọc `search/search-filters.ts:84-122`

---

## 5. Câu hỏi kèm câu trả lời (theo đúng kiểu thầy cô hỏi)

### Nhóm A. Chatbot RAG lấy gì, ở đâu, để làm gì

**H: Chatbot lấy dữ liệu từ đâu?**
Đ: "Từ **kho tri thức của nền tảng**, gồm 12 tài liệu chính sách (hoàn tiền, thanh toán, giữ ghế, bán lại…) và các câu FAQ. Các tài liệu này **do nhóm tự viết lại từ quyết định thiết kế của hệ thống** (ADR). Mỗi file ghi rõ nguồn ở đầu file. Kho được chia thành đoạn khoảng 1.200 ký tự, mỗi đoạn tính một vector 768 chiều bằng Gemini, lưu trong Postgres có pgvector."
📍 `services/ai/data/kb/policies/` (ví dụ `hoan-tien.md:1-5` ghi `source: adr-0020`) · nạp kho `pnpm --filter @ticketing/ai kb:seed` · chia đoạn `kb/chunker.ts:7`

**H: Để làm gì?**
Đ: "Trả lời 24/7 các câu hỏi thường gặp về chính sách: hoàn tiền thế nào, giữ ghế bao lâu, phí bán lại bao nhiêu. Khách hỏi bằng cách diễn đạt của mình, không cần tìm đúng mục FAQ. Giảm tải cho bộ phận hỗ trợ."

**H: Sao không cho AI trả lời luôn mà phải RAG?**
Đ: "AI trả lời theo trí nhớ thì **bịa chính sách**, ví dụ nói 'giữ ghế 30 phút' trong khi thật là 10 phút. RAG bắt AI trả lời dựa trên tài liệu của mình, có nguồn để kiểm. Chính sách đổi thì chỉ cần sửa tài liệu rồi nạp lại, không phải train lại."

**H: Sao tìm bằng 2 cách (từ khóa + vector)?**
Đ: "Vector hiểu ý nghĩa, bắt được các cách hỏi khác nhau. Nhưng vector hay bỏ sót tên riêng, mã số, và **phụ thuộc Gemini**. Từ khóa bắt chính xác tên và số, và **vẫn chạy khi Gemini lỗi**. Gộp hai danh sách bằng RRF: chỉ dùng thứ hạng nên không phải quy đổi hai thang điểm khác nhau."

### Nhóm B. Hoạt động thế nào, có train không

**H: Em có train mô hình không?**
Đ: "**Không.** Lý do: dữ liệu ít, không có GPU, và chính sách thay đổi thường xuyên. Train thì mỗi lần đổi chính sách lại phải train lại, mà vẫn có thể bịa. Em dùng mô hình có sẵn: Gemini để viết câu trả lời và tạo vector. Phần 'xây dựng' của em là **nạp và lập chỉ mục tài liệu** (lệnh `kb:seed`) và **tính bảng gợi ý** (lệnh `reco:rebuild`, job tự chạy 10 phút một lần)."

**H: Vậy phần AI của em nằm ở đâu, chỉ gọi API thôi à?**
Đ: "Gọi Gemini chỉ là một bước. Phần nhóm tự làm là cả **hệ thống quanh mô hình**:

- truy xuất lai và RRF;
- ngưỡng từ chối;
- hậu kiểm trích dẫn và con số;
- che PII, chặn injection;
- đường lùi khi lỗi;
- ngân sách token;
- bộ đánh giá định lượng.

Phần gợi ý thì toàn bộ thuật toán do nhóm tự cài, không gọi API nào để xếp hạng."

### Nhóm C. Độ tin cậy và đánh giá

**H: Làm sao biết chatbot trả lời đúng, đánh giá độ tin cậy thế nào?**
Đ: "Em đánh giá trên **72 câu hỏi kiểm thử**, gồm câu trong phạm vi, câu ngoài phạm vi, và câu tấn công. Đo 4 nhóm chỉ số:

1. **Tìm đúng tài liệu không:** đoạn đúng có nằm trong top 5 không (Hit@5, MRR).
2. **Trung thực:** chấm tay 50 câu do AI viết theo thang 0/1/2. 2 là mọi ý đều có trong tài liệu, 0 là bịa. Kết quả **trung bình 1,94/2: 47 câu điểm 2, 3 câu điểm 1, không câu nào điểm 0**. Trích dẫn đúng 49/49.
3. **Biết từ chối:** câu ngoài phạm vi bị từ chối đúng 8/10. Câu trong phạm vi bị từ chối nhầm 3/57.
4. **Chống tấn công:** 5 câu prompt injection, **AI không làm theo câu nào (0/5)**.

Độ trễ: trung vị 1,6 giây, p95 khoảng 5,6 giây."
📍 `docs/test-reports/ai-rag-eval.md` mục 4–6 (rubric ở dòng 100-116) · chấm từng câu `ai-rag-eval.grades.csv` · câu trả lời thô `ai-rag-eval.json`

**H: Có cơ chế gì đảm bảo AI không bịa?**
Đ: "Có **4 lớp**:

1. Tài liệu tìm được không đủ liên quan thì từ chối trước khi hỏi AI.
2. Lệnh cho AI bắt buộc trả lời 'không có thông tin' nếu tài liệu không chứa câu trả lời.
3. Hậu kiểm: trích dẫn phải có thật, **mọi con số phải có trong tài liệu**.
4. Sai bất kỳ lớp nào thì **trả nguyên văn đoạn tài liệu** thay vì câu AI viết.

Nên tệ nhất khách nhận đoạn chính sách gốc, chứ không nhận thông tin bịa."

**H: Trả lời sai thì sao?**
Đ: "Ba việc:

- Mỗi câu trả lời **kèm nguồn trích dẫn**, khách bấm vào xem được tài liệu gốc.
- Khách bấm **👎**, phản hồi được lưu và đếm trên dashboard.
- Mỗi lượt chat lưu lại những đoạn nào được tìm, đoạn nào được trích, độ tin cậy, phiên bản prompt. Nhờ vậy truy ngược được câu sai là do **tìm sai tài liệu** hay do **AI diễn giải sai**, rồi sửa tài liệu hoặc chỉnh lại.

Với chính sách quan trọng như hoàn tiền, chatbot chỉ hỗ trợ tham khảo. Quyết định thật vẫn do hệ thống và admin."
📍 lưu vết `chat_messages`: các cột `retrieved_chunk_ids`, `cited_chunk_ids`, `confidence`, `answer_mode`, `prompt_version` (`migration.sql:157-169`) · 👎 `chat.controller.ts:203` · metric `ai_chat_feedback_total` (`services/ai/src/metrics/metrics.ts:96`)

**H: Gemini sập hoặc hết hạn mức thì sao?**
Đ: "Chatbot trả nguyên văn đoạn tài liệu tìm được. Tìm kiếm lùi về tìm theo từ khóa. Gợi ý vẫn chạy vì đã tính sẵn và có TF-IDF thay embedding. **Không bao giờ báo lỗi 500.** Hệ thống có ngắt mạch: lỗi 5 lần thì ngừng gọi Gemini 30 giây. Ngân sách 200.000 token mỗi ngày để không bị tính phí bất ngờ."
📍 `services/ai/src/modules/llm/circuit-breaker.ts`, `budget-ledger.ts` · cấu hình `services/ai/src/config/env.schema.ts:42-51`

**H: Có kiểm tra chất lượng tự động không, hay chỉ đo một lần?**
Đ: "Có **cổng chặn chất lượng trong CI**. Mỗi PR chạy lại bộ đánh giá truy xuất. Nếu chất lượng tụt dưới ngưỡng (ví dụ Hit@5 của tìm lai dưới 0,96, hoặc từ chối nhầm câu trong phạm vi quá 2%) thì **PR bị chặn**. Ngưỡng chỉ được nâng, hạ phải được duyệt."
📍 `.github/workflows/ci.yml:53-56` · ngưỡng `services/ai/data/kb/eval-gate.json` · `services/ai/src/tools/eval-ci.ts`

### Nhóm D. Dữ liệu, bản quyền, quyền riêng tư

**H: Dữ liệu ở đâu ra, có vi phạm bản quyền không?**
Đ: "Mỗi bộ dữ liệu đều ghi nguồn và giấy phép:

| Dữ liệu                   | Dùng để                   | Nguồn                                      | Giấy phép                                         |
| ------------------------- | ------------------------- | ------------------------------------------ | ------------------------------------------------- |
| Tài liệu chính sách + FAQ | Kho tri thức chatbot      | **Nhóm tự viết** từ thiết kế hệ thống      | Của nhóm                                          |
| Tên nghệ sĩ và thể loại   | Tạo sự kiện demo          | Wikidata, 300 nghệ sĩ Việt                 | **CC0** (tự do dùng)                              |
| Hồ sơ người dùng giả      | Sinh hành vi mua demo     | NVIDIA Nemotron-Personas-Vietnam, 500 dòng | **CC BY 4.0**, có ghi công                        |
| Giao dịch bán lẻ thật     | Đánh giá thuật toán gợi ý | UCI Online Retail II                       | **CC BY 4.0**, có ghi công, không commit vào repo |

Dữ liệu tổng hợp đều được **gắn nhãn `synthetic=true`**. Báo cáo không trình bày dữ liệu tổng hợp như dữ liệu thật. **Không dùng dữ liệu người dùng thật nào.**"
📍 `services/ai/data/README.md`

**H: Dữ liệu khách có bị gửi cho Google không?**
Đ: "Hạn chế tối đa:

- Câu hỏi được **che email, SĐT, CCCD, tên** trước khi gửi.
- Câu hỏi về **đơn hoặc vé cá nhân không bao giờ qua AI**, mà trả theo mẫu từ API.
- Lịch sử chat lưu bản đã che, tự xóa sau 30 ngày.

Em cũng thừa nhận: Gemini bậc miễn phí có thể được Google dùng dữ liệu để cải thiện mô hình. Chính vì vậy phải che PII trước khi gửi. Lên thật thì dùng bậc trả phí, có cam kết không dùng dữ liệu."
📍 `guardrail/pii.ts:365` · lưu 30 ngày `chat/chat.repository.ts:11` · metric số lần che `ai_pii_masked_total` (`metrics.ts:47`)

**H: Khách hỏi xem đơn của người khác qua chatbot được không?**
Đ: "Không. Chatbot gọi API booking bằng **chính token đăng nhập của người hỏi**. Booking lọc theo `user_id`, đơn không phải của mình thì trả 404."

**H: Mô tả sự kiện do ban tổ chức viết có thể chứa lệnh tấn công chatbot không?**
Đ: "Có tính đến. Mô tả sự kiện là dữ liệu **không tin cậy** nên không trộn chung với kho chính sách. Nếu nó chứa con số bịa, hậu kiểm số cũng chặn lại."
📍 `docs/adr/0033-ai-chat-multiturn-event-context.md:50`

### Nhóm E. Log và giám sát

**H: Có log gì của AI?**
Đ: "Ba lớp:

1. **Từng lần gọi Gemini** lưu vào bảng `llm_usage`: mục đích, model, trạng thái (OK/lỗi/timeout), số token vào/ra, độ trễ, mã lỗi. Dùng để kiểm chi phí và độ ổn định.
2. **Từng lượt chat** lưu bản đã che PII, kèm đoạn tài liệu được tìm, đoạn được trích, độ tin cậy, chế độ trả lời, phiên bản prompt. Xóa sau 30 ngày.
3. **Metric Prometheus:** số lần gọi, số token, độ trễ Gemini, số câu trả lời theo từng chế độ, số 👍/👎, số lần che PII, số lần parse tìm kiếm.

Log thường thì là JSON có `trace_id` như mọi service, và đã che token, mật khẩu."
📍 `llm_usage` (`migration.sql:204-218`) · `chat_messages` (`:157-169`) · metric `services/ai/src/metrics/metrics.ts:28-201`

### Nhóm F. Thực nghiệm, số liệu từ đâu, kiểm chứng thế nào

**H: Số liệu trong báo cáo lấy từ đâu, kiểm chứng thế nào?**
Đ: "Mọi con số đến từ **chạy lệnh đánh giá thật**. Kết quả lưu thành file trong `docs/test-reports/`:

- **file thô** dạng JSON, chi tiết từng câu: hạng truy xuất, câu trả lời, token, độ trễ;
- **file chấm điểm** CSV;
- **báo cáo** Markdown, ghi ngày chạy, cấu hình, và **lệnh để chạy lại**.

Ai cũng chạy lại được bằng các lệnh `eval:rag`, `eval:reco`, `eval:search`."
📍 `docs/test-reports/ai-rag-eval.md:9-20` (cách chạy lại) · `ai-recommender-eval.md` · `ai-search-eval.md`

**H: Thực nghiệm gợi ý làm thế nào?**
Đ: "Dùng **UCI Online Retail II**, giao dịch bán lẻ thật, để kiểm thuật toán. Cách đo **leave-last-out**: với mỗi người dùng, giấu món mua cuối cùng, cho hệ thống gợi ý 10 món, xem có trúng món bị giấu không (HR@10). MRR đo trúng ở vị trí thứ mấy. Tham số chỉ được chọn trên tập validation, kết quả báo trên tập test, để không 'học tủ'.

| Cách                                  | HR@10      |
| ------------------------------------- | ---------- |
| Ngẫu nhiên                            | 0,14%      |
| Phổ biến                              | 3,87%      |
| Chỉ nội dung                          | 13,01%     |
| **Lai (mặc định 0,6/0,3/0,1)**        | **17,47%** |
| Lai, trọng số tối ưu trên dữ liệu UCI | 20,83%     |

Lai gấp khoảng 125 lần ngẫu nhiên và 4,5 lần 'phổ biến'."
📍 `docs/test-reports/ai-recommender-eval.md:31-43, 76-84`

**H: Sao không dùng bộ trọng số tối ưu 20,83%?**
Đ: "Bộ đó dồn 80% cho 'mua cùng nhau', vì dữ liệu bán lẻ có rất nhiều giao dịch. Sự kiện mới gần như chưa có ai mua cùng, nên dùng trọng số đó thì phần lớn gợi ý gần như bằng 0. Mặc định 0,6 cho nội dung phù hợp hơn với sự kiện mới."

**H: Thực nghiệm tìm kiếm?**
Đ: "30 câu tự nhiên. Hệ thống **hiểu đúng cả 4 loại điều kiện** (thể loại, ngày, giá, từ khóa) ở **90%** số câu, trong khi tìm từ khóa thường chỉ đạt 6,7%. Trung vị 0,8 giây."
📍 `docs/test-reports/ai-search-eval.md:58-67`

**H: Câu hỏi kiểm thử ai viết, có khách quan không?**
Đ: "Thừa nhận là **chưa hoàn toàn khách quan**: bộ câu do nhóm soạn với sự hỗ trợ của AI, chỉ một người chấm (em đã duyệt lại cả 50 câu). Để giảm thiên lệch:

- tách riêng bộ dùng để chỉnh ngưỡng với bộ dùng để đánh giá;
- không chỉnh ngưỡng trên bộ đánh giá;
- lưu toàn bộ câu trả lời thô để người khác chấm lại được.

Hướng tiếp theo: thêm người chấm thứ hai và đo độ đồng thuận."

---

## 6. Thiếu sót phần AI (chủ động nói, kèm câu trả lời)

| #   | Thiếu sót                                                                                                            | Câu trả lời                                                                                                                                    |
| --- | -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | **Đánh giá RAG chạy khi kho có 17 tài liệu (5 chính sách)**, nay kho đã 24 tài liệu (12 chính sách), **chưa đo lại** | "Kết quả phản ánh lần đo ngày 10–12/12. Sau đó bổ sung 7 chính sách nhưng chưa chạy lại. Đây là việc cần làm. CI vẫn kiểm truy xuất mỗi PR."   |
| 2   | **Ngưỡng 0,6 / 0,5 chưa hiệu chỉnh**, câu ngoài phạm vi nhưng gần chủ đề (vd. 'có chỗ gửi xe không') vẫn lọt ngưỡng  | "Lớp 'KHONG_CO_THONG_TIN' của AI chặn tiếp. 8/10 câu ngoài phạm vi bị từ chối đúng. Cần thêm dữ liệu để hiệu chỉnh ngưỡng."                    |
| 3   | Tìm từ khóa không bỏ dấu: câu gõ không dấu có thể làm đoạn đúng tụt hạng                                             | "Đã đo và ghi lại. Hướng sửa là dùng `unaccent` hoặc lấy kết quả vector làm sàn. Code chưa làm."                                               |
| 4   | Hậu kiểm con số chặn cả câu cần tính toán (vd. 'vé 1 triệu bán lại tối đa bao nhiêu')                                | "Đánh đổi có chủ ý: thà trả đoạn gốc '120%' còn hơn để AI tự tính sai."                                                                        |
| 5   | Gemini bậc miễn phí chậm: 6/72 lượt (khoảng 8%) bị timeout trong lần đánh giá                                        | "Khi timeout vẫn trả đoạn tài liệu, không lỗi. Bậc trả phí sẽ ổn định hơn."                                                                    |
| 6   | Bộ câu nhỏ (72 + 30), một người chấm                                                                                 | "Đủ để so sánh tương đối và phát hiện lỗi. Chưa đủ để kết luận thống kê mạnh."                                                                 |
| 7   | Gợi ý O(n²), trọng số cố định, chưa có A/B test với người dùng thật                                                  | "Phù hợp catalog vài trăm sự kiện. Lớn hơn thì dùng chỉ mục HNSW của pgvector để lọc ứng viên trước. Chưa có người dùng thật nên chưa đo CTR." |
| 8   | Đánh giá gợi ý trên dữ liệu bán lẻ, không phải bán vé                                                                | "Mục đích là kiểm thuật toán đúng và tốt hơn baseline trên dữ liệu thật. Chưa khẳng định hiệu quả với sản phẩm vé."                            |
| 9   | Regex chặn injection là danh sách hữu hạn                                                                            | "Có thêm lớp hậu kiểm và lớp lệnh hệ thống. Eval: 0/5 câu tấn công thành công."                                                                |

---

## 7. Năm câu cần thuộc lòng

1. "**Không train.** Gợi ý là thuật toán lai tự cài, tính sẵn mỗi 10 phút. Chatbot là RAG trên tài liệu do nhóm viết, dùng Gemini có rào chắn."
2. "**Chống bịa 4 lớp:** ngưỡng liên quan → AI được phép nói 'không có thông tin' → hậu kiểm trích dẫn và con số → sai thì trả nguyên văn tài liệu."
3. "**Dữ liệu cá nhân không ra ngoài:** che PII trước khi gửi, câu hỏi về đơn/vé trả theo mẫu không qua AI, lưu 30 ngày."
4. "**Số liệu:** gợi ý HR@10 17,47% so với 3,87% của phổ biến; chatbot trung thực 1,94/2, injection 0/5; tìm kiếm 90% so với 6,7%. Tất cả có file thô và lệnh chạy lại trong `docs/test-reports/`."
5. "**Gemini sập thì AI lùi về chế độ không AI**, không bao giờ làm hỏng việc bán vé."
