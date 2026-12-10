# ADR-0026: Hướng tích hợp AI: nền tảng truy xuất dùng chung cho gợi ý (UC-06) và trợ lý RAG (UC-16)

- **Trạng thái:** Đã chấp nhận
- **Ngày:** 2026-12-09
- **Người quyết định:** Tuấn. Sơn và Vũ xem vì ADR chạm `apps/web`, Kong và hạ tầng chung.
- **Liên quan:** ADR-0001 (DB riêng cho mỗi service), ADR-0002 (Redis `noeviction`), ADR-0004 (JWT tại service), ADR-0005 (Outbox/Inbox), ADR-0008 (deploy VPS), ADR-0018 (Cloudflare Tunnel). Thiết kế tham chiếu: `docs/architecture/architecture-v2.md` mục 5.10, 9 và 11.5. Kế hoạch thực hiện: `docs/agent/AI_PLAN.md`.

## Bối cảnh

- Kiến trúc v2 xếp `ai-service` vào "giai đoạn sau":
  - service viết bằng FastAPI (`architecture-v2.md:120`);
  - recommender dùng TF-IDF, cosine và đồng mua; chatbot dùng RAG trên `ai_db` có pgvector (`:1015-1071`, `:1149-1165`);
  - AI nằm ngoài phạm vi 6 tuần (`plan-6-weeks.md:487`).
- Đồ án cần một phần AI "khảo sát nhiều hướng, chọn một hướng làm sâu", có tính ứng dụng và được deploy. Hạn nộp báo cáo là 2026-12-17, dừng code ngày 2026-12-20, bảo vệ ngày 2026-12-22.
- Hiện trạng liên quan:
  - Toàn bộ repo, CI và hợp đồng sự kiện đều là TypeScript; hợp đồng viết bằng zod và không có codegen sang ngôn ngữ khác (`packages/event-contracts/src/events.ts:1`). CI chỉ có job Node (`.github/workflows/ci.yml:13-27`).
  - Postgres đang dùng `postgres:16-alpine`, không có pgvector (`infra/compose/docker-compose.yml:9`, `.env.prod.example:3`). Database `ai_db` đã được tạo sẵn (`infra/postgres/init/01-create-databases.sh:27`).
  - `EventApproved` không mang mô tả, venue hay thể loại (`events.ts:12-41`). API catalog công khai thì có mô tả và venue (`services/event/src/modules/public-catalog/public-catalog.dto.ts:130-149`).
  - Redis dùng chung đang `noeviction` với 512 MB, vì key giữ ghế là dữ liệu (`docker-compose.yml:36-48`).
  - VPS có 2 vCPU và 8 GiB (`docs/ops/vps-setup.md:5`). Có thể nâng tạm khi demo.
- Ngân sách cho API gần bằng 0. Tuấn có gói Google AI Pro, nhưng gói này không gồm quyền gọi API. Tín dụng AWS còn hơn 100 USD.
- Khảo sát nhà cung cấp, giá, điều khoản và giấy phép dữ liệu nằm trong `docs/agent/runs/AI-analysis.md` và `AI-analysis-v2.md` (nhánh `docs/ai-analysis`).

## Quyết định

1. **Một hướng làm sâu: truy xuất thông tin và xếp hạng cho nền tảng bán vé.** Hướng này có hai trụ cột dùng chung biểu diễn, cách xếp hạng và phương pháp đo:
   - **Trụ cột 1 (UC-06):** khám phá và gợi ý, tức truy xuất _không có câu hỏi_.
   - **Trụ cột 2 (UC-16):** trợ lý RAG, tức truy xuất _có câu hỏi_.
   - Các tính năng sinh văn bản khác (nháp mô tả sự kiện, tóm tắt bán vé) là phần mở rộng mỏng, không tính vào chiều sâu.
   - **Không fine-tune và không tự huấn luyện mô hình.**
