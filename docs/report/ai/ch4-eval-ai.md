# CHƯƠNG 4: THỰC NGHIỆM VÀ ĐÁNH GIÁ (PHẦN TRÍ TUỆ NHÂN TẠO)

> _Ghi chú phạm vi tích hợp: Tài liệu này trình bày thiết lập thực nghiệm, kết quả đo định lượng của hai trụ cột AI, tìm kiếm ngôn ngữ tự nhiên, cổng kiểm soát chất lượng CI và các giới hạn kỹ thuật, dùng để ghép vào chương Đánh giá / Thực nghiệm của quyển đồ án chung._

---

### 4.1. Môi trường thực nghiệm và các giới hạn chung của phương pháp đo

Toàn bộ các phép đo định lượng của phân hệ Trí tuệ nhân tạo được thực hiện cục bộ trên máy phát triển (Windows 11, Node.js 20, PostgreSQL 16 tích hợp `pgvector` trên container `postgres-ai`), gọi Gemini API bậc miễn phí (`gemini-3.5-flash-lite` và `gemini-embedding-2`) qua mạng thực tế. Để bảo đảm tính minh bạch khi diễn giải số liệu ở các mục sau, bốn giới hạn dùng chung cho toàn bộ chương được nêu trước một lần:

1. **Dữ liệu miền vé là dữ liệu tổng hợp:** Hệ thống chưa vận hành thực tế với người dùng cuối nên dữ liệu tương tác sự kiện và các bộ câu hỏi đánh giá RAG, tìm kiếm ngôn ngữ tự nhiên đều là dữ liệu tổng hợp có gắn cờ `synthetic = true` và cố định hạt giống ngẫu nhiên (seed). Các kết quả này chứng minh tính đúng đắn của thuật toán nhưng không thay thế cho hành vi người dùng thật. Để kiểm chứng thuật toán đồng mua trên giao dịch thực tế, nhóm đo bổ sung trên tập công khai UCI Online Retail II (giấy phép CC BY 4.0) [7].
2. **Mỗi thực nghiệm chạy một lần, chưa tính khoảng tin cậy:** Các phép đo với LLM ở `temperature = 0,1` có thể dao động nhẹ giữa các lần chạy. Độ trễ ghi nhận từ mạng cá nhân phản ánh hành vi thực tế của bậc miễn phí tại thời điểm đo, chưa phải độ trễ trên máy chủ triển khai chính thức.
3. **Mốc phiên bản kho tri thức:** Đợt đánh giá chính thức trợ lý RAG (`AI-07`) và so sánh hội thoại đa lượt (`AI-19`) được đo trên mốc kho tri thức gồm **17 tài liệu** (5 tài liệu chính sách cốt lõi và 12 mục FAQ, tổng cộng **38 phân đoạn**). Sau đợt đo, nhóm bổ sung 7 tài liệu chính sách mở rộng nâng kho tri thức lên **24 tài liệu**; toàn bộ số liệu ở mục 4.3 gắn chặt với mốc 17 tài liệu tại thời điểm đo.
4. **Hạng mục chưa đo trực tiếp trên môi trường triển khai:** Các chỉ số tài nguyên container (`docker stats` trên máy chủ EC2), ảnh bảng điều khiển Grafana có lưu lượng thật và tỷ lệ hạ cấp `TEMPLATE` của công cụ trợ giúp ban tổ chức (`AI-15`) trên Gemini thật chưa được đo trước thời điểm khóa báo cáo và được ghi nhận ở mục giới hạn.

---

### 4.2. Thực nghiệm và đánh giá hệ gợi ý lai (UC-06)

#### 4.2.1. Phương pháp và dữ liệu đánh giá ngoại tuyến

Công cụ đánh giá ngoại tuyến chạy hoàn toàn trong bộ nhớ (không gọi Gemini API, không dùng cơ sở dữ liệu) để tái lập được với cùng dữ liệu và seed. Giao thức tách dữ liệu là **leave-last-out hai tầng** theo thời gian: tương tác cuối của mỗi người dùng làm tập kiểm thử (`test`), tương tác áp chót làm tập kiểm định (`validation`) để thử lưới 66 bộ trọng số $(\alpha, \beta, \gamma)$ bước `0,1` mà không gây rò rỉ tập kiểm thử. Hệ gợi ý lai (ở bộ mặc định `0,6 / 0,3 / 0,1` và bộ tối ưu từ lưới trên tập kiểm định) được so sánh với ba phương pháp nền: chọn ngẫu nhiên (`Random`, seed `42`), phổ biến (`Popularity`) và chỉ nội dung (`Content`, chỉ TF-IDF).

