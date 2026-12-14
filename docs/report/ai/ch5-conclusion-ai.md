# PHẦN KẾT LUẬN (PHẦN TRÍ TUỆ NHÂN TẠO)

> _Ghi chú phạm vi tích hợp: Tài liệu này tóm tắt kết quả đạt được, hạn chế và hướng phát triển của phân hệ Trí tuệ nhân tạo để ghép vào Phần Kết luận của quyển đồ án chung._

### 1. Tóm tắt kết quả đã đạt được (phần Trí tuệ nhân tạo)

Thay vì tích hợp rời rạc nhiều tính năng mang tính trình diễn, đồ án đã xây dựng hoàn chỉnh một **nền tảng truy xuất thông tin và xếp hạng dùng chung** (`services/ai`) tích hợp sâu vào nền tảng bán vé sự kiện Ventix mà không làm ảnh hưởng đến kiến trúc lõi chịu tải flash sale. Ba nhóm kết quả chính đã hoàn thành gồm:

- **Hoàn thiện trọn vẹn hai trụ cột AI cùng phần mở rộng hỗ trợ ban tổ chức:** Triển khai 16 điểm cuối nghiệp vụ phục vụ Trụ cột 1 (hệ gợi ý lai tương tự, thịnh hành bán rã 72 giờ, vật phẩm liên quan, "Dành cho bạn" kèm lý do minh bạch, suy luận 8 thể loại và tìm kiếm sự kiện bằng tiếng Việt tự nhiên), Trụ cột 2 (trợ lý hỏi đáp RAG truy xuất lai `pgvector` HNSW + `tsvector` GIN gộp RRF trên kho tri thức 24 tài liệu, định tuyến ý định lai hai tầng hỗ trợ hội thoại nhiều lượt, đọc thông tin sự kiện thời gian thực qua API danh mục công khai và công cụ chỉ đọc tra cứu vé/đơn bằng JWT), cùng công cụ hỗ trợ ban tổ chức sinh bản nháp mô tả sự kiện từ prompt tự do có che PII, chống chèn chỉ dẫn và hậu kiểm số liệu.
- **Có bằng chứng đánh giá định lượng trên nhiều bộ thực nghiệm và kiểm soát hồi quy CI:** Hệ gợi ý lai vượt các phương pháp nền trên cả dữ liệu tổng hợp (`HR@10 = 17,60%` ở bộ mặc định, `22,80%` theo lưới) lẫn dữ liệu giao dịch thật UCI Online Retail II (`17,47%` mặc định, `20,83%` theo lưới); trợ lý RAG đạt `100,0%` trích đúng phân đoạn chuẩn ở nhóm trả lời LLM, độ trung thực `1,94 / 2,00` trên 50 câu đã duyệt (`0` câu ảo giác) và giải quyết tốt hội thoại nhiều lượt cùng ngữ cảnh sự kiện; tìm kiếm ngôn ngữ tự nhiên đạt `90,0%` khớp toàn bộ so với `6,7%` của tìm từ khóa; quy trình CI tích hợp cổng `eval:ci` với 134 vector fixture Gemini cùng toàn bộ 366 kiểm thử đơn vị và 63 kiểm thử tích hợp Testcontainers đều đạt.
- **Thiết kế phòng vệ đa lớp cho an toàn, quyền riêng tư và cô lập tải:** Tách riêng cơ sở dữ liệu `postgres-ai` (không dùng chung Redis giữ ghế), áp dụng công tắc suy giảm `AI_ENABLED`, bộ ngắt mạch, trần 200.000 token/ngày, đường hạ cấp an toàn (`RETRIEVAL_ONLY`, chỉ `tsvector`, tìm từ khóa, `TEMPLATE`), che PII ở cửa vào, chặn tấn công chèn chỉ dẫn trực tiếp/gián tiếp và không đưa dữ liệu vé/đơn cá nhân vào LLM bậc miễn phí.

### 2. Hạn chế còn tồn tại

Bốn hạn chế chính đã được nhận diện rõ từ quá trình thực nghiệm:

- Chưa có dữ liệu tương tác và câu hỏi của người dùng thực tế trên miền bán vé sự kiện; số liệu miền vé dựa trên dữ liệu tổng hợp, còn kiểm chứng giao dịch thật dùng tập bán lẻ UCI Online Retail II.
- Phụ thuộc hạn mức và độ trễ đuôi của Gemini API bậc miễn phí vào khung giờ cao điểm buổi tối, khiến tỷ lệ hạ cấp sang `RETRIEVAL_ONLY` tăng khi giữ thời gian chờ 8 giây.
- Cấu hình `tsvector` dạng `'simple'` chưa bỏ dấu tiếng Việt làm hiệu quả RRF thấp hơn nhánh vector thuần ở nhóm câu hỏi gõ không dấu.
- Hệ gợi ý chưa loại được sự kiện đã bán hết vé do thiếu tín hiệu tồn kho vé ở hợp đồng sự kiện; chưa có số đo thực tế tài nguyên RAM/CPU trên máy chủ triển khai (`AI-08`) và tỷ lệ bản mẫu của công cụ ban tổ chức (`AI-15`) trên Gemini thật.

### 3. Hướng phát triển trong tương lai

- **Cải thiện truy xuất tiếng Việt và hiệu chỉnh ngưỡng:** Bổ sung cột `tsvector` chuẩn hóa bỏ dấu tiếng Việt (kết hợp `unaccent`) hoặc dùng RRF có trọng số để khắc phục suy giảm ở câu không dấu; hiệu chỉnh ngưỡng từ chối $(\tau_v, \tau_l)$ và bổ sung phương pháp nền "LLM không truy xuất" trên tập câu hỏi thực tế.
- **Tối ưu gợi ý từ dữ liệu vận hành thật:** Thu thập tín hiệu hiển thị thực tế (_impression_) để đo tỷ lệ nhấp (CTR) chính xác, bổ sung tín hiệu trạng thái hết vé từ dịch vụ sự kiện/đặt chỗ và thử nghiệm A/B bộ trọng số $(\alpha, \beta, \gamma)$ khi dữ liệu đồng mua đủ dày.
- **Nâng cấp năng lực vận hành và triển khai:** Hoàn tất triển khai trên máy chủ sản xuất (`AI-08`), đo `docker stats`, nối thu thập chỉ số Prometheus cho bảng điều khiển Grafana 16 biểu đồ, đánh giá phương án nâng cấp gói trả phí Gemini API hoặc mô hình nhúng cục bộ nếu lưu lượng vượt hạn mức miễn phí.
