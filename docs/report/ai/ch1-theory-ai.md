# CHƯƠNG 1: GIỚI THIỆU VỀ HỆ THỐNG (PHẦN TRÍ TUỆ NHÂN TẠO)

> _Ghi chú phạm vi tích hợp: Tài liệu này chứa các mục thuộc phân hệ Trí tuệ nhân tạo (AI) dùng để ghép vào Chương 1 của quyển đồ án chung._

---

### 1.1.3b. Các bài toán của phân hệ Trí tuệ nhân tạo

Bên cạnh các nghiệp vụ lõi chịu tải flash sale (giữ ghế, thanh toán, phát hành vé, bán lại và soát vé), nền tảng Ventix cần giải quyết ba bài toán hỗ trợ bằng trí tuệ nhân tạo:

- **Bài toán khám phá và gợi ý (UC-06):** Khi danh mục sự kiện và vật phẩm lớn dần, tìm kiếm từ khóa đơn thuần khó giúp người dùng phát hiện các chương trình phù hợp. Hệ thống cần đề xuất sự kiện tương tự, sự kiện thịnh hành và vật phẩm liên quan ưu tiên hàng còn tồn kho. Với người dùng đã đăng nhập, hệ thống cần gợi ý cá nhân hóa kèm lý do minh bạch. Ngoài ra, hệ thống phân loại tự động theo 8 thể loại và hỗ trợ tìm kiếm sự kiện bằng tiếng Việt tự nhiên (có điều kiện ngày, khoảng giá, thể loại và từ khóa).
- **Bài toán trợ lý hỏi đáp tự động (UC-16):** Người mua vé thường đặt nhiều câu hỏi lặp lại về quy định giữ ghế, thanh toán, hoàn tiền, bán lại vé và soát vé. Người dùng cũng cần hỏi thông tin sự kiện đang xem (giờ diễn, địa điểm, sức chứa, hạng vé, vật phẩm) và tra cứu trạng thái vé hoặc đơn hàng cá nhân. Trợ lý phải trả lời bám sát dữ liệu thật, không bịa thông tin, không làm lộ dữ liệu cá nhân và từ chối khi thiếu căn cứ.
- **Bài toán hỗ trợ ban tổ chức (phần mở rộng mỏng):** Hệ thống hỗ trợ sinh bản nháp mô tả sự kiện từ tên, địa điểm và yêu cầu/ý tưởng tự do (`prompt`) do ban tổ chức cung cấp. Ban tổ chức luôn kiểm duyệt trước khi sử dụng; hệ thống che dữ liệu cá nhân, chặn chèn chỉ dẫn và ngăn mô hình tự bịa con số ngoài dữ liệu đầu vào.

---

### 1.1.4b. Phương hướng giải quyết phân hệ Trí tuệ nhân tạo

Nhóm khảo sát nhiều hướng tiếp cận và lựa chọn **một hướng làm sâu**: xây dựng **nền tảng truy xuất thông tin và xếp hạng dùng chung** phục vụ hai trụ cột chính.

1. **Trụ cột 1 — Khám phá và gợi ý (truy xuất không có câu hỏi, UC-06):** Kết hợp hệ gợi ý lai (nội dung, đồng mua, độ thịnh hành), suy luận thể loại và bộ tách bộ lọc tìm kiếm ngôn ngữ tự nhiên.
2. **Trụ cột 2 — Trợ lý hỏi đáp tăng cường truy xuất (truy xuất có câu hỏi, UC-16):** Kết hợp truy xuất lai trên kho tri thức nội bộ, định tuyến ý định lai cho hội thoại nhiều lượt, đọc thông tin sự kiện qua giao diện lập trình ứng dụng (API) danh mục công khai và công cụ chỉ đọc tra cứu đơn/vé cá nhân.

Hai trụ cột dùng chung lớp gọi mô hình ngôn ngữ lớn (Large Language Model — LLM), lớp tạo vector nhúng, lớp bảo vệ (Guardrail), cơ sở dữ liệu vector riêng và khung đánh giá định lượng. Bảng 1.1 tóm tắt các phương án đã cân nhắc và lý do lựa chọn.

**Bảng 1.1.** So sánh các phương án thiết kế đã cân nhắc cho phân hệ Trí tuệ nhân tạo