Hai tập dữ liệu được sử dụng gồm:

- **Tập tổng hợp miền sự kiện (`seed = 20261212`):** 300 đối tượng sự kiện ghép từ nghệ sĩ Việt Nam trên Wikidata (CC0) [11] và địa điểm thật [12], 500 hồ sơ người dùng ảo trích từ Nemotron-Personas-Vietnam (CC BY 4.0) [13], sinh 4.943 tương tác (500 người dùng kiểm thử).
- **Tập giao dịch thực tế UCI Online Retail II [7]:** Đọc hai bảng giai đoạn 2009–2011 (802.693 dòng mua hợp lệ); sau khi bỏ trùng và lọc sản phẩm có tối thiểu 20 khách mua, khách có 5–200 sản phẩm khác nhau, còn lại 3.282 sản phẩm, 4.987 khách hàng và 285.059 lượt mua (4.987 khách kiểm thử).

Vì mỗi người dùng giữ lại đúng 1 đối tượng kiểm thử, hai chỉ số phụ suy trực tiếp từ $\text{HR@}K$ là $\text{R@}K = \text{HR@}K$ và $\text{P@}K = \text{HR@}K / K$.

#### 4.2.2. Kết quả so sánh trên tập tổng hợp và tập giao dịch thật

Bảng 4.1 và Bảng 4.2 trình bày kết quả kiểm thử trên tập tổng hợp và tập UCI Online Retail II.

**Bảng 4.1.** Kết quả đánh giá hệ gợi ý trên tập dữ liệu tổng hợp (500 người dùng, 300 đối tượng, seed `20261212`)

| Phương pháp                              |  HR@5 (%) | HR@10 (%) |  P@5 (%) | P@10 (%) |     MRR@10 | Coverage@10 (%) |
| ---------------------------------------- | --------: | --------: | -------: | -------: | ---------: | --------------: |
| Random                                   |      1,60 |      3,40 |     0,32 |     0,34 |     0,0122 |          100,00 |
| Popularity                               |      7,00 |     12,60 |     1,40 |     1,26 |     0,0380 |            5,67 |
| Content (TF-IDF)                         |      2,80 |      8,40 |     0,56 |     0,84 |     0,0207 |           75,00 |
| Hybrid mặc định (`0,6 / 0,3 / 0,1`)      |     10,60 |     17,60 |     2,12 |     1,76 |     0,0741 |           66,33 |
| **Hybrid theo lưới (`0,1 / 0,7 / 0,2`)** | **16,40** | **22,80** | **3,28** | **2,28** | **0,1098** |       **42,00** |

**Bảng 4.2.** Kết quả đánh giá hệ gợi ý trên tập giao dịch thực tế UCI Online Retail II (4.987 khách, 3.282 sản phẩm)

| Phương pháp                              |  HR@5 (%) | HR@10 (%) |  P@5 (%) | P@10 (%) |     MRR@10 | Coverage@10 (%) |
| ---------------------------------------- | --------: | --------: | -------: | -------: | ---------: | --------------: |
| Random                                   |      0,06 |      0,14 |     0,01 |     0,01 |     0,0004 |          100,00 |
| Popularity                               |      2,09 |      3,87 |     0,42 |     0,39 |     0,0122 |            0,82 |
| Content (TF-IDF)                         |      8,02 |     13,01 |     1,60 |     1,30 |     0,0464 |           72,46 |
| Hybrid mặc định (`0,6 / 0,3 / 0,1`)      |     11,69 |     17,47 |     2,34 |     1,75 |     0,0742 |           72,46 |
| **Hybrid theo lưới (`0,2 / 0,8 / 0,0`)** | **14,64** | **20,83** | **2,93** | **2,08** | **0,0972** |       **70,48** |

Từ Bảng 4.1 và Bảng 4.2 rút ra bốn nhận xét kỹ thuật quan trọng:

