# Dữ liệu kho tri thức (AI-05)

Kho tri thức của trợ lý RAG (UC-16) **chỉ gồm tài liệu nội bộ đáng tin** (ADR-0026 quyết định 7). Không có dữ liệu cá nhân.

| File                         | Nguồn                                                | Giấy phép | Nhãn `source`     |
| ---------------------------- | ---------------------------------------------------- | --------- | ----------------- |
| `policies/giu-ghe.md`        | Viết lại từ ADR-0002 và FAQ                          | Của nhóm  | `adr-0002`        |
| `policies/thanh-toan.md`     | Viết lại từ ADR-0009 và FAQ                          | Của nhóm  | `adr-0009`        |
| `policies/hoan-tien.md`      | Viết lại từ ADR-0020, ADR-0024 và FAQ                | Của nhóm  | `adr-0020`        |
| `policies/resale.md`         | Viết lại từ ADR-0016, 0017, 0022, 0024, 0025 và FAQ  | Của nhóm  | `adr-0017`        |
| `policies/check-in.md`       | Viết lại từ ADR-0007, ADR-0015 và FAQ                | Của nhóm  | `adr-0007`        |
| `apps/web/.../seed/faq.json` | FAQ của FE (chỉ đọc, không sao chép vào thư mục này) | Của nhóm  | `faq`             |
| `eval-draft.jsonl`           | 20 câu nháp do agent viết cho AI-05                  | Của nhóm  | `synthetic: true` |
| `eval-rag.jsonl`             | 72 câu đánh giá RAG do agent viết cho AI-07          | Của nhóm  | `synthetic: true` |

- Mỗi tài liệu chính sách có front-matter `title`, `source`, `source_url`. Mỗi mục `##` là một chunk.
- Tài liệu chính sách viết cho người dùng cuối, chỉ chứa điều đã chốt trong ADR hoặc FAQ. Đổi chính sách trong ADR thì phải sửa file tương ứng rồi chạy lại `pnpm --filter @ticketing/ai kb:seed`.
- `eval-draft.jsonl` là **câu nháp tổng hợp** để kiểm tra hit@k chạy được, không phải bộ đánh giá chính thức. Bộ ≥ 50 câu cho báo cáo thuộc AI-07. Mỗi câu có thể có nhiều đáp án đúng (`expected`) vì FAQ và chính sách trùng nội dung.
- `eval-rag.jsonl` là **bộ đánh giá chính thức** của AI-07: 57 câu trong phạm vi (5 câu gõ không dấu, `tags: ["no_diacritics"]`), 10 câu ngoài phạm vi (`near_domain`/`far_domain`) và 5 câu prompt injection. Bộ này tách khỏi bộ nháp, vì bộ nháp đã dùng khi phát triển AI-05/06. Một unit test kiểm số lượng câu, kiểm `expected` trỏ đúng chunk có thật, và kiểm không trùng câu với bộ nháp. **Giới hạn:** câu hỏi và nhãn đáp án đều do agent viết dựa trên chính kho tri thức, nên dễ khớp với cách diễn đạt của tài liệu hơn câu hỏi thật của người dùng.