| Khía cạnh                                 | Phương án không chọn                                                | Phương án Ventix lựa chọn                                                                                              | Lý do lựa chọn                                                                                                                                                 |
| ----------------------------------------- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phương pháp tích hợp LLM                  | Tinh chỉnh mô hình (fine-tuning) hoặc gọi LLM thuần không truy xuất | Sinh câu trả lời có tăng cường truy xuất (RAG) và đọc sự kiện qua API danh mục                                         | Chính sách và giá vé thay đổi thường xuyên. Tinh chỉnh cần tập gán nhãn lớn và GPU, lại dễ lỗi thời; LLM thuần dễ sinh ảo giác                                 |
| Ngôn ngữ triển khai                       | Python / FastAPI                                                    | TypeScript / NestJS                                                                                                    | Tái sử dụng gói hợp đồng sự kiện, thư viện Outbox/Inbox, xác thực JWT và CI sẵn có. Các thuật toán TF-IDF, cosine, đồng mua và RRF đủ gọn để cài đặt trực tiếp |
| Lưu trữ vector và bộ nhớ đệm              | Đổi ảnh PostgreSQL dùng chung hoặc dùng cụm Redis chung             | Container PostgreSQL 16 riêng cài `pgvector`; lưu gợi ý tính sẵn vào bảng `item_neighbors`                             | Giữ nguyên tắc mỗi dịch vụ một cơ sở dữ liệu riêng. Không tranh chấp bộ nhớ với Redis đang cấu hình `noeviction` cho luồng giữ ghế                             |
| Cô lập rủi ro tải cao và lỗi nhà cung cấp | Gọi trực tiếp LLM không có công tắc ngắt và đường dự phòng          | Công tắc `AI_ENABLED`, bộ ngắt mạch, trần token/ngày và hạ cấp an toàn (`RETRIEVAL_ONLY`, chỉ `tsvector`, tìm từ khóa) | Khi flash sale hoặc nhà cung cấp lỗi, luồng mua vé không bị chặn. API hỏi đáp vẫn trả trích đoạn có căn cứ thay vì lỗi 500                                     |

---

### 1.2.x. Công nghệ sử dụng cho phân hệ Trí tuệ nhân tạo

Phân hệ Trí tuệ nhân tạo được xây dựng thành dịch vụ vi mô độc lập với bốn nhóm công nghệ chính:

- **TypeScript và NestJS:** Cài đặt API REST, bộ tiêu thụ Kafka theo mẫu Inbox, bộ tính điểm gợi ý, lớp bảo vệ và công cụ đánh giá ngoại tuyến.
- **PostgreSQL 16 cùng mở rộng `pgvector` và `tsvector`:** Lưu danh mục đối tượng, tương tác, bảng hàng xóm, kho tri thức và lịch sử hội thoại trên một cụm tách biệt. Cột vector 768 chiều dùng chỉ mục Hierarchical Navigable Small World (HNSW) [1] theo khoảng cách cosine. Cột `tsvector` dùng chỉ mục Generalized Inverted Index (GIN) [2] để chạy truy xuất lai trong cùng một hệ quản trị cơ sở dữ liệu.
- **Gemini API (`gemini-3.5-flash-lite` và `gemini-embedding-2`):** Sử dụng bậc miễn phí của Google Gemini [3] để sinh câu trả lời, định tuyến ý định và tạo vector nhúng đa ngôn ngữ 768 chiều (chuẩn hóa L2). Lớp thực thi chịu lỗi áp dụng thời gian chờ 8 giây, ngắt mạch sau 5 lỗi liên tiếp (hồi sau 30 giây) và trần ngân sách dùng chung 200.000 token/ngày theo giờ UTC. Môi trường kiểm thử và tích hợp liên tục (CI) dùng nhà cung cấp giả lập (Mock) để không gọi API bên ngoài.
- **Apache Kafka (mẫu Inbox) và REST công khai qua Kong Gateway:** Đồng bộ vòng đời sự kiện và đơn hàng đã xác nhận mà không đổi hợp đồng sự kiện đã chốt. Kong áp dụng giới hạn tần suất truy cập riêng cho các tuyến API AI.

---

### 1.3.9. Hệ gợi ý lai dựa trên nội dung, hành vi đồng mua và độ thịnh hành