2. **`services/ai` viết bằng TypeScript/NestJS**, không dùng FastAPI như `architecture-v2.md:120`. Lý do: dùng lại `@ticketing/event-contracts` (zod), `outbox-inbox`, `auth-guard`, `common` và CI hiện có. Thuật toán TF-IDF, cosine, đồng mua và RRF đủ đơn giản để tự cài trong TypeScript.
3. **Dữ liệu vào, không đổi hợp đồng:**
   - Consumer `event.lifecycle` nhận `EventApproved`/`EventCancelled`, rồi gọi REST catalog công khai (`GET /v1/events/:id`, `GET /v1/products?event_id=`) để lấy nội dung.
   - Consumer `booking.orders` nhận `OrderConfirmed` để lấy lịch sử mua.
   - Mọi consumer đi qua Inbox (ADR-0005).
   - Lượt xem và click được FE gửi về API của ai-service.
4. **Lưu trữ:**
   - Dùng một container Postgres **riêng cho AI**, image `pgvector/pgvector:pg16` ghim bằng digest. Container này chứa `ai_db` và chạy `CREATE EXTENSION vector`.
   - **Không đổi image của cluster Postgres dùng chung.** Cách này vẫn đúng ADR-0001.
   - **Không dùng Redis chung.** Kết quả gợi ý được tính sẵn vào bảng, cộng LRU trong tiến trình.
5. **LLM:**
   - **Chính:** Gemini API bậc miễn phí, model `gemini-2.5-flash-lite`.
     - _Cập nhật 2026-12-10:_ đổi model mặc định sang `gemini-3.5-flash-lite`. Smoke test với khóa thật bị 404 ở `gemini-2.5-flash-lite`; tài liệu chính thức (aistudio.google.com/docs/models, đọc 2026-12-10) ghi các model 2.5 chỉ mở cho người đã từng dùng và khuyên dự án mới dùng `gemini-3.5-flash-lite` (Stable). Không đổi quyết định, chỉ đổi tên model (cấu hình qua `LLM_MODEL`).
   - **Dự phòng:** chế độ "chỉ truy xuất": khi Gemini lỗi, hết quota hoặc circuit breaker mở thì trả về đoạn tài liệu khớp nhất kèm nguồn, không gọi LLM nào khác.
   - **Mock** cho test, CI và load test.
   - Tất cả đi qua một interface `LlmClient` có timeout, circuit breaker và trần token theo ngày.
6. **Embedding:**
   - Dùng `gemini-embedding-2`, **768 chiều**, kiểu `vector(768)`; lưu kèm tên model.
   - Khi embedding lỗi thì **chỉ tìm bằng `tsvector`**. **Không** chuyển sang embedder khác giữa chừng, vì vector của hai model khác nhau không so sánh được.
7. **Ràng buộc từ điều khoản Gemini bậc miễn phí** (nội dung có thể được dùng để cải thiện sản phẩm và được con người đọc; cấm gửi thông tin cá nhân hoặc nhạy cảm; người dùng từ 18 tuổi):
   - Guardrail che PII (email, số điện thoại, số giấy tờ) **trước khi** gửi LLM hoặc embedding, và trước khi ghi log.
   - Kết quả của công cụ đọc dữ liệu cá nhân (vé, đơn hàng) **hiển thị theo mẫu cố định, không đưa vào LLM**. Công cụ gọi API bằng chính JWT của người dùng, không dùng internal key.
   - Giao diện chat thông báo rằng nội dung được gửi tới dịch vụ AI bên thứ ba.
   - Lịch sử chat chỉ lưu bản đã che PII, TTL 30 ngày.
   - Kho tri thức ở đợt đầu **chỉ gồm tài liệu nội bộ đáng tin** (chính sách lấy từ ADR, FAQ). Mô tả sự kiện do ban tổ chức viết được coi là không tin cậy.
8. **Gateway và xác thực:**
   - Kong thêm route `/api/ai` với giới hạn tốc độ riêng cho chat.
   - JWT được kiểm tại service bằng `auth-guard` (ADR-0004).
   - API gợi ý công khai thì không cần đăng nhập. `/me`, công cụ cá nhân và API admin thì bắt buộc JWT.