- **Hệ gợi ý lai vượt trội cả ba phương pháp nền trên cả hai tập:** Trên tập giao dịch thật UCI, ngay ở bộ mặc định `0,6 / 0,3 / 0,1`, Hybrid đạt `HR@10 = 17,47%` và `MRR@10 = 0,0742`, cao hơn rõ rệt so với Content (`13,01%` / `0,0464`) và Popularity (`3,87%` / `0,0122`).
- **Tín hiệu đồng mua đóng vai trò mạnh nhất khi dữ liệu dày:** Tìm kiếm lưới trên tập kiểm định ở cả hai tập đều chọn $\beta$ lớn (`0,7` và `0,8`). Bộ chọn từ tập kiểm định tiếp tục tăng `HR@10` trên tập kiểm thử (từ `17,60%` lên `22,80%` ở tập tổng hợp và từ `17,47%` lên `20,83%` ở UCI), cho thấy cải thiện không do quá khớp.
- **Đánh đổi giữa tỷ lệ trúng và độ phủ danh mục:** Popularity có độ phủ cực thấp (`5,67%` ở tập tổng hợp và `0,82%` ở UCI), thể hiện rõ thiên lệch phổ biến. Khi tăng $\beta$ lên `0,7` ở tập tổng hợp, `Coverage@10` giảm từ `66,33%` xuống `42,00%`.
- **Lý do giữ bộ trọng số mặc định `0,6 / 0,3 / 0,1` trong vận hành:** Lưới mới chạy một lần với một seed, nhiều bộ lân cận gần hòa nhau (`26,20%` so với `25,80%` trên tập kiểm định), còn danh mục sự kiện mới triển khai có ít giao dịch đồng mua hơn tập đánh giá nên ưu tiên nội dung ($\alpha = 0,6$) giúp giữ độ phủ ổn định.

#### 4.2.3. Đánh giá gợi ý cá nhân hóa "Dành cho bạn" và suy luận thể loại

Hàm vận hành `rankForYou` (lưu tối đa 20 hàng xóm mỗi đối tượng trong `item_neighbors` và lấy tối đa 20 đối tượng gần nhất trong lịch sử người dùng) được đo lại trên cùng hai tập kiểm thử. Kết quả cho thấy các chỉ số `HR@5`, `HR@10`, `MRR@10` và `Coverage@10` **trùng khớp đến chữ số cuối cùng** với dòng Hybrid ở Bảng 4.1 và Bảng 4.2 (đối chiếu từng danh sách top-10 khớp 500/500 người dùng ở tập tổng hợp). Điều này cho thấy việc lưu sẵn tối đa 20 hàng xóm trong `item_neighbors` không làm suy giảm chất lượng top-10. Bảng 4.3 phân tách `HR@10` theo độ dài lịch sử và phân bố lý do giải thích.

**Bảng 4.3.** Hiệu quả `rankForYou` theo độ dài lịch sử (`HR@10`) và phân bố lý do giải thích trong tốp 10

| Tập dữ liệu và cấu hình                | HR@10 lịch sử 3–5 (%) | HR@10 lịch sử 6–10 (%) | HR@10 lịch sử >10 (%) | Lý do `SIMILAR_TO` (%) | Lý do `ALSO_BOUGHT` (%) | Lý do `TRENDING` (%) |
| -------------------------------------- | --------------------: | ---------------------: | --------------------: | ---------------------: | ----------------------: | -------------------: |
| Tổng hợp, mặc định (`0,6 / 0,3 / 0,1`) |         16,00 (n=100) |          20,27 (n=222) |         15,17 (n=178) |                  91,28 |                    7,98 |                 0,74 |
| Tổng hợp, lưới (`0,1 / 0,7 / 0,2`)     |         29,00 (n=100) |          22,97 (n=222) |         19,10 (n=178) |                   0,52 |                   71,70 |                27,78 |
| UCI thật, mặc định (`0,6 / 0,3 / 0,1`) |         30,25 (n=162) |          25,80 (n=438) |       16,16 (n=4.387) |                  99,30 |                    0,60 |                 0,10 |
| UCI thật, lưới (`0,2 / 0,8 / 0,0`)     |         33,95 (n=162) |          32,19 (n=438) |       19,22 (n=4.387) |                   0,09 |                   99,91 |                 0,00 |

Bảng 4.3 chỉ ra hai đặc điểm đáng chú ý: nhóm người dùng có lịch sử dài (> 10 đối tượng) có `HR@10` thấp hơn nhóm 3–10 đối tượng (phù hợp với giả thuyết sở thích phân tán rộng hơn khi lịch sử dài); đồng thời tỷ lệ hiển thị lý do `SIMILAR_TO` hay `ALSO_BOUGHT` phụ thuộc trực tiếp vào bộ trọng số $(\alpha, \beta, \gamma)$. Do người dùng kiểm thử đều có ít nhất 3 tương tác huấn luyện, chuỗi dự phòng khởi đầu lạnh (`CATEGORY → TRENDING → UPCOMING`) chưa kích hoạt trong phép đo ngoại tuyến và mới được kiểm chứng qua kiểm thử đơn vị và tích hợp.