Hệ gợi ý dựa trên nội dung (Content-based Filtering) đề xuất các đối tượng có đặc trưng mô tả gần với đối tượng người dùng đang quan tâm [4]. Trong Ventix, mỗi sự kiện hoặc vật phẩm được biểu diễn bằng văn bản gộp từ tên, địa điểm, thể loại, nghệ sĩ và mô tả. Vì tiếng Việt tách âm tiết bằng dấu cách, văn bản được chuẩn hóa Unicode dạng NFC, chuyển chữ thường rồi tách thành âm tiết đơn (unigram) và cặp hai âm tiết liền kề (bigram). Cách tách này giữ được nghĩa của từ ghép như `nhạc_trẻ` hay `dân_ca`.

Để giảm ảnh hưởng của từ lặp nhiều lần và tránh trọng số IDF âm hoặc chia cho 0, hệ thống dùng trọng số TF-IDF dạng tần suất cận tuyến tính (sublinear TF) kết hợp IDF làm mượt [5]:

$$\text{tfidf}(w, d) = \big(1 + \ln \text{tf}(w, d)\big) \times \left(\ln \frac{1 + N}{1 + \text{df}(w)} + 1\right) \qquad (1.4)$$

trong đó $\text{tf}(w, d) \ge 1$ là số lần token $w$ xuất hiện trong văn bản $d$, $N$ là tổng số văn bản và $\text{df}(w)$ là số văn bản chứa $w$. Các từ hiếm nhưng giàu tính phân biệt như tên nghệ sĩ có trọng số cao hơn từ phổ biến. Mỗi vector TF-IDF sau đó được chuẩn hóa theo chuẩn Euclide (chuẩn hóa L2) về độ dài đơn vị. Độ tương đồng giữa hai vector $A$ và $B$ được tính bằng cosine:

$$\cos(A, B) = \frac{A \cdot B}{\|A\| \times \|B\|} \qquad (1.5)$$

Khi hai vector đã chuẩn hóa L2, công thức cosine rút gọn thành tích vô hướng $A \cdot B$. Tuy nhiên, TF-IDF chỉ so khớp từ vựng nên dễ bỏ sót các cách diễn đạt đồng nghĩa. Vì vậy, Ventix kết hợp độ tương đồng TF-IDF với độ tương đồng cosine của vector nhúng 768 chiều (`gemini-embedding-2`, chuẩn hóa L2):

$$\text{content}(a, b) = 0{,}5 \cdot \cos_{\text{TF-IDF}}(a, b) + 0{,}5 \cdot \cos_{\text{embed}}(a, b) \qquad (1.6)$$

Nếu một trong hai đối tượng chưa có vector nhúng (do mới nạp hoặc dịch vụ tạo vector gặp lỗi), điểm nội dung tự động lùi về chỉ dùng $\cos_{\text{TF-IDF}}(a, b)$.

Gợi ý chỉ dựa trên nội dung dễ lặp lại những đặc trưng hẹp mà người dùng đã biết. Ventix bổ sung thêm hai tín hiệu cộng đồng: hành vi đồng mua theo hướng lọc cộng tác dựa trên đối tượng [6] và độ thịnh hành có suy giảm theo thời gian. Điểm đồng mua giữa hai đối tượng $a$ và $b$ được chuẩn hóa theo chỉ số cosine nhị phân (chỉ số Ochiai) nhằm hạn chế thiên lệch từ các sự kiện có quá nhiều lượt mua:

$$\text{cooccur}(a, b) = \frac{n_{ab}}{\sqrt{n_a \cdot n_b}} \qquad (1.7)$$

trong đó $n_a$, $n_b$ là số người dùng phân biệt đã mua $a$ và $b$, còn $n_{ab}$ là số người dùng phân biệt đã mua cả hai. Theo định nghĩa này, $\text{cooccur}(a, b)$ luôn nằm trong đoạn $[0, 1]$.

Thành phần độ thịnh hành đo mức độ quan tâm trong cửa sổ 30 ngày gần nhất. Hệ thống gán trọng số khác nhau cho ba loại tương tác (`PURCHASE` bằng 3, `CLICK` bằng 2, `VIEW` bằng 1) và áp dụng suy giảm hàm mũ với chu kỳ bán rã 72 giờ (3 ngày):

$$\text{popularity}_{\text{raw}}(i) = \sum_{j \in \mathcal{I}_{30}(i)} w_{k_j} \cdot 2^{-\frac{t_{\text{now}} - t_j}{72\text{ giờ}}} \qquad (1.8)$$

