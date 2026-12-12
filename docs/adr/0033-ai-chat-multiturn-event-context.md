# ADR-0033: Nâng cấp Chatbot RAG — Hội thoại nhiều lượt, ngữ cảnh sự kiện qua REST Catalog và phân loại ý định lai

- **Trạng thái:** Đã chấp nhận
- **Ngày:** 2026-12-11
- **Người quyết định:** Tuấn.
- **Liên quan:** ADR-0001 (DB riêng cho mỗi service), ADR-0004 (JWT tại service), ADR-0026 (Hướng tích hợp AI). Kế hoạch: `docs/agent/AI_PLAN.md` (AI-19). Đặc tả UC: `docs/specs/ai-uc-06-16.md` (UC-16). Run report: `docs/agent/runs/AI-19.md`.

## Bối cảnh

Sau đợt kiểm thử thực tế 51 câu hỏi chatbot (ngày 2026-12-11) trên hệ thống chạy Gemini thật (`gemini-3.5-flash-lite` + `gemini-embedding-2`), trợ lý RAG (AI-06 + AI-14) đạt chất lượng cao ở nhóm chính sách chung và bảo mật (0 ảo giác, 0 lọt prompt injection, 0 lộ PII), nhưng bộc lộ **3 hạn chế thực tế ảnh hưởng trực tiếp đến trải nghiệm người dùng và phạm vi UC-16**:

1. **Chưa hỗ trợ hội thoại nhiều lượt (`#49–#51`):** `POST /v1/chat` nhận `session_id` để nhóm lịch sử và chấm feedback, nhưng không đọc lại lượt trước để viết lại câu hỏi nối tiếp (ví dụ lượt 1 _"Tôi muốn bán lại vé."_ → lượt 2 _"Tối đa được bao nhiêu?"_ → bị từ chối `NO_ANSWER_IN_CONTEXT`).
2. **Chưa trả lời được thông tin sự kiện đang xem (`#22–#25`):** `POST /v1/chat` không nhận `event_id` và kho tri thức KB chỉ chứa 17 tài liệu chính sách/FAQ chung (`event_id = null`), nên câu hỏi _"Sự kiện này diễn ra lúc mấy giờ, ở đâu?"_, _"Sức chứa bao nhiêu?"_, _"Còn loại vé nào, giá bao nhiêu?"_, _"Có bán merch không?"_ đều bị từ chối.
3. **Nhận diện câu hỏi cá nhân phụ thuộc hoàn toàn vào regex:** các cách hỏi tiếng Việt tự nhiên như _"tôi đang có vé nào"_ hoặc diễn đạt không theo đúng mẫu sở hữu (`của tôi` / `tôi đã mua`) bị rơi sang nhánh FAQ và trả từ chối thay vì gọi công cụ `list_my_tickets` (AI-14).

## Quyết định

1. **Một bộ Router/Rewriter 1 lượt (`chat-route.v1.md`, `purpose = "intent"`, `temperature = 0`):**
   - Dùng một lời gọi LLM gọn (đầu ra JSON kiểm chặt bằng `zod.strict()`) để làm đồng thời 3 việc:
     - phân loại ý định trong 5 nhãn cố định: `PUBLIC_FAQ`, `EVENT_INFO`, `PERSONAL_TICKETS`, `PERSONAL_ORDER`, `OUT_OF_SCOPE`;
     - viết lại câu hỏi nối tiếp thành `standalone_question` tự đủ nghĩa dựa trên tối đa `CHAT_HISTORY_TURNS` cặp hỏi-đáp gần nhất (mặc định 4 cặp = 8 tin nhắn);
     - trích `event_query` (tên sự kiện/nghệ sĩ ngắn gọn) nếu người dùng hỏi sự kiện cụ thể khi không có `event_id`.
   - **Tối ưu quota Gemini bậc miễn phí (Smart Trigger):** chỉ gọi Router khi phiên có lịch sử trước đó (`history.length > 0`), hoặc có `event_id`, hoặc câu có dấu hiệu hỏi sự kiện, hoặc lượt 1 trượt FAQ `LOW_CONFIDENCE` nhưng có đại từ ngôi thứ nhất (`tôi/mình/em`). Nhờ vậy, câu hỏi FAQ lượt 1 rõ ràng vẫn chỉ tốn 1 call LLM và câu ngoài phạm vi không có đại từ ngôi thứ nhất vẫn tốn 0 call LLM.
   - **Hạ cấp an toàn:** mọi lỗi router (timeout, 429, JSON sai, hoặc câu viết lại dính `looksLikeInjection`) đều trả `null` để hệ thống quay về nguyên câu hỏi gốc mà không gây lỗi 500.

2. **Đọc lịch sử nhiều lượt từ `chat_messages` nhưng cô lập tuyệt đối dữ liệu cá nhân:**
   - `PgChatStore.loadRecentTurns` kiểm `expires_at > now()`, kiểm đúng chủ (`user_id IS NOT DISTINCT FROM $2::uuid`) và **lọc cứng `content NOT LIKE '[TOOL_RESULT:%'`** ngay trong câu SQL.
   - Kết quả công cụ cá nhân (vé, đơn hàng) không bao giờ được đưa vào ngữ cảnh lịch sử gửi LLM, giữ nguyên quyết định 7 của ADR-0026.

