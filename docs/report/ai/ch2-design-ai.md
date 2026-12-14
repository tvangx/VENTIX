# CHƯƠNG 2: PHÂN TÍCH VÀ THIẾT KẾ HỆ THỐNG (PHẦN TRÍ TUỆ NHÂN TẠO)

> _Ghi chú phạm vi tích hợp: Tài liệu này chứa phần phân tích yêu cầu, đặc tả ca sử dụng, biểu đồ tuần tự, thiết kế cơ sở dữ liệu và kiến trúc của phân hệ Trí tuệ nhân tạo dùng để ghép vào Chương 2 của quyển đồ án chung._

---

### 2.1. Xác định tác nhân và yêu cầu của phân hệ Trí tuệ nhân tạo

#### 2.1.1. Các tác nhân tương tác với phân hệ Trí tuệ nhân tạo

Phân hệ Trí tuệ nhân tạo phục vụ bốn nhóm tác nhân của nền tảng Ventix. Bảng 2.1 mô tả vai trò và phạm vi truy cập của từng nhóm tác nhân.

**Bảng 2.1.** Các tác nhân tương tác với phân hệ Trí tuệ nhân tạo

| STT | Tác nhân                  | Phạm vi tương tác với phân hệ AI                                                                                                                                                                                     | Yêu cầu xác thực                                                              |
| --- | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| 1   | Khách vãng lai            | Xem gợi ý sự kiện tương tự, sự kiện thịnh hành, vật phẩm liên quan, lọc theo 8 thể loại, tìm kiếm ngôn ngữ tự nhiên; ghi nhận lượt xem/nhấp bằng mã ẩn danh; hỏi trợ lý về chính sách công khai và thông tin sự kiện | Không cần đăng nhập (không dùng được gợi ý cá nhân và công cụ tra cứu đơn/vé) |
| 2   | Người dùng (`USER`)       | Sử dụng mọi chức năng của khách vãng lai; nhận gợi ý cá nhân hóa "Dành cho bạn" kèm lý do; tra cứu vé và đơn hàng của chính mình qua trợ lý; gửi phản hồi hài lòng/không hài lòng (👍/👎) trên phiên của mình        | Bắt buộc JWT hợp lệ cho gợi ý cá nhân và công cụ tra cứu đơn/vé               |
| 3   | Ban tổ chức (`ORGANIZER`) | Sử dụng công cụ tạo bản nháp mô tả sự kiện bằng AI theo tên, địa điểm và yêu cầu prompt tự do (tối đa 1.000 ký tự, kèm 4 mẫu gợi ý nhanh)                                                                            | Bắt buộc JWT vai trò `ORGANIZER` (hoặc `ADMIN`) kèm token tổ chức (tenant)    |
| 4   | Quản trị viên (`ADMIN`)   | Quản lý danh mục tài liệu kho tri thức (xem, thêm, cập nhật, lưu trữ, lập lại chỉ mục vector) và theo dõi bảng điều khiển chất lượng vận hành AI                                                                     | Bắt buộc JWT vai trò `ADMIN`                                                  |

Các thuật ngữ thống nhất dùng xuyên suốt trong chương này tuân theo bảng thuật ngữ chung của đồ án (`docs/terms.md`).

#### 2.1.2. Yêu cầu chức năng

Phân hệ Trí tuệ nhân tạo đáp ứng bốn nhóm yêu cầu chức năng chính:

- **Khám phá và gợi ý (UC-06):**
  - Đồng bộ tự động sự kiện, vật phẩm và lượt mua xác nhận từ các dịch vụ nghiệp vụ; ghi nhận lượt xem và nhấp từ trình duyệt (chống ghi trùng trong 30 phút cho cùng người dùng, đối tượng và loại tương tác).
  - Cung cấp gợi ý sự kiện tương tự, sự kiện thịnh hành suy giảm theo thời gian, vật phẩm liên quan (ưu tiên hàng còn tồn kho), gợi ý cá nhân hóa kèm lý do giải thích và bộ lọc 8 thể loại.
  - Hỗ trợ tìm kiếm sự kiện bằng tiếng Việt tự nhiên (chuyển câu truy vấn thành bộ lọc từ khóa, thể loại, khoảng ngày và khoảng giá; hạ cấp về tìm từ khóa khi LLM lỗi hoặc đầu ra không hợp lệ).