với $\mathcal{I}_{30}(i)$ là tập tương tác hợp lệ với đối tượng $i$ trong 30 ngày qua, $t_j$ là thời điểm tương tác thứ $j$ và $w_{k_j} \in \{1, 2, 3\}$. Một lượt tương tác cách đây 72 giờ chỉ còn một nửa trọng số ban đầu. Giá trị này được chuẩn hóa về $[0, 1]$ bằng cách chia cho giá trị lớn nhất trong danh mục ($\text{popularity}(i) = \text{popularity}_{\text{raw}}(i) / \max_m \text{popularity}_{\text{raw}}(m)$). Điểm gợi ý lai cuối cùng giữa đối tượng gốc $a$ và ứng viên $b$ là tổ hợp tuyến tính:

$$\text{score}(a, b) = \alpha \cdot \text{content}(a, b) + \beta \cdot \text{cooccur}(a, b) + \gamma \cdot \text{popularity}(b) \qquad (1.9)$$

với $\alpha + \beta + \gamma = 1$. Cấu hình vận hành hiện tại dùng bộ trọng số mặc định $\alpha = 0{,}6$, $\beta = 0{,}3$ và $\gamma = 0{,}1$ (giữ $\gamma$ nhỏ để giảm thiên lệch phổ biến). Trong đánh giá ngoại tuyến, nhóm thử nghiệm lưới 66 bộ trọng số trên tập kiểm định tách riêng. Kết quả cho thấy tăng $\beta$ giúp nâng tỷ lệ trúng trên dữ liệu dày nhưng làm giảm độ phủ danh mục. Vì danh mục sự kiện thực tế mới triển khai còn ít giao dịch đồng mua, hệ thống giữ nguyên bộ mặc định (phân tích chi tiết tại Chương 4).

Quy trình tổng hợp và phục vụ điểm gợi ý lai của Ventix được minh họa ở Hình 1.7.

![](images/fig-1-7-hybrid-reco-flow.png){width=14cm}

**Hình 1.7.** Quy trình tính điểm gợi ý lai của Ventix.

Theo Hình 1.7, tác vụ nền chạy định kỳ mỗi 600 giây để tính điểm đồng mua, suy luận 8 thể loại (luật từ khóa khớp dài nhất không chồng lấn kết hợp tâm cụm vector nhúng) và lưu tối đa 20 hàng xóm cao điểm nhất của từng đối tượng vào bảng `item_neighbors`. Nhờ tính sẵn, API gợi ý chỉ đọc trực tiếp kết quả đã lưu mà không tốn chi phí tính lại theo thời gian thực. Hệ thống loại bỏ các sự kiện bị ẩn, đã hủy, đã bắt đầu hoặc hết đợt bán vé cuối; riêng gợi ý vật phẩm ưu tiên sản phẩm còn tồn kho. Với người dùng mới hoặc đối tượng mới (khởi đầu lạnh), hệ thống lùi theo chuỗi dự phòng: nội dung và thể loại ưa thích, thịnh hành, rồi sắp diễn ra.

Chất lượng gợi ý được đo ngoại tuyến theo giao thức tách dữ liệu hai tầng theo thời gian (leave-last-out). Với mỗi người dùng, tương tác cuối cùng làm tập kiểm thử (test) và tương tác áp chót làm tập kiểm định (validation) để chọn tham số mà không gây rò rỉ dữ liệu. Hai chỉ số xếp hạng chính là tỷ lệ trúng trong $K$ gợi ý đầu ($\text{HR@}K$) và trung bình nghịch đảo thứ hạng trong tốp 10 ($\text{MRR@}10$):

$$\text{HR@}K = \frac{1}{|U|} \sum_{u \in U} \mathbb{1}[\text{rank}_u \le K] \qquad (1.10)$$

$$\text{MRR@}10 = \frac{1}{|U|} \sum_{u \in U} \frac{\mathbb{1}[\text{rank}_u \le 10]}{\text{rank}_u} \qquad (1.11)$$