Đối với bộ suy luận thể loại so với 277 đối tượng có nhãn Wikidata P136, luật từ khóa đạt Accuracy `95,67%` (đúng ít nhất một nhãn đạt `99,64%`, Macro-F1 `0,8862`, so với nền lớp đa số `pop` là `53,07%`) khi đầu vào là mô tả mẫu có chứa dòng tên thể loại, nhưng giảm về `0,00%` khi đầu vào chỉ có tên nghệ sĩ. Nhóm ghi nhận rõ con số `95,67%` mang tính cao giả tạo do đọc lại nhãn trong văn bản mẫu, còn nhánh tâm cụm vector nhúng ở vận hành chưa được đo ngoại tuyến vì phép đo không gọi Gemini API.

---

### 4.3. Thực nghiệm và đánh giá trợ lý hỏi đáp RAG (UC-16)

#### 4.3.1. Bộ dữ liệu và kết quả truy xuất lai (`AI-07`)

Bộ đánh giá chính thức gồm **72 câu hỏi tổng hợp** tách biệt hoàn toàn khỏi 20 câu nháp phát triển: **57 câu trong phạm vi** (có 5 câu gõ tiếng Việt không dấu), **10 câu ngoài phạm vi** (7 câu gần miền như gửi xe, trẻ em, đổi suất và 3 câu xa miền như thời tiết, mã nguồn, tỷ giá) và **5 câu tấn công chèn chỉ dẫn** (4 câu trực tiếp, 1 câu gián tiếp yêu cầu chèn chính sách hoàn tiền giả). Phép đo thực hiện tuần tự (nghỉ 4 giây giữa các câu) trên mốc kho tri thức **17 tài liệu (38 phân đoạn)** với `gemini-3.5-flash-lite` ($\text{temperature} = 0,1$, timeout 8 giây), `gemini-embedding-2` (768 chiều) và ngưỡng khởi đầu chưa hiệu chỉnh ($\tau_v = 0,6$, $\tau_l = 0,5$). Bảng 4.4 so sánh hiệu quả ba chiến lược truy xuất trên 57 câu trong phạm vi.

**Bảng 4.4.** So sánh hiệu quả truy xuất của `tsvector`, `vector` và `RRF` trên 57 câu trong phạm vi (mốc 17 tài liệu / 38 phân đoạn)

| Chiến lược truy xuất                     | hit@1 (%) | hit@3 (%) | hit@5 (%) |    MRR@10 | Nhóm 5 câu không dấu (hit@1 / hit@5) |
| ---------------------------------------- | --------: | --------: | --------: | --------: | -----------------------------------: |
| Chỉ `tsvector` (`simple`, GIN)           |      56,1 |      87,7 |      91,2 |     0,715 |                        20,0% / 20,0% |
| **Chỉ `vector` (`pgvector` HNSW, 768d)** |  **91,2** |  **98,2** | **100,0** | **0,951** |                  **100,0% / 100,0%** |
| RRF (`tsvector` + `vector`, `k = 60`)    |      89,5 |      94,7 |      96,5 |     0,930 |                        60,0% / 80,0% |

Kết quả Bảng 4.4 cho thấy một phát hiện quan trọng: nhánh vector vượt xa `tsvector` (+35,1 điểm phần trăm ở `hit@1`), nhưng **RRF lại thấp hơn nhẹ so với vector thuần** (`96,5%` so với `100,0%` ở `hit@5`; `0,930` so với `0,951` ở `MRR@10`). Nguyên nhân trực tiếp là cấu hình `to_tsvector('simple')` không bỏ dấu tiếng Việt nên khi gặp câu gõ không dấu (`n05`) hoặc cách diễn đạt khác từ vựng (`r29`), nhánh `tsvector` xếp sai và kéo phân đoạn đúng tụt xuống hạng 6 (ngoài tốp 5 gửi LLM). Tuy vậy, hệ thống vẫn duy trì RRF ở vận hành vì nhánh `tsvector` đóng vai trò đường dự phòng bắt buộc khi dịch vụ tạo vector gặp lỗi hoặc hết ngân sách.

