# Dữ liệu kho tri thức (AI-05)

Kho tri thức của trợ lý RAG (UC-16) **chỉ gồm tài liệu nội bộ đáng tin** (ADR-0026 quyết định 7). Không có dữ liệu cá nhân.

| File                                  | Nguồn                                                | Giấy phép | Nhãn `source`       |
| ------------------------------------- | ---------------------------------------------------- | --------- | ------------------- |
| `policies/giu-ghe.md`                 | Viết lại từ ADR-0002 và FAQ                          | Của nhóm  | `adr-0002`          |
| `policies/thanh-toan.md`              | Viết lại từ ADR-0009 và FAQ                          | Của nhóm  | `adr-0009`          |
| `policies/hoan-tien.md`               | Viết lại từ ADR-0020, ADR-0024 và FAQ                | Của nhóm  | `adr-0020`          |
| `policies/resale.md`                  | Viết lại từ ADR-0016, 0017, 0022, 0024, 0025 và FAQ  | Của nhóm  | `adr-0017`          |
| `policies/check-in.md`                | Viết lại từ ADR-0007, ADR-0015 và FAQ                | Của nhóm  | `adr-0007`          |
| `policies/tai-khoan-kyc.md`           | Viết lại từ ADR-0004, ADR-0027 và FAQ                | Của nhóm  | `adr-0004`          |
| `policies/merch.md`                   | Viết lại từ luồng merch-service và FAQ               | Của nhóm  | `merch-policy`      |
| `policies/ban-to-chuc.md`             | Viết lại từ ADR-0013, ADR-0014, ADR-0015, ADR-0022   | Của nhóm  | `adr-0013`          |
| `policies/khieu-nai-ho-tro.md`        | Viết lại từ ADR-0020, ADR-0024 và trang hỗ trợ       | Của nhóm  | `adr-0024`          |
| `policies/quy-dinh-tham-du.md`        | Quy định tham dự chung của nền tảng                  | Của nhóm  | `attendance-policy` |
| `policies/hoa-don-thue.md`            | Chính sách giá gồm 10% VAT và chứng từ thanh toán    | Của nhóm  | `finance-policy`    |
| `policies/phap-ly-nguoi-tieu-dung.md` | Tóm tắt quy định pháp luật (kèm miễn trừ)            | Của nhóm  | `law`               |
| `apps/web/.../seed/faq.json`          | FAQ của FE (chỉ đọc, không sao chép vào thư mục này) | Của nhóm  | `faq`               |
| `eval-draft.jsonl`                    | 20 câu nháp do agent viết cho AI-05                  | Của nhóm  | `synthetic: true`   |
| `eval-rag.jsonl`                      | 72 câu đánh giá RAG do agent viết cho AI-07          | Của nhóm  | `synthetic: true`   |
| `embeddings.fixture.json`             | Vector `gemini-embedding-2` của chunk KB + câu eval  | Của nhóm  | (AI-12, CI)         |
| `eval-gate.json`                      | Ngưỡng gate eval trong CI (AI-12)                    | Của nhóm  | —                   |

- Mỗi tài liệu chính sách có front-matter `title`, `source`, `source_url`. Mỗi mục `##` là một chunk.
- Tài liệu chính sách viết cho người dùng cuối, chỉ chứa điều đã chốt trong ADR hoặc FAQ. Đổi chính sách trong ADR thì phải sửa file tương ứng rồi chạy lại `pnpm --filter @ticketing/ai kb:seed`.
- `eval-draft.jsonl` là **câu nháp tổng hợp** để kiểm tra hit@k chạy được, không phải bộ đánh giá chính thức. Bộ ≥ 50 câu cho báo cáo thuộc AI-07. Mỗi câu có thể có nhiều đáp án đúng (`expected`) vì FAQ và chính sách trùng nội dung.
- `eval-rag.jsonl` là **bộ đánh giá chính thức** của AI-07: 57 câu trong phạm vi (5 câu gõ không dấu, `tags: ["no_diacritics"]`), 10 câu ngoài phạm vi (`near_domain`/`far_domain`) và 5 câu prompt injection. Bộ này tách khỏi bộ nháp, vì bộ nháp đã dùng khi phát triển AI-05/06. Một unit test kiểm số lượng câu, kiểm `expected` trỏ đúng chunk có thật, và kiểm không trùng câu với bộ nháp. **Giới hạn:** câu hỏi và nhãn đáp án đều do agent viết dựa trên chính kho tri thức, nên dễ khớp với cách diễn đạt của tài liệu hơn câu hỏi thật của người dùng.

## Eval trong CI (AI-12)

- Job `ai-eval` trong `.github/workflows/ci.yml` chạy `eval:ci`:
  1. Nạp KB vào Postgres pgvector mới.
  2. Index bằng **fixture vector Gemini thật** (`embeddings.fixture.json`, tra theo sha256 của văn bản). Không gọi API và không cần khóa.
  3. Chạy bộ `eval-rag.jsonl` với LLM Mock.
  4. So kết quả với `eval-gate.json`.
- `eval-gate.json` **chỉ được nâng**. Muốn hạ ngưỡng thì phải có Tuấn duyệt (AGENTS luật 7).
- **Sửa KB hoặc bộ câu eval thì phải sinh lại fixture.** Nếu không, `eval:ci` dừng ngay từ đầu với `FIXTURE_STALE:<n>_texts_missing`: nó kiểm mọi chunk KB và **mọi** câu eval (cả ngoài phạm vi và injection) đều có vector trong fixture. Khi chạy, gate còn đếm mọi lượt truy xuất mất nhánh vector (`retrieval.all_questions_without_vector` phải bằng 0), và đòi tối thiểu 10 câu ngoài phạm vi và 5 câu injection. Lệnh sinh lại (gọi API thật khoảng 110 lượt, mất khoảng 3 phút; khóa nằm trong `.env`):

  ```bash
  DATABASE_URL=postgresql://ai_user:ai_dev@localhost:5433/ai_db \
    LLM_PROVIDER=gemini EMBED_MAX_BATCH=1 pnpm --filter @ticketing/ai eval:fixture
  DATABASE_URL=postgresql://ai_user:ai_dev@<db-trống> pnpm --filter @ticketing/ai eval:ci   # kiểm lại gate
  ```