- **Trợ lý hỏi đáp tăng cường truy xuất (UC-16):**
  - Tiếp nhận câu hỏi tự nhiên bằng tiếng Việt (cả có dấu và không dấu), hỗ trợ hội thoại nhiều lượt và nhận ngữ cảnh sự kiện đang xem.
  - Truy xuất lai từ kho tri thức nội bộ đáng tin cậy, kiểm ngưỡng tin cậy, sinh câu trả lời kèm mã trích nguồn và hậu kiểm chống bịa nguồn, chống bịa số liệu.
  - Trả lời thông tin sự kiện thời gian thực từ API danh mục công khai (giờ diễn, địa điểm, sức chứa, hạng vé, giá và vật phẩm) mà không trộn mô tả sự kiện vào kho tri thức đáng tin cậy.
  - Xử lý câu hỏi tra cứu vé và đơn hàng cá nhân bằng công cụ chỉ đọc (yêu cầu đăng nhập nếu là khách), lưu lịch sử đã che dữ liệu cá nhân và thu nhận phản hồi 👍/👎.
- **Hỗ trợ ban tổ chức (phần mở rộng mỏng):**
  - Sinh bản nháp mô tả sự kiện từ tên, địa điểm và yêu cầu/ý tưởng tự do (`prompt`, tối đa 1.000 ký tự, kèm 4 mẫu gợi ý nhanh); áp dụng che PII, chặn chèn chỉ dẫn, ngăn AI tự bịa con số ngoài dữ liệu ban tổ chức cung cấp và không tự ghi đè nội dung có sẵn trên giao diện.
- **Quản trị kho tri thức và vận hành:**
  - Cung cấp bộ API quản trị vòng đời tài liệu kho tri thức và lập lại chỉ mục vector.
  - Xuất chỉ số vận hành (độ trễ, lưu lượng token, tỷ lệ từ chối, tỷ lệ hạ cấp, phản hồi người dùng) cho hệ thống giám sát.

#### 2.1.3. Yêu cầu phi chức năng

Đặc thù của nền tảng bán vé flash sale và điều khoản sử dụng dịch vụ LLM bậc miễn phí đặt ra các ràng buộc phi chức năng chặt chẽ. Bảng 2.2 tóm tắt năm nhóm yêu cầu phi chức năng của phân hệ AI.

**Bảng 2.2.** Yêu cầu phi chức năng của phân hệ Trí tuệ nhân tạo

| Nhóm yêu cầu                        | Yêu cầu cụ thể                                                                                        | Cơ chế thiết kế đáp ứng                                                                                                                                                                                                                                  |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cô lập tải và sẵn sàng              | Lỗi hoặc độ trễ từ AI không được chặn luồng đặt vé, thanh toán hay làm tràn bộ nhớ cụm lõi            | Tách dịch vụ và cụm cơ sở dữ liệu `postgres-ai` riêng; không dùng cụm Redis chung; bật công tắc `AI_ENABLED` (trả `503 AI_DEGRADED` kèm `Retry-After` 60 giây khi tắt); giao diện đặt thời gian chờ khoảng 1 giây và ẩn khung gợi ý khi lỗi              |
| Chịu lỗi nhà cung cấp LLM           | Không trả lỗi máy chủ 500 khi Gemini API chậm, hết hạn mức hoặc gián đoạn                             | Thời gian chờ LLM 8 giây, thử lại tối đa 1 lần có giãn cách ngẫu nhiên; bộ ngắt mạch mở 30 giây sau 5 lỗi liên tiếp; trần 200.000 token/ngày (UTC); hạ cấp êm sang `RETRIEVAL_ONLY` (HTTP 200), chỉ `tsvector`, tìm từ khóa hoặc bản mẫu cố định         |
| Bảo mật và phân quyền               | Ngăn truy cập chéo dữ liệu cá nhân (IDOR), ngăn leo thang đặc quyền và ngăn khai thác chỉ dẫn độc hại | Xác thực JWT tại dịch vụ; công cụ cá nhân gọi dịch vụ lõi bằng chính JWT của người gọi, không dùng khóa nội bộ; không cấp quyền tự gọi công cụ cho LLM; chặn sớm câu chèn chỉ dẫn và bọc dữ liệu bằng thẻ đã vô hiệu hóa `<` `>`                         |
| Quyền riêng tư dữ liệu              | Tuân thủ điều khoản bậc miễn phí của nhà cung cấp LLM, không gửi thông tin định danh cá nhân ra ngoài | Che PII (email, SĐT, CCCD/CMND, hộ chiếu, họ tên sau cụm dẫn) trước khi truy xuất, gọi LLM, ghi DB và ghi log; kết quả vé/đơn hiển thị theo mẫu cố định, không vào LLM; lịch sử chat tự xóa sau 30 ngày; giao diện thông báo gửi nội dung tới bên thứ ba |
| Chống lạm dụng và kiểm soát chi phí | Hạn chế gửi yêu cầu hàng loạt làm cạn hạn mức LLM hoặc bơm điểm thịnh hành giả                        | Kong giới hạn 20 lượt/phút/IP cho chat, tìm kiếm tự nhiên và trợ lý ban tổ chức; 60 lượt/phút/IP cho ghi nhận tương tác; giới hạn nội bộ 10 lượt/phút/người cho công cụ cá nhân và 5 lượt/phút/người cho trợ lý ban tổ chức                              |