9. **Suy giảm khi flash sale:**
   - Có công tắc `AI_ENABLED`; khi tắt, API trả 503 kèm `Retry-After`.
   - FE đặt timeout khoảng 1 giây và ẩn widget khi lỗi, không chặn luồng mua vé.
   - Container AI có `mem_limit` và `cpus`.
10. **Đánh giá là một phần của thiết kế:**
    - Gợi ý: HR@K, P@K, R@K, MRR và coverage, đo trên dữ liệu tổng hợp có gắn nhãn và trên UCI Online Retail II (giao dịch thật, CC BY 4.0).
    - RAG: hit@k, MRR, độ trung thực, tỷ lệ từ chối đúng, p50/p95 và số token, trên bộ ≥ 50 câu.
    - Kết quả đặt trong `docs/test-reports/`. Dữ liệu tổng hợp phải ghi rõ là tổng hợp.

## Phương án đã cân nhắc

| Phương án                                                             | Vì sao không chọn                                                                                                                                  |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Python/FastAPI (theo `architecture-v2.md:120`)                        | Phải viết lại hợp đồng zod bằng tay, có nguy cơ lệch; phải viết lại inbox, auth và log; CI chưa có job Python. Ước lượng tốn thêm khoảng 1 ngày    |
| Đổi image Postgres dùng chung sang pgvector                           | Chạm cluster của 7 service đang chạy prod                                                                                                          |
| Đổi hợp đồng `EventApproved` để mang mô tả và venue                   | CONTRACT CHANGE kéo theo 5 consumer; REST đã đủ                                                                                                    |
| Fine-tune hoặc tự huấn luyện mô hình                                  | Không có dữ liệu gán nhãn, không có GPU, không đủ thời gian; kiến thức là chính sách hay đổi nên RAG phù hợp hơn                                   |
| LLM thuần, không truy xuất                                            | Ảo giác về chính sách, khó đo và khó bảo vệ                                                                                                        |
| Credit $10/tháng của gói AI Pro (khóa trả phí)                        | Cần nạp trước $5. Giữ làm **phương án nâng cấp** nếu quota bậc miễn phí không đủ hoặc cần dữ liệu không bị dùng để cải thiện sản phẩm              |
| Amazon Bedrock (Nova) làm LLM dự phòng                                | Tuấn bỏ ngày 2026-12-09: thêm một nhà cung cấp và adapter cần kiểm thử, phải xác nhận tín dụng AWS có áp dụng; chế độ chỉ truy xuất đã đủ cho demo |
| Embedding chạy cục bộ trong Node (ONNX)                               | RAM trên VPS chưa đo; image nặng. Giữ làm phương án nếu cần không phụ thuộc mạng                                                                   |
| Cache ngữ nghĩa, phát hiện bất thường, buổi thử nghiệm với người dùng | Tuấn đã bỏ để tập trung vào hai trụ cột                                                                                                            |

## Hệ quả (tốt / xấu / việc phải làm thêm)

**Tốt:**

- Không sửa lõi đặt vé và không đổi hợp đồng.
- AI lỗi thì luồng mua vé vẫn chạy.
- Một bộ hạ tầng dùng chung (`LlmClient`, `Embedder`, Guardrail, Retrieval, Eval) phục vụ được mọi tính năng.

**Xấu:**

- Phụ thuộc quota bậc miễn phí của Gemini. Quota **chưa xác minh được** từ tài liệu; chỉ xem được trong AI Studio.
- Không có dữ liệu người dùng thật. Số liệu gợi ý trên miền vé là dữ liệu tổng hợp.
- Hệ sinh thái ML của TypeScript yếu hơn Python.
- Thêm một container Postgres, tốn thêm RAM. Mức tăng chưa đo.

**Việc phải làm thêm:**

- `docker pull` thử image pgvector và ghim digest qua biến trong `.env`/`.env.example` (AGENTS §1).
- Thêm biến môi trường mới vào `.env.example` và schema zod.
- Ghi nguồn cho dữ liệu CC BY và CC BY-SA. Mô tả venue lấy từ vi.wikipedia theo `services/event/src/tools/real-venues.data.ts:1`.