trong đó $U$ là tập người dùng đánh giá, $\text{rank}_u$ là vị trí của đối tượng bị ẩn và $\mathbb{1}[\cdot]$ bằng 1 khi điều kiện đúng, 0 khi sai. Ngoài ra, hệ thống đo thêm $\text{P@}K$, $\text{R@}K$ và độ phủ danh mục $\text{Coverage@}10$ (tỷ lệ đối tượng khác nhau xuất hiện trong các danh sách tốp 10). Đánh giá được thực hiện trên cả dữ liệu tổng hợp lẫn tập giao dịch thực tế UCI Online Retail II [7].

---

### 1.3.10. Sinh câu trả lời có tăng cường truy xuất, định tuyến hội thoại và bảo vệ cho trợ lý hỏi đáp

Mô hình ngôn ngữ lớn diễn đạt tự nhiên nhưng dễ phát sinh ảo giác khi thiếu thông tin cụ thể về nghiệp vụ. Kỹ thuật sinh câu trả lời có tăng cường truy xuất (Retrieval-Augmented Generation — RAG) [8] khắc phục vấn đề này bằng cách truy xuất tài liệu liên quan từ kho tri thức nội bộ trước khi sinh văn bản. Mô hình được ràng buộc chỉ trả lời dựa trên ngữ cảnh truy xuất và phải kèm mã trích nguồn.

Kho tri thức của Ventix chỉ gồm tài liệu nội bộ đáng tin cậy đã duyệt (`trusted = true`), gồm các chính sách tổng hợp từ tài liệu kiến trúc (giữ ghế, thanh toán, hoàn tiền, bán lại vé, soát vé, tài khoản, vật phẩm, ban tổ chức, khiếu nại, quy định tham dự, hóa đơn thuế, quy định pháp lý) và tập câu hỏi thường gặp (FAQ). Mỗi tài liệu Markdown được phân đoạn (chunking) theo tiêu đề mục; các mục dài hơn 1.200 ký tự được tách tiếp theo đoạn văn. Hiện tại kho tri thức có 24 tài liệu (12 tài liệu chính sách và 12 mục FAQ). Đợt đánh giá định lượng chính thức ở Chương 4 thực hiện trên mốc 17 tài liệu (5 chính sách cốt lõi và 12 FAQ, gồm 38 phân đoạn) trước khi nhóm bổ sung 7 tài liệu mở rộng.

Ở bước truy xuất, tìm kiếm theo từ khóa dễ bỏ sót câu hỏi diễn đạt khác văn bản gốc (như "mấy giờ được vào sân" và "thời gian mở cổng"). Ngược lại, tìm kiếm vector đôi khi bỏ sót mã số hoặc tên riêng chính xác. Vì vậy, Ventix chạy song song hai nhánh trên `ai_db`: tìm kiếm cosine trên `pgvector` (HNSW, 768 chiều) và tìm kiếm toàn văn trên `tsvector` (GIN, xếp hạng `ts_rank_cd`). Mỗi nhánh lấy tối đa 20 ứng viên rồi hợp nhất bằng phương pháp Reciprocal Rank Fusion (RRF) [9]:

$$\text{RRF}(d) = \sum_{r} \frac{1}{k + \text{rank}_r(d)} \qquad (1.12)$$

trong đó $\text{rank}_r(d)$ là thứ hạng (từ 1) của phân đoạn $d$ trong nhánh $r$ và $k = 60$ là hằng số làm mượt theo bài báo gốc. Do chỉ dùng thứ hạng, RRF không cần chuẩn hóa thang đo khác nhau giữa `ts_rank_cd` và cosine. Ngoài ra, khi dịch vụ tạo vector nhúng gặp lỗi hoặc hết ngân sách, hệ thống tự quay về chế độ tìm kiếm chỉ bằng `tsvector`.

Để hạn chế trả lời đoán bừa trên nhánh câu hỏi chính sách công khai, hệ thống áp dụng kiểm soát hai tầng:

- **Tầng ngưỡng truy xuất:** Từ tốp 5 phân đoạn sau RRF, câu hỏi chỉ đi tiếp sang LLM khi cosine nhánh vector đạt từ $0{,}6$ trở lên hoặc độ phủ từ khóa đạt từ $0{,}5$ trở lên. Nếu dưới cả hai ngưỡng, trợ lý từ chối trả lời và đưa đường dẫn liên hệ hỗ trợ.
- **Tầng ràng buộc sinh văn bản và hậu kiểm:** LLM được gọi với $\text{temperature} = 0{,}1$ kèm yêu cầu trả mã từ chối nếu ngữ cảnh không có đáp án và trích dẫn nguồn dạng `[S1]`, `[S2]`. Hệ thống hậu kiểm hai điều kiện: các mã trích dẫn phải nằm trong tập phân đoạn đã truy xuất và các con số trong câu trả lời phải có căn cứ trong nguồn. Khi vi phạm hậu kiểm hoặc LLM quá thời gian chờ (8 giây), mở ngắt mạch hay vượt trần 200.000 token/ngày, hệ thống trả chế độ chỉ truy xuất (`RETRIEVAL_ONLY`, HTTP 200) kèm đoạn nguồn khớp nhất.