---

### 2.2. Đặc tả ca sử dụng phân hệ Trí tuệ nhân tạo

Biểu đồ ca sử dụng tổng quát cho hai ca sử dụng cốt lõi (UC-06, UC-16) cùng nhóm hỗ trợ ban tổ chức được minh họa ở Hình 2.1.

![](images/fig-2-1-uc-ai.png){width=15cm}

**Hình 2.1.** Biểu đồ ca sử dụng phân hệ Trí tuệ nhân tạo (UC-06, UC-16 và hỗ trợ ban tổ chức).

Như trình bày ở Hình 2.1, các chức năng khám phá công khai và hỏi đáp chính sách mở cho cả khách vãng lai lẫn người dùng đã đăng nhập. Ngược lại, các chức năng gắn với lịch sử riêng, dữ liệu đơn hàng/vé hoặc công cụ soạn thảo của ban tổ chức (`Nhận gợi ý cá nhân hóa`, `Tra cứu vé và đơn hàng cá nhân`, `Hỗ trợ ban tổ chức`, `Quản lý kho tri thức`) yêu cầu xác thực đúng vai trò. Bảng 2.3 và Bảng 2.4 đặc tả chi tiết hai ca sử dụng cốt lõi UC-06 và UC-16.

**Bảng 2.3.** Đặc tả ca sử dụng UC-06 — Tìm kiếm, khám phá và nhận gợi ý sự kiện/vật phẩm