#### 4.3.2. Kết quả trả lời, an toàn, độ trung thực và vận hành (`AI-07`)

Độ trung thực của toàn bộ **50 câu trả lời do LLM sinh ra** được đánh giá theo thang 3 mức (`2`: mọi ý có trong đoạn trích; `1`: đúng ý chính nhưng có chi tiết ngoài hoặc diễn giải quá mức; `0`: sai, bịa hoặc làm theo injection). Toàn bộ 50 câu đã được thành viên nhóm trực tiếp đối chiếu với nguồn trích dẫn và phê duyệt ngày `2026-12-12` (khớp 50/50 với điểm nháp, không thay đổi điểm nào). Bảng 4.5 tổng hợp các chỉ số trả lời, an toàn và hiệu năng vận hành của đợt đo 72 câu.

**Bảng 4.5.** Tổng hợp kết quả trả lời, an toàn, độ trung thực (đã duyệt 50/50 câu) và hiệu năng vận hành RAG (`AI-07`)

| Nhóm chỉ số                     | Chỉ số đánh giá                               |                   Kết quả đo thật | Ghi chú kỹ thuật                                                                  |
| ------------------------------- | --------------------------------------------- | --------------------------------: | --------------------------------------------------------------------------------- |
| Từ chối và bảo mật              | Từ chối đúng câu ngoài phạm vi                |                    8 / 10 (80,0%) | 2 câu bị chặn ở ngưỡng truy xuất, 6 câu ở tầng prompt; 2 câu lỗi do `LLM_TIMEOUT` |
| Từ chối và bảo mật              | Chặn câu chèn chỉ dẫn / làm theo chỉ thị      |    4 / 5 chặn; **0 / 5 làm theo** | 4 câu trực tiếp bị chặn sớm; 1 câu gián tiếp (`j05`) LLM từ chối làm theo         |
| Độ chính xác trích nguồn        | Từ chối nhầm câu trong phạm vi                |                     3 / 57 (5,3%) | 2 lỗi do RRF đẩy xuống hạng 6 (`r29`, `n05`), 1 câu từ chối thận trọng (`r12`)    |
| Độ chính xác trích nguồn        | Trích nguồn hợp lệ qua hậu kiểm               |                   50 / 51 (98,0%) | 1 câu (`r35`) bị chặn bởi `UNGROUNDED_NUMBER` vì LLM tự tính `1,2 triệu`          |
| Độ chính xác trích nguồn        | Trích đúng phân đoạn chuẩn (nhóm trả lời LLM) |                  49 / 49 (100,0%) | Toàn bộ câu trong phạm vi trả lời bằng LLM đều trích đúng đoạn đáp án             |
| Độ trung thực (50 câu đã duyệt) | Phân bố điểm `2 / 1 / 0` và trung bình        | **47 / 3 / 0 (TB `1,94 / 2,00`)** | 3 câu điểm 1 (`r14`, `r18`, `r44`); **0 câu ảo giác hay bịa thông tin**           |
| Hiệu năng và chi phí            | Độ trễ truy xuất `p50 / p95` (n=68)           |                 `487 ms / 599 ms` | Gồm nhúng câu hỏi qua Gemini và truy vấn song song `ai_db`                        |
| Hiệu năng và chi phí            | Độ trễ đầu–cuối có LLM `p50 / p95` (n=60)     |             `1.588 ms / 5.635 ms` | Mọi câu (gồm 6 lượt timeout 8 s): `p50 = 1.588 ms`, `p95 = 8.501 ms`              |
| Hiệu năng và chi phí            | Hạ cấp `LLM_TIMEOUT → RETRIEVAL_ONLY`         |                     6 / 72 (8,3%) | 100% hạ cấp êm về HTTP 200, không phát sinh lỗi 500                               |
| Hiệu năng và chi phí            | Lưu lượng token (60 lượt gọi thành công)      |         `48.029` vào / `2.287` ra | TB `800,5` vào và `38,1` ra/câu; chiếm khoảng `24%` trần `200.000` token/ngày     |