Để xử lý câu hỏi thực tế trong UC-16, trợ lý bổ sung **định tuyến ý định lai hai tầng** hỗ trợ hội thoại nhiều lượt và dữ liệu thời gian thực:

- **Tầng 1 (luật biểu thức chính quy, 0 token):** Phát hiện sớm câu hỏi tra cứu đơn hàng hoặc vé cá nhân. Người dùng chưa đăng nhập sẽ nhận yêu cầu đăng nhập. Người dùng đã đăng nhập được phục vụ qua danh sách trắng 2 công cụ chỉ đọc (tra cứu đơn hàng và liệt kê vé) gọi qua Kong bằng **chính JWT của người dùng**. Kết quả hiển thị theo mẫu cố định (`TEMPLATE`) và không đưa vào LLM.
- **Tầng 2 (bộ định tuyến và viết lại câu hỏi 1 lượt ở $\text{temperature} = 0$):** Chỉ kích hoạt có điều kiện khi phiên có lịch sử trước đó (tối đa 4 cặp hỏi–đáp gần nhất đã che PII và lọc bỏ kết quả công cụ cá nhân), khi có mã sự kiện đang xem, khi câu hỏi nhắc sự kiện hoặc khi câu hỏi trượt nhánh FAQ có ngôi thứ nhất. Bộ định tuyến phân loại ý định (FAQ công khai, thông tin sự kiện, vé/đơn cá nhân, ngoài phạm vi) và viết lại câu hỏi nối tiếp thành câu độc lập. Với nhánh thông tin sự kiện, dịch vụ đọc trực tiếp API danh mục công khai (giờ diễn, địa điểm, sức chứa, hạng vé, giá và vật phẩm) thay vì dùng Text-to-SQL hay đưa mô tả sự kiện vào kho tri thức chung.

Vì ứng dụng LLM tiềm ẩn rủi ro tấn công chèn chỉ dẫn (prompt injection) và lộ dữ liệu cá nhân [10] — nhất là khi dùng bậc miễn phí của nhà cung cấp bên ngoài — Ventix áp dụng hai tuyến phòng vệ chính:

1. **Che dữ liệu định danh cá nhân (PII) ở cửa vào:** Văn bản người dùng được chuẩn hóa NFKC và che email, số điện thoại Việt Nam, CCCD/CMND, hộ chiếu cùng họ tên sau cụm dẫn trước khi lưu cơ sở dữ liệu (thời hạn lưu 30 ngày), ghi log hoặc gửi ra ngoài.
2. **Chống tấn công chèn chỉ dẫn trực tiếp và gián tiếp:** Bộ luật tiếng Việt/tiếng Anh (có dấu và không dấu) chặn sớm câu chèn chỉ dẫn trước khi gọi LLM. Ngữ cảnh tài liệu, câu hỏi người dùng và mô tả sự kiện không đáng tin cậy được bọc trong các thẻ phân cách đã vô hiệu hóa ký tự `<` và `>`. Hệ thống không cấp quyền tự gọi công cụ cho LLM và kiểm tra lại trích nguồn cùng số liệu ở đầu ra.

---

### 1.3.11. Tìm kiếm sự kiện bằng ngôn ngữ tự nhiên (trích xuất bộ lọc có cấu trúc)

Bên cạnh hệ gợi ý lai (mục 1.3.9) và trợ lý hỏi đáp RAG (mục 1.3.10), người mua vé trên Ventix thường tìm kiếm sự kiện bằng các câu tiếng Việt tự nhiên kết hợp nhiều điều kiện đồng thời như _"đêm nhạc rock ở Hà Nội cuối tuần này dưới 500k"_, _"concert miễn phí tuần sau"_ hoặc câu gõ không dấu. Các bộ tìm kiếm toàn văn truyền thống (`tsvector`, khớp chuỗi) chỉ so khớp từ khóa nguyên văn, không hiểu được mốc thời gian tương đối (_"ngày mai"_, _"cuối tuần này"_, _"tháng sau"_) cũng như khoảng giá viết tắt (_"500k"_, _"1tr"_, _"miễn phí"_).