| Thuộc tính           | Nội dung                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mã và tên ca sử dụng | UC-06: Tìm kiếm, khám phá và nhận gợi ý sự kiện/vật phẩm                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Tác nhân             | Khách vãng lai, Người dùng (`USER`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Mục tiêu             | Giúp người dùng nhanh chóng phát hiện sự kiện và vật phẩm phù hợp thông qua bộ lọc, tìm kiếm ngôn ngữ tự nhiên và hệ gợi ý lai                                                                                                                                                                                                                                                                                                                                                                             |
| Tiền điều kiện       | Có sự kiện đã phê duyệt và công khai; dịch vụ AI đã đồng bộ danh mục vào `ai_db`                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Hậu điều kiện        | Người dùng xem được danh sách tìm kiếm hoặc gợi ý phù hợp; hành vi xem/nhấp được ghi nhận ẩn danh hoặc theo tài khoản                                                                                                                                                                                                                                                                                                                                                                                      |
| Luồng chính          | 1. Người dùng truy cập trang chủ, trang khám phá hoặc trang chi tiết sự kiện.<br>2. Người dùng nhập câu tìm kiếm tự nhiên hoặc chọn thể loại.<br>3. Với tìm kiếm tự nhiên, hệ thống tách câu thành bộ lọc có cấu trúc, kiểm tra hợp lệ và truy vấn danh mục sự kiện.<br>4. Hệ thống trả danh sách sự kiện tương tự, thịnh hành, gợi ý cá nhân hóa (nếu đã đăng nhập) hoặc vật phẩm liên quan từ dữ liệu tính sẵn.<br>5. Khi người dùng mở sự kiện hoặc bấm gợi ý, trình duyệt gửi tín hiệu `VIEW`/`CLICK`. |
| Luồng thay thế       | - **A1 (Không có kết quả):** Đề xuất sự kiện thịnh hành hoặc sắp diễn ra.<br>- **A2 (Khách chưa đăng nhập):** Vẫn dùng được tìm kiếm và gợi ý công khai; không gọi API gợi ý cá nhân hóa.<br>- **A3 (Thiếu dữ liệu tương tác — khởi đầu lạnh):** Lùi theo chuỗi nội dung/thể loại ưa thích → thịnh hành → sắp diễn ra.                                                                                                                                                                                     |
| Ngoại lệ             | - **E1 (LLM lỗi hoặc trả bộ lọc không hợp lệ ở tìm kiếm tự nhiên):** Tự động chuyển sang chế độ tìm từ khóa theo luật thể loại (`mode = KEYWORD`).<br>- **E2 (`AI_ENABLED = false` hoặc hết thời gian chờ ở giao diện):** Giao diện ẩn khung gợi ý, giữ nguyên danh mục và luồng đặt vé.                                                                                                                                                                                                                   |
| Quy tắc nghiệp vụ    | Chỉ gợi ý sự kiện đang công khai, chưa hủy, chưa bắt đầu và chưa hết đợt bán cuối; vật phẩm còn tồn kho xếp trước. _(Hạn chế đã ghi nhận: hợp đồng sự kiện và API công khai hiện chưa cung cấp tín hiệu sự kiện hết vé.)_                                                                                                                                                                                                                                                                                  |

**Bảng 2.4.** Đặc tả ca sử dụng UC-16 — Hỏi đáp với trợ lý hỏi đáp RAG

| Thuộc tính           | Nội dung                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Mã và tên ca sử dụng | UC-16: Hỏi đáp với trợ lý hỏi đáp RAG                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Tác nhân             | Khách vãng lai, Người dùng (`USER`), Quản trị viên (`ADMIN`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Mục tiêu             | Cho phép đặt câu hỏi bằng tiếng Việt tự nhiên để tra cứu quy định nền tảng, thông tin sự kiện thời gian thực và trạng thái vé/đơn hàng cá nhân                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Tiền điều kiện       | Người dùng mở khung trợ lý trên website; kho tri thức đã được nạp và lập chỉ mục                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Hậu điều kiện        | Người dùng nhận câu trả lời kèm nguồn/liên kết liên quan hoặc nhận hướng dẫn liên hệ hỗ trợ khi thiếu căn cứ; lịch sử sạch (đã che PII) được lưu 30 ngày                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Luồng chính          | 1. Người dùng mở khung trợ lý và nhập câu hỏi (kèm `session_id` và `event_id` nếu đang ở trang sự kiện).<br>2. Hệ thống lọc ký tự điều khiển, che PII và kiểm tra mẫu tấn công chèn chỉ dẫn.<br>3. Hệ thống phân tích ý định hai tầng (luật tầng 1 và bộ định tuyến/viết lại câu hỏi tầng 2 khi đủ điều kiện).<br>4. Với nhánh FAQ, hệ thống truy xuất lai 5 phân đoạn từ kho tri thức, kiểm ngưỡng tin cậy, gọi LLM sinh câu trả lời kèm trích nguồn và hậu kiểm.<br>5. Với nhánh thông tin sự kiện, hệ thống đọc API danh mục công khai và tổng hợp câu trả lời có hậu kiểm số liệu.<br>6. Hệ thống trả lời kèm nguồn/liên kết, lưu lịch sử đã che PII và cho phép người dùng chấm phản hồi 👍/👎. |
| Luồng thay thế       | - **A1 (Ngoài phạm vi):** Trả lời từ chối (`REFUSED`) kèm đường dẫn hỗ trợ.<br>- **A2 (Độ tin cậy truy xuất dưới ngưỡng):** Từ chối trả lời và chuyển hướng tới bộ phận hỗ trợ.<br>- **A3 (Hỏi vé/đơn hàng cá nhân):** Khách nhận yêu cầu đăng nhập; người dùng đã đăng nhập được trả kết quả mẫu cố định từ công cụ chỉ đọc bằng JWT của chính mình.<br>- **A4 (Dịch vụ AI không phản hồi):** Giao diện hiển thị danh sách FAQ phổ biến dự phòng và thông báo thử lại sau.                                                                                                                                                                                                                          |
| Ngoại lệ             | - **E1 (Phát hiện chèn chỉ dẫn):** Từ chối ngay (`INJECTION_SUSPECTED`), không truy xuất và không gọi LLM.<br>- **E2 (LLM lỗi, quá 8 giây, mở ngắt mạch, hết ngân sách hoặc trượt hậu kiểm):** Hạ cấp về chế độ chỉ truy xuất (`RETRIEVAL_ONLY`, HTTP 200) kèm đoạn nguồn hoặc bảng thông tin sự kiện cấu trúc.<br>- **E3 (Vượt tần suất 10 lượt/phút ở công cụ cá nhân):** Trả thông báo giới hạn tần suất (`TOOL_RATE_LIMITED`).                                                                                                                                                                                                                                                                   |
| Quy tắc nghiệp vụ    | Kho tri thức chỉ gồm tài liệu nội bộ đáng tin cậy (`trusted = true`); không cung cấp vé/đơn nếu chưa xác thực; không đưa kết quả cá nhân vào LLM; câu trả lời không được mâu thuẫn với chính sách đã duyệt.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

---

### 2.3. Phân tích các thực thể dữ liệu của phân hệ Trí tuệ nhân tạo

Để tách biệt hoàn toàn với cơ sở dữ liệu của 9 dịch vụ nghiệp vụ lõi (nguyên tắc mỗi dịch vụ một cơ sở dữ liệu), phân hệ AI quản lý các thực thể cục bộ và chỉ tham chiếu thực thể bên ngoài thông qua mã định danh UUID (không tạo khóa ngoại chéo cơ sở dữ liệu):

- **Nhóm danh mục và gợi ý:** `categories` (8 thể loại nhạc/sự kiện ánh xạ từ Wikidata P136), `items` (bản sao chỉ đọc của sự kiện và vật phẩm kèm vector 768 chiều và cột `tsvector`), `interactions` (lượt xem, nhấp và mua xác nhận) và `item_neighbors` (tốp 20 hàng xóm tính sẵn kèm điểm thành phần).
- **Nhóm kho tri thức và hội thoại RAG:** `faq_documents` (tài liệu chính sách và FAQ kèm cờ `trusted` và trạng thái `ACTIVE`/`ARCHIVED`), `faq_chunks` (các phân đoạn văn bản kèm vector 768 chiều và `tsvector`), `chat_sessions` (phiên hội thoại kèm hạn lưu 30 ngày) và `chat_messages` (tin nhắn đã che PII, lưu vết ý định, danh sách đoạn truy xuất, đoạn trích dẫn, chế độ trả lời và phản hồi 👍/👎).
- **Nhóm vận hành, đánh giá và đồng bộ sự kiện:** `llm_usage` (nhật ký token, độ trễ và trạng thái mọi lượt gọi LLM/nhúng dùng tính trần ngân sách ngày), `eval_cases` (bộ câu hỏi đánh giá RAG), `processed_events` (bảng Inbox đảm bảo xử lý sự kiện Kafka đúng một lần) và `outbox_events` (bảng Outbox chuẩn hóa theo mẫu dịch vụ chung).

Các quan hệ chính giữa những thực thể này gồm: một thể loại gắn với nhiều `items`; một `item` có nhiều `interactions` và liên kết nhiều–nhiều với chính bảng `items` thông qua `item_neighbors`; một `faq_documents` sở hữu nhiều `faq_chunks` theo thứ tự `ord` (xóa tài liệu kéo theo xóa phân đoạn); một `chat_sessions` chứa nhiều `chat_messages`.

---

### 2.4. Biểu đồ tuần tự các luồng xử lý cốt lõi

Hai luồng tương tác phức tạp nhất của phân hệ AI — đại diện cho hai trụ cột UC-06 và UC-16 — được mô tả qua Hình 2.2 và Hình 2.3.

#### 2.4.1. Luồng đồng bộ dữ liệu qua Kafka Inbox và gợi ý cá nhân hóa

Hình 2.2 minh họa cách `services/ai` giữ dữ liệu danh mục luôn đồng bộ mà không sửa hợp đồng sự kiện, cùng luồng phục vụ API gợi ý cá nhân hóa `GET /v1/recommendations/me`.

![](images/fig-2-2-seq-ingest-reco.png){width=15.5cm}

**Hình 2.2.** Biểu đồ tuần tự đồng bộ danh mục qua Kafka Inbox và gợi ý cá nhân hóa.

Ở nhánh đồng bộ (Hình 2.2, phần trên), khi nhận sự kiện `EventApproved` hoặc `EventUpdated` từ topic `event.lifecycle`, bộ tiêu thụ mở giao dịch trên `ai_db`, ghi dấu mã thông điệp vào `processed_events` để chống xử lý trùng, gọi REST công khai qua Kong để lấy mô tả, địa điểm và vật phẩm rồi cập nhật `items`. Phiên bản `source_version` cũ hơn bị bỏ qua; sự kiện `EventCancelled` chuyển đối tượng sang trạng thái ẩn vĩnh viễn. Ở nhánh phục vụ (phần dưới), khi người dùng đã đăng nhập mở mục "Dành cho bạn", dịch vụ xác thực JWT, đọc tối đa 20 sự kiện gần nhất trong lịch sử của chính người dùng, nối với bảng `item_neighbors` đã tính sẵn, chọn lý do theo thành phần trội (`SIMILAR_TO` hoặc `ALSO_BOUGHT` khi có từ 3 người mua chung trở lên) và trả kết quả kèm tiêu đề `Cache-Control: private, no-store`.

#### 2.4.2. Luồng hỏi đáp trên trợ lý RAG đa lượt

Hình 2.3 thể hiện trình tự xử lý đầy đủ của yêu cầu `POST /v1/chat`, gồm tiền xử lý an toàn, định tuyến hai tầng và ba nhánh thực thi độc lập.

![](images/fig-2-3-seq-chat-rag.png){width=15.5cm}

**Hình 2.3.** Biểu đồ tuần tự luồng xử lý hỏi đáp trên trợ lý RAG hai tầng.

Như thấy trong Hình 2.3, mọi câu hỏi đều đi qua bước loại bỏ ký tự điều khiển, che PII và kiểm tra mẫu chèn chỉ dẫn trước khi chạm tới bước truy xuất hay LLM. Câu hỏi tra cứu vé/đơn cá nhân khớp tầng 1 được giải quyết trực tiếp bằng công cụ chỉ đọc (0 token LLM). Với phiên có lịch sử, có mã sự kiện hoặc câu hỏi mơ hồ cần nối ngữ cảnh, bộ định tuyến tầng 2 mới được kích hoạt để phân loại và viết lại câu hỏi độc lập. Bất kỳ lỗi nào từ lớp LLM (quá thời gian chờ 8 giây, hết ngân sách, mở ngắt mạch hoặc trượt hậu kiểm số/trích nguồn) đều chuyển sang đường hạ cấp `RETRIEVAL_ONLY` thay vì trả lỗi cho người dùng.

---

### 2.5. Thiết kế cơ sở dữ liệu `ai_db`

Cơ sở dữ liệu `ai_db` chạy trên container `postgres-ai` riêng sử dụng PostgreSQL 16 tích hợp phần mở rộng `pgvector`. Schema được quản lý bằng Prisma nhưng các tệp migration SQL được chỉnh tay để bổ sung kiểu cột `vector(768)`, cột `tsvector` sinh tự động (`GENERATED ALWAYS AS ... STORED`), chỉ mục HNSW/GIN và các ràng buộc kiểm tra toàn vẹn ở mức cơ sở dữ liệu. Bảng 2.5 tổng hợp chức năng và cơ chế bảo vệ của cả 12 bảng.

**Bảng 2.5.** Danh mục 12 bảng trong cơ sở dữ liệu `ai_db`

| STT | Tên bảng           | Chức năng chính                                                                               | Chỉ mục và ràng buộc nổi bật                                                                                                                                                                        |
| --- | ------------------ | --------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `categories`       | Lưu 8 thể loại (slug, tên, danh sách QID Wikidata P136 và từ khóa)                            | `UNIQUE (slug)`; `CHECK` định dạng slug                                                                                                                                                             |
| 2   | `items`            | Lưu bản sao sự kiện (`EVENT`) và vật phẩm (`MERCH`) kèm vector 768 chiều và `tsv`             | `UNIQUE (item_type, ref_id)`; chỉ mục HNSW (`vector_cosine_ops`) trên `embedding`; chỉ mục GIN trên `tsv`; `CHECK ((embedding IS NULL) = (embedding_model IS NULL))` chống trộn vector khác mô hình |
| 3   | `interactions`     | Lưu lượt `VIEW`, `CLICK` từ trình duyệt và `PURCHASE` từ Kafka                                | Chỉ mục duy nhất từng phần `UNIQUE (order_id, item_id) WHERE kind = 'PURCHASE'` chặn trùng lượt mua; `CHECK` bắt buộc có `user_id` hoặc `anonymous_id` hợp lệ                                       |
| 4   | `item_neighbors`   | Lưu tối đa 20 hàng xóm tính sẵn cho mỗi đối tượng kèm điểm thành phần và `algo_version`       | `PK (item_id, neighbor_id)`; `CHECK (item_id <> neighbor_id)`; chỉ mục `(item_id, score DESC)`                                                                                                      |
| 5   | `faq_documents`    | Lưu tài liệu chính sách và FAQ nguồn của kho tri thức                                         | Cờ `trusted` mặc định `false` (chỉ tài liệu nội bộ đã duyệt mới đặt `true`); `CHECK (status IN ('ACTIVE', 'ARCHIVED'))`                                                                             |
| 6   | `faq_chunks`       | Lưu các phân đoạn tài liệu kèm `embedding vector(768)` và `tsv`                               | `UNIQUE (document_id, ord)`; chỉ mục HNSW (`vector_cosine_ops`) và GIN (`tsv`); `CHECK` đồng bộ `embedding` và `embedding_model`                                                                    |
| 7   | `chat_sessions`    | Quản lý phiên hội thoại của khách hoặc người dùng đã đăng nhập                                | Cột `expires_at` mặc định `now() + 30 days`; chỉ mục trên `user_id` và `expires_at`                                                                                                                 |
| 8   | `chat_messages`    | Lưu lịch sử hội thoại đã che PII, vết truy xuất/trích nguồn, chế độ trả lời và phản hồi 👍/👎 | `CHECK (cited_chunk_ids <@ retrieved_chunk_ids)` ép ở tầng DB mọi mã trích dẫn phải thuộc tập đã truy xuất; `CHECK` hợp lệ cho `answer_mode` và `feedback (-1, 1)`                                  |
| 9   | `eval_cases`       | Lưu bộ ca kiểm thử đánh giá RAG (phân loại `IN_SCOPE`, `OUT_OF_SCOPE`, `INJECTION`)           | `CHECK` miền giá trị `category`; chỉ mục theo `suite`                                                                                                                                               |
| 10  | `llm_usage`        | Ghi nhật ký token vào/ra, độ trễ và trạng thái của mọi lượt gọi LLM và nhúng                  | `CHECK` trạng thái (`OK`, `ERROR`, `TIMEOUT`, `REJECTED`) và số không âm; chỉ mục `created_at` tính trần ngân sách ngày                                                                             |
| 11  | `outbox_events`    | Hàng đợi Outbox phát sự kiện chuẩn hóa theo kiến trúc dùng chung                              | Chỉ mục từng phần `WHERE published_at IS NULL`                                                                                                                                                      |
| 12  | `processed_events` | Bảng Inbox chống xử lý lặp thông điệp Kafka                                                   | `PK (message_id, consumer)` ghi cùng giao dịch với xử lý nghiệp vụ                                                                                                                                  |

Lược đồ thực thể liên kết đầy đủ của `ai_db` được trình bày trong Hình 2.4.

![](images/fig-2-4-ai-erd.png){width=15.5cm}

**Hình 2.4.** Lược đồ cơ sở dữ liệu của `ai_db` trên `postgres-ai`.

Một điểm thiết kế đáng chú ý trên Hình 2.4 và Bảng 2.5 là lớp phòng thủ kép ở tầng cơ sở dữ liệu: bên cạnh kiểm tra ở mã ứng dụng, chính PostgreSQL trực tiếp chặn việc lưu nhầm vector không ghi tên mô hình (`embedding_model`), chặn ghi trùng lượt mua theo cặp `(order_id, item_id)` và chặn lưu câu trả lời có trích nguồn nằm ngoài danh sách phân đoạn đã truy xuất (`cited_chunk_ids <@ retrieved_chunk_ids`).

---

### 2.6.2. Kiến trúc phân hệ dịch vụ Trí tuệ nhân tạo

#### a. Sơ đồ kiến trúc tổng thể phân hệ AI

Trong kiến trúc vi dịch vụ của Ventix, phân hệ AI được triển khai tại dịch vụ `services/ai` (cổng phát triển `3010`, tiếp xúc bên ngoài qua tuyến `/api/ai` của Kong Gateway). Hình 2.5 mô tả cấu trúc bên trong của `services/ai` cùng các kết nối đồng bộ và bất đồng bộ tới các thành phần khác trong hệ thống.

![](images/fig-2-5-ai-architecture.png){width=15.5cm}

**Hình 2.5.** Sơ đồ kiến trúc phân hệ dịch vụ Trí tuệ nhân tạo trong hệ thống Ventix.

#### b. Các thành phần chính và chức năng

Dựa trên Hình 2.5, `services/ai` được tổ chức theo kiến trúc mô-đun chia thành bốn nhóm khối rõ rệt:

- **Nhóm nền tảng dùng chung (`ai-core`, `llm`, `embedding`, `guardrail`, `ingest`, `status`):**
  - `AiSwitch`: middleware kiểm tra công tắc `AI_ENABLED`; khi tắt, mọi tuyến `/v1/*` trả `503 AI_DEGRADED` kèm `Retry-After`, trong khi `/health/*` và `/metrics` vẫn hoạt động bình thường.
  - `LlmClient`, `ResilientExecutor` và `BudgetLedger`: bao bọc nhà cung cấp `GeminiLlmProvider` (hoặc `MockLlmProvider` cho test/CI), che PII trước khi gọi, kiểm trần 200.000 token/ngày dùng chung cho cả LLM và nhúng, áp dụng bộ ngắt mạch, thời gian chờ 8 giây, thử lại có giãn cách và ghi `llm_usage`. Hợp đồng `LlmClient` không hỗ trợ truyền tham số `tools`.
  - `Embedder`: sinh vector 768 chiều bằng `gemini-embedding-2` (hoặc tra bảng fixture theo mã băm SHA-256 trong CI), coi sai số chiều là lỗi hợp đồng.
  - `Guardrail`: gồm bộ che PII (chuẩn hóa NFKC, quy hoạch động trên cụm chữ số kèm ngoại lệ tiền tệ), bộ chặn chèn chỉ dẫn tiếng Việt/Anh, hàm vô hiệu hóa ký tự `<` `>` và bộ hậu kiểm trích nguồn `[Sx]`.
  - `IngestService`: hai bộ tiêu thụ Kafka Inbox (`ai-event-lifecycle` và `ai-booking-orders`) có cơ chế thử lại tối đa 8 lần và chuyển thông điệp lỗi sang hàng đợi thư chết (`<topic>.dlq`).
- **Nhóm Trụ cột 1 — Khám phá, gợi ý và tìm kiếm (`recommend`, `interactions`, `search`):**
  - `RecommendJob` và `RecommendService`: chạy nền tính sẵn `item_neighbors` với khóa tư vấn PostgreSQL (advisory lock) tránh chạy chồng nhiều tiến trình, phân loại 8 thể loại và phục vụ các tuyến `/similar`, `/trending`, `/merch`, `/me`, `/categories`.
  - `InteractionsService`: tiếp nhận tín hiệu `VIEW`/`CLICK` kèm chống ghi trùng trong 30 phút bằng khóa tư vấn theo giao dịch.
  - `SearchService`: dùng LLM (`temperature = 0`) tách câu tự nhiên thành JSON bộ lọc, kiểm bằng `zod.strict()` và hậu kiểm chuỗi con, lỗi thì hạ cấp về chế độ tìm từ khóa (`KEYWORD`).
- **Nhóm Trụ cột 2 — Kho tri thức và Trợ lý RAG (`kb`, `chat`):**
  - `KbIndexer` và `KbRetriever`: nạp và phân đoạn tài liệu, chạy song song tìm kiếm `pgvector` HNSW và `tsvector` GIN rồi hợp nhất bằng RRF (`k = 60`), tự hạ cấp về `lexical` khi `Embedder` lỗi.
  - `ChatService`, `ChatRouter` và `PersonalToolRunner`: điều phối luồng hỏi đáp 9 bước, hội thoại nhiều lượt (4 cặp lịch sử sạch), nhánh đọc sự kiện công khai (tách thẻ `<event_facts>` và `<event_description>` chống chèn chỉ dẫn gián tiếp), danh sách trắng 2 công cụ cá nhân bằng JWT và ghi nhận phản hồi 👍/👎.
- **Nhóm mở rộng cho Ban tổ chức và Quan sát (`organizer`, `metrics`):**
  - `OrganizerAiService`: cung cấp bản nháp mô tả sự kiện từ tên, địa điểm và yêu cầu prompt tự do của ban tổ chức (áp dụng che PII, chặn chèn chỉ dẫn trước khi gọi LLM, lọc thẻ XML rò rỉ và hậu kiểm con số ngoài dữ liệu đầu vào).
  - Lớp giám sát xuất các chỉ số Prometheus (`ai_provider_calls_total`, `ai_provider_tokens_total`, `ai_chat_answers_total`, `ai_kb_search_total`, `ai_pii_masked_total`, `ai_search_parse_total`...) phục vụ bảng điều khiển Grafana 16 biểu đồ.

#### c. Định tuyến và bảo vệ lưu lượng qua Kong Gateway

Mọi yêu cầu từ giao diện web đều đi qua Kong Gateway trước khi tới `services/ai`. Bảng 2.6 liệt kê cấu hình các tuyến và ngưỡng giới hạn tần suất nhằm bảo vệ hạn mức Gemini bậc miễn phí và ngăn chặn thao túng điểm thịnh hành.

**Bảng 2.6.** Cấu hình định tuyến và giới hạn tần suất của phân hệ AI trên Kong Gateway

| Tên tuyến trên Kong | Đường dẫn áp dụng          | Giới hạn tần suất / Chính sách | Mục đích bảo vệ                                                |
| ------------------- | -------------------------- | ------------------------------ | -------------------------------------------------------------- |
| `block-ai-docs`     | `/api/ai/docs*`            | Chặn truy cập (trả 404)        | Không công khai tài liệu Swagger nội bộ ra bên ngoài           |
| `ai-chat`           | `/api/ai/v1/chat*`         | 20 lượt / phút / IP            | Bảo vệ hạn mức LLM bậc miễn phí cho hỏi đáp và phản hồi        |
| `ai-search`         | `/api/ai/v1/search*`       | 20 lượt / phút / IP            | Bảo vệ hạn mức LLM cho tìm kiếm ngôn ngữ tự nhiên              |
| `ai-organizer`      | `/api/ai/v1/organizer*`    | 20 lượt / phút / IP            | Bảo vệ hạn mức LLM cho công cụ gợi ý bản nháp mô tả sự kiện    |
| `ai-interactions`   | `/api/ai/v1/interactions*` | 60 lượt / phút / IP            | Hạn chế hành vi đổi mã ẩn danh liên tục để bơm điểm thịnh hành |
| `ai` (tuyến chung)  | `/api/ai/*` còn lại        | Theo plugin công khai chung    | Phục vụ gợi ý đọc từ bảng tính sẵn, thể loại và trạng thái AI  |

---

### 2.7. Kết luận chương 2 (phần Trí tuệ nhân tạo)

Chương 2 đã hoàn thiện bước phân tích và thiết kế chi tiết cho phân hệ Trí tuệ nhân tạo của Ventix. Bốn nhóm tác nhân, hệ thống yêu cầu chức năng và năm nhóm yêu cầu phi chức năng (trọng tâm là cô lập tải flash sale, chịu lỗi LLM và bảo vệ dữ liệu cá nhân) đã được cụ thể hóa thành đặc tả và biểu đồ ca sử dụng UC-06, UC-16 cùng hai biểu đồ tuần tự cốt lõi. Về thiết kế, cơ sở dữ liệu `ai_db` với 12 bảng trên cụm `postgres-ai` riêng kết hợp `pgvector` HNSW, `tsvector` GIN và các ràng buộc toàn vẹn ngay tại tầng cơ sở dữ liệu, cùng kiến trúc mô-đun của `services/ai` đi qua Kong Gateway, tạo nền tảng trực tiếp cho quá trình cài đặt chi tiết được trình bày trong Chương 3.