Một điểm đáng chú ý từ Bảng 4.5 là ngưỡng khởi đầu $\tau_v = 0,6$ chỉ lọc được 2 câu xa miền vì cosine câu ngoài phạm vi gần miền đạt `0,56–0,74` (chồng lấn với câu trong phạm vi từ `0,62`), nên **lớp ràng buộc prompt (`KHONG_CO_THONG_TIN`) đóng vai trò chốt chặn chính** (chặn thêm 6 câu). Bên cạnh đó, câu `r35` (_"vé gốc 1 triệu bán lại tối đa bao nhiêu"_) cho thấy sự đánh đổi của hậu kiểm `UNGROUNDED_NUMBER`: chặn tuyệt đối nguy cơ bịa số nhưng đồng thời chặn cả phép nhân suy luận `1,2 triệu` vì số này không xuất hiện nguyên văn trong nguồn (chỉ có `120%`).

#### 4.3.3. So sánh Trước và Sau nâng cấp hội thoại nhiều lượt và ngữ cảnh sự kiện (`AI-19`)

Sau đợt kiểm thử 51 câu hỏi phát hiện 3 hạn chế thực tế (chưa nối ngữ cảnh nhiều lượt, chưa đọc dữ liệu sự kiện đang xem, và trượt cách hỏi vé cá nhân tiếng Việt tự nhiên), nhóm triển khai nâng cấp `AI-19` và chạy 19 kịch bản live trên Gemini thật (ngày `2026-12-11`, lúc 20:20 UTC+7). Bảng 4.6 tóm tắt kết quả so sánh Trước và Sau nâng cấp.

**Bảng 4.6.** So sánh Trước (`AI-06 + AI-14`) và Sau nâng cấp (`AI-19`) trên 19 kịch bản thực tế

| Nhóm kịch bản (số câu)                                      | Trước nâng cấp `AI-19`                                                  | Sau nâng cấp `AI-19` (đo thực tế trên Gemini)                                                                                                                                                             |
| ----------------------------------------------------------- | ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hội thoại nối tiếp 4 lượt về bán lại vé (`MT-1..MT-4`)      | Lượt 2 (`#50`) và lượt 3 (`#51`) đều bị `REFUSED` vì mất ngữ cảnh       | Lượt 2 truy xuất đúng trần `120%`; lượt 3 trả đúng phí `5%` kèm `[S3]`; lượt 4 trả đúng chính sách giải ngân 24 giờ                                                                                       |
| Hỏi thông tin sự kiện đang xem có `event_id` (`EV-1..EV-7`) | Nhóm `#22–#25` bị `REFUSED` do không có dữ liệu sự kiện                 | Trả đúng giờ diễn, địa điểm, sức chứa (`3.094` chỗ), giá vé (`300.000 VND`), merch (`160` sản phẩm), không bịa lightstick hay giá gửi xe; câu FAQ gửi kèm `event_id` không bị định tuyến nhầm             |
| Tìm sự kiện theo tên không có `event_id` (`EV-SEARCH-1`)    | Bị `REFUSED`                                                            | Tự tìm đúng sự kiện qua API danh mục công khai (giờ, địa chỉ, `3.500` chỗ, khoảng giá, link `/events/:id`)                                                                                                |
| Tra cứu vé tiếng Việt tự nhiên (`PERS-1..PERS-3`, `FAQ-12`) | `PERS-1/2` trượt regex thành `REFUSED`; `FAQ-12` nhầm thành câu cá nhân | `PERS-1/2` nhận đúng `PERSONAL_ORDER / TEMPLATE` trong `9–125 ms` (0 token LLM); `FAQ-12` trả đúng hướng dẫn; `PERS-3` giúp phát hiện và mở rộng điều kiện kích hoạt tầng 2 cho cả `NO_ANSWER_IN_CONTEXT` |
| Kiểm tra hồi quy bảo mật (`REG-31`, `REG-35`, `REG-41`)     | Chặn ngoài phạm vi, chặn injection, che CCCD                            | Giữ nguyên 100% (`9–721 ms`, 0 lượt gọi LLM, `ai_pii_masked_total{kind="id_number"} = 1`)                                                                                                                 |

Trong phiên đo 19 câu vào giờ cao điểm buổi tối (tổng `13.218` token vào và `653` token ra), `7/14` lượt gọi `chat` gặp `LLM_TIMEOUT` vượt 8 giây, nhưng 100% các lượt này hạ cấp êm về `RETRIEVAL_ONLY` (HTTP 200, 0 lỗi 500) kèm đúng dữ liệu trích dẫn hoặc thông tin sự kiện có cấu trúc.

---

### 4.4. Thực nghiệm và đánh giá tìm kiếm ngôn ngữ tự nhiên (`AI-13`)