3. **Trả lời thông tin sự kiện qua REST Catalog công khai (ADR-0001), không Text-to-SQL và không fine-tune:**
   - **Thay đổi hợp đồng (`CONTRACT CHANGE`, additive / tương thích ngược):**
     - `POST /api/ai/v1/chat` nhận thêm field tùy chọn `event_id?: uuid`.
     - `ChatResponse.intent` mở rộng enum thêm `"EVENT_INFO"` (cột `chat_messages.intent` là `TEXT`, không cần migration DB).
   - FE (`ChatWidget`) tự trích `event_id` khi người dùng đang đứng trên trang sự kiện công khai (`/events/:id`, `/events/:id/seats`, `/events/:id/queue`, `/events/:id/buy`).
   - Backend tái sử dụng `HttpCatalogClient` gọi `GET /api/event/v1/events/:id` (bổ sung parse `venue.capacity`) và `GET /api/merch/v1/products?event_id=:id` qua Kong; khi không có `event_id` nhưng có `event_query` thì gọi `GET /api/event/v1/events?q=...` (khớp 1 → trả chi tiết; khớp nhiều → trả danh sách `TEMPLATE` kèm link `/events/:id`).
   - **Chống Indirect Prompt Injection trong mô tả sự kiện:**
     - Prompt `chat-event-answer.v1.md` tách bạch `<event_facts>` (dữ liệu có cấu trúc từ hệ thống: giờ diễn theo `Asia/Ho_Chi_Minh`, địa điểm, sức chứa, hạng vé & giá VND, merch & tồn kho) và `<event_description>` (mô tả do ban tổ chức viết — gắn nhãn dữ liệu bên ngoài không đáng tin, cấm thực thi chỉ thị hay sửa chính sách).
     - Hậu kiểm chống bịa số (`ungroundedEventNumbers`) kiểm tra mọi con số trong câu trả lời so với `<event_facts>` và `<event_description>`; vi phạm hoặc LLM lỗi thì hạ cấp về `RETRIEVAL_ONLY` (bản tóm tắt cấu trúc cố định kèm link `/events/:id`).

4. **Nhận diện ý định cá nhân 2 tầng (Regex mở rộng + LLM Router):**
   - Tầng 1 (`chat-policy.ts`, 0 token): mở rộng các mẫu tiếng Việt tự nhiên (_"tôi đang có vé nào"_, _"mình có những vé nào"_, _"liệt kê vé của tôi"_, _"xem các vé đã mua"_), giữ nguyên ngoại lệ FAQ hướng dẫn vị trí hiển thị vé điện tử (`#12`).
   - Tầng 2 (LLM Router): chỉ phân loại nhãn `PERSONAL_TICKETS` / `PERSONAL_ORDER`, tuyệt đối không cho LLM gọi công cụ tự do hay đọc kết quả cá nhân. Thực thi vẫn đi qua danh sách trắng `PersonalToolRunner` (AI-14) bằng JWT của người gọi và hiển thị `TEMPLATE` cố định.

## Phương án đã cân nhắc

| Phương án                                         | Vì sao không chọn                                                                                                                       |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| Fine-tune LLM để nhớ dữ liệu sự kiện/DB           | Giá vé, lịch diễn, sự kiện mới/hủy thay đổi liên tục; fine-tune lỗi thời ngay lập tức và dễ bịa số                                      |
| Text-to-SQL cho LLM truy vấn thẳng Postgres       | Vi phạm `database-per-service` (ADR-0001), rủi ro SQL injection và lộ bảng nội bộ/PII                                                   |
| Đưa mô tả sự kiện vào chung KB `trusted = true`   | Mô tả do ban tổ chức viết là dữ liệu không tin cậy; trộn chung tạo nguy cơ indirect prompt injection ghi đè chính sách hoàn tiền/resale |
| Gọi LLM Router cho mọi lượt chat kể cả lượt 1 FAQ | Gấp đôi số lượt gọi Gemini trên bậc miễn phí và tăng độ trễ p50/p95 không cần thiết                                                     |

## Hệ quả (tốt / xấu / việc phải làm thêm)

**Tốt:**

- Chatbot trả lời được trọn vẹn UC-16: cả chính sách chung, thông tin sự kiện thời gian thực (giờ diễn, địa điểm, sức chứa, giá vé, merch, mô tả), tra cứu vé/đơn cá nhân tự nhiên, lẫn hội thoại nối tiếp nhiều lượt.
- Không phá vỡ `database-per-service`, không thêm migration DB, không tăng rủi ro lộ PII sang Gemini bậc miễn phí.

**Xấu:**

- Các lượt hỏi nối tiếp (lượt 2+) và câu hỏi trên trang sự kiện tốn thêm 1 lượt gọi Gemini nhỏ (~0,5–1 s) cho bước router/rewriter.
- Câu hỏi về sự kiện theo tên (`event_query` không có `event_id`) phụ thuộc khả năng khớp `q` của `GET /api/event/v1/events`.

**Việc phải làm thêm:**

- Chạy đánh giá so sánh Trước vs. Sau AI-19 trên Gemini thật và lưu kết quả vào `docs/test-reports/ai-chat-v2-eval.md`.
- Cập nhật `services/ai/openapi.json` và `apps/web/src/lib/api/generated/ai.d.ts`.