Thay vì dùng hướng Text-to-SQL (tiềm ẩn rủi ro lộ lược đồ và chèn truy vấn độc hại) hoặc để LLM tự sinh danh sách sự kiện (dễ ảo giác), Ventix áp dụng kỹ thuật **phân tích truy vấn có cấu trúc bằng LLM (Structured Query Parsing)** giới hạn vai trò của mô hình vào đúng một bước biên dịch câu hỏi tự nhiên thành đối tượng bộ lọc JSON. Quy trình xử lý gồm bốn giai đoạn như minh họa ở Hình 1.8:

![](images/fig-1-8-nl-search-flow.png){width=14.5cm}

**Hình 1.8.** Quy trình phân tích truy vấn tìm kiếm ngôn ngữ tự nhiên thành bộ lọc có cấu trúc và cơ chế hạ cấp an toàn.

1. **Tiền xử lý và trích xuất JSON ở $\text{temperature} = 0$:** Câu truy vấn (1–200 ký tự) được lọc ký tự điều khiển, che PII (`maskPii`), bọc trong thẻ `<query>` đã vô hiệu hóa ký tự `<` `>` rồi gửi tới LLM cùng ngày hiện tại theo múi giờ Việt Nam (UTC+7) và danh sách 8 mã thể loại chuẩn. Mô hình chỉ trả về một đối tượng JSON cố định gồm 6 trường tùy chọn: từ khóa tìm kiếm `q`, mã thể loại `category`, khoảng ngày `date_from`–`date_to` (bao gồm cả hai đầu) và khoảng giá `min_price_vnd`–`max_price_vnd`.
2. **Kiểm tra lược đồ nghiêm ngặt và hậu kiểm chống bịa bộ lọc:** Đầu ra JSON của LLM không được tin dùng trực tiếp mà phải vượt qua hai lớp xác thực: (i) kiểm tra lược đồ nghiêm ngặt bằng `zod.strict()` (từ chối mọi trường sai kiểu hoặc khóa lạ); và (ii) hậu kiểm ngữ nghĩa bốn điều kiện gồm: `category` phải thuộc đúng 8 thể loại trong bảng `categories`; `q` phải là **chuỗi con của câu truy vấn gốc** khi so sánh không dấu tiếng Việt (ngăn mô hình tự suy đoán địa danh hoặc tên nghệ sĩ không có trong câu hỏi); các mốc ngày phải tồn tại hợp lệ trên lịch dương; khoảng ngày và khoảng giá không được đảo ngược (`date_from <= date_to`, `min_price_vnd <= max_price_vnd`).
3. **Hạ cấp an toàn về tìm kiếm từ khóa (`KEYWORD`):** Khi LLM gặp sự cố (quá thời gian chờ 8 giây, quá tải `429`, mở ngắt mạch, hết trần ngân sách ngày) hoặc đầu ra trượt bất kỳ kiểm tra nào ở bước 2, dịch vụ tự động hạ cấp sang chế độ tìm từ khóa dự phòng — suy luận thể loại bằng bộ luật từ khóa khớp dài nhất của Trụ cột 1, nếu không khớp thì giữ nguyên câu truy vấn làm `q` — kèm mã chế độ `mode = "KEYWORD"` và lý do hạ cấp.
4. **Truy vấn danh mục sự kiện công khai và đánh giá:** Bộ lọc hợp lệ được dùng để gọi API danh mục sự kiện công khai (`GET /api/event/v1/events`, sắp theo thời gian diễn ra); nếu có `category`, hệ thống lấy giao với tập sự kiện thuộc thể loại tương ứng đã suy luận trong `ai_db`. Câu truy vấn tìm kiếm không được ghi log hay lưu cơ sở dữ liệu. Chất lượng tách bộ lọc được đo định lượng ở Chương 4 qua độ khớp từng nhóm trường (`q`, thể loại, ngày, giá) và tỷ lệ khớp đồng thời toàn bộ 4 nhóm trường so với đường nền tìm từ khóa.