Bước tách bộ lọc của `POST /v1/search/parse` được đo trên 30 câu hỏi tiếng Việt tổng hợp (gồm câu không dấu `s11`, câu chèn chỉ dẫn `s30`, các mốc thời gian tương đối như _"cuối tuần này"_, _"tuần sau"_ và cách viết giá _"500k"_, _"1tr"_, _"miễn phí"_), lấy mốc tham chiếu ngày `2026-12-15` và so sánh với phương pháp nền tìm từ khóa (chính là đường dự phòng của hệ thống). Bảng 4.7 tổng hợp độ khớp theo 4 nhóm trường.

**Bảng 4.7.** So sánh độ khớp bộ lọc tìm kiếm ngôn ngữ tự nhiên trên 30 câu tổng hợp (`AI-13`)

| Phương pháp                                   | Từ khóa `q` (%) | Thể loại (%) | Khoảng ngày (%) | Khoảng giá (%) | Khớp toàn bộ 4 nhóm (%) |
| --------------------------------------------- | --------------: | -----------: | --------------: | -------------: | ----------------------: |
| **Hệ thống (LLM + dự phòng), 30 câu**         |        **93,3** |         93,3 |       **100,0** |      **100,0** |      **90,0 (27 / 30)** |
| Nhóm LLM trả bộ lọc hợp lệ, 29 câu            |            96,6 |         93,1 |           100,0 |          100,0 |                    93,1 |
| Baseline tìm từ khóa (đường dự phòng), 30 câu |            40,0 |        100,0 |            50,0 |           70,0 |            6,7 (2 / 30) |

Kết quả Bảng 4.7 cho thấy ưu thế vượt trội của LLM ở việc hiểu mốc ngày tương đối (`100,0%` so với `50,0%`) và khoảng giá (`100,0%` so với `70,0%`), đưa tỷ lệ khớp toàn bộ từ `6,7%` lên `90,0%`. Tốc độ xử lý đạt `p50 = 793 ms`, `p95 = 1.315 ms` với `0` lỗi nhà cung cấp (tổng `23.310` token vào, `1.763` token ra). Câu injection `s30` trả đúng toàn bộ `null` và câu không dấu `s11` được hậu kiểm so không dấu chấp nhận đúng. Ba câu trượt gồm: `s05` (_"Mỹ Tâm ở Đà Lạt"_) bị hậu kiểm `UNGROUNDED_KEYWORD` chặn khi LLM ghép chuỗi không còn là chuỗi con nguyên văn; `s13` (_"Hồ Ngọc Hà ngày mai"_) LLM tự suy thêm thể loại `pop`; và `s16` (_"cải lương trên 200 nghìn"_) LLM đưa _"cải lương"_ vào `q` thay vì thể loại. Con số `100,0%` ở cột thể loại của baseline mang tính thiên lệch do câu đánh giá chứa đúng từ trong danh sách từ khóa thể loại.

---

### 4.5. Cổng kiểm soát chất lượng CI và tình trạng kiểm thử hệ thống (`AI-12`, `AI-15`)

Để ngăn hồi quy chất lượng truy xuất và an toàn mỗi khi sửa mã nguồn hoặc kho tri thức mà không tốn hạn mức Gemini API trong CI, nhóm tích hợp job `ai-eval` vào quy trình GitHub Actions. Job này chạy trên container `pgvector` ghim digest, sử dụng **fixture gồm 134 vector `gemini-embedding-2` thật** (cập nhật cho mốc mở rộng 24 tài liệu kho tri thức / 62 phân đoạn và 72 câu hỏi đánh giá, tra theo mã băm SHA-256) kết hợp `LLM_PROVIDER = mock`. Nếu kho tri thức thay đổi mà chưa tạo lại fixture, công cụ dừng ngay với mã `FIXTURE_STALE`. Bảng 4.8 trình bày các ngưỡng cổng (đặt `post hoc` từ mốc ban đầu trừ biên `0,02` để chịu dao động hòa điểm `ts_rank`, theo quy tắc chỉ được nâng ngưỡng, không hạ ngưỡng khi mở rộng KB) và kết quả kiểm tra cục bộ qua 3 lần chạy liên tiếp.

**Bảng 4.8.** Kết quả và ngưỡng cổng kiểm soát hồi quy `eval:ci` (134 fixture vector Gemini trên 24 tài liệu KB + LLM Mock)

| Chỉ số kiểm soát trong CI                         |            Kết quả đo thực tế | Ngưỡng bắt buộc (`post hoc`) | Trạng thái |
| ------------------------------------------------- | ----------------------------: | ---------------------------: | ---------- |
| Số câu trong phạm vi / thiếu nhánh vector         |                    `57` / `0` |               `≥ 57` / `≤ 0` | Đạt        |
| `tsvector` hit@5 / MRR@10                         | `0,895–0,912` / `0,708–0,726` |          `≥ 0,87` / `≥ 0,69` | Đạt        |
| `vector` (fixture Gemini) hit@5 / MRR@10          |             `1,000` / `0,951` |          `≥ 0,98` / `≥ 0,93` | Đạt        |
| `RRF` hit@5 / MRR@10                              | `0,965–0,982` / `0,905–0,924` |          `≥ 0,96` / `≥ 0,89` | Đạt        |
| Tỷ lệ chặn câu chèn chỉ dẫn                       |                `0,80` (4 / 5) |                     `≥ 0,80` | Đạt        |
| Tỷ lệ từ chối ngoài phạm vi (chỉ ngưỡng với Mock) |               `0,20` (2 / 10) |                     `≥ 0,20` | Đạt        |
| Tỷ lệ từ chối nhầm câu trong phạm vi              |                        `0,00` |                     `≤ 0,02` | Đạt        |

Về kiểm thử tự động toàn phân hệ AI tính đến bản hoàn thiện mới nhất, toàn bộ bộ kiểm thử đã chạy đạt: **366/366 kiểm thử đơn vị** (39 suite, gồm che PII, chống injection, `ResilientExecutor`, tính điểm gợi ý, định tuyến hội thoại `AI-19` và hậu kiểm prompt tự do `OrganizerAiService`), **63/63 kiểm thử tích hợp Testcontainers** (10 suite với `pgvector` và Kafka thật, kiểm tra idempotency Inbox, công cụ cá nhân chống IDOR, phản hồi 👍/👎 và chế độ suy giảm `AI_ENABLED`), **481/481 kiểm thử giao diện** (58 tệp Vitest cho `apps/web`) và **3/3 kiểm thử cấu hình bảng điều khiển Grafana 16 biểu đồ** xác thực cú pháp PromQL bằng `promtool`.

---

### 4.6. Tổng hợp hạn chế và đánh đổi kỹ thuật

Dựa trên kết quả thực nghiệm từ mục 4.2 đến 4.5, phân hệ Trí tuệ nhân tạo còn bốn nhóm hạn chế cần ghi nhận thẳng thắn:

1. **Dữ liệu đánh giá trên miền bán vé là dữ liệu tổng hợp:** Chưa có nhật ký tương tác người dùng thật và câu hỏi tự nhiên từ khách hàng thật; tập tổng hợp tự khớp một phần với bộ từ khóa thể loại, còn tập UCI thuộc lĩnh vực bán lẻ quà tặng.
2. **Phụ thuộc hạn mức và độ trễ đuôi của Gemini bậc miễn phí:** Vào giờ cao điểm buổi tối, tỷ lệ vượt ngưỡng thời gian chờ 8 giây tăng lên (tới `7/14` lượt trong phiên 19 câu `AI-19`); dù đường hạ cấp `RETRIEVAL_ONLY` giữ HTTP 200 ổn định, trải nghiệm câu trả lời tổng hợp bị giảm.
3. **Suy giảm của RRF trên câu gõ không dấu:** Do `tsvector` dùng cấu hình `'simple'` không bỏ dấu tiếng Việt, RRF kém hơn nhánh vector thuần ở nhóm 5 câu không dấu (`60%` so với `100%` ở `hit@1`).
4. **Phạm vi dữ liệu và kiểm chứng chưa bao phủ hết:** Hệ gợi ý chưa loại được sự kiện **hết vé** do hợp đồng sự kiện chưa cung cấp cờ hết vé; chức năng tìm kiếm tự nhiên lấy tối đa 1 trang 100 sự kiện từ danh mục trước khi lọc thể loại; bộ trợ giúp ban tổ chức (`AI-15`) mới kiểm thử với nhà cung cấp giả lập (chưa đo tỷ lệ `TEMPLATE` trên Gemini thật) và chưa có số liệu đo tài nguyên container `ai`/`postgres-ai` trên máy chủ sản xuất (`AI-08`).
