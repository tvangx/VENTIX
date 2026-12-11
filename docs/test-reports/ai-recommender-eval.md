# Đánh giá offline recommender (AI-04)

- **Ngày chạy:** 2026-12-10 · **Code:** nhánh `feat/ai-ai04-reco-offline-eval`, chạy lại sau review ở commit `d8a4d24` (số liệu không đổi so với lần chạy đầu ở `78b0468`) · **Máy:** Windows 11, Node 20, chạy local
- **Đối tượng:** gợi ý "tương tự" của AI-03 (`services/ai/src/modules/recommend/scoring.ts`, điểm lai `α·content + β·cooccurrence + γ·popularity`) và bộ suy luận thể loại (`category.ts`).
- **Bổ sung AI-10 (2026-12-11):** mục 3.4 "Dành cho bạn", HR@K theo người dùng. Chạy trên nhánh `feat/ai-ai10-for-you-reco` bằng cùng lệnh ở mục 1. Hai file JSON có thêm khóa `forYou`; mọi số liệu của AI-04 trong JSON được giữ nguyên (đã so khớp với bản trên `main`).
- **Kết quả thô (JSON):** [ai-recommender-eval.synthetic.json](ai-recommender-eval.synthetic.json), [ai-recommender-eval.uci.json](ai-recommender-eval.uci.json).

## 1. Cách chạy lại

```bash
# Dữ liệu tổng hợp (có sẵn trong repo, khoảng 15 giây)
pnpm --filter @ticketing/ai eval:reco --dataset synthetic --out ../../docs/test-reports/ai-recommender-eval.synthetic.json

# UCI Online Retail II: tải online_retail_II.xlsx từ https://archive.ics.uci.edu/dataset/502/online+retail+ii
# đặt vào services/ai/data/uci/ (thư mục bị gitignore), rồi chạy (khoảng 2,5 phút)
pnpm --filter @ticketing/ai eval:reco --dataset uci --out ../../docs/test-reports/ai-recommender-eval.uci.json
```

Công cụ chỉ tính trong bộ nhớ: không đọc DB, không gọi Gemini, không cần khóa API. Cùng dữ liệu và seed thì cùng kết quả (đã chạy synthetic 2 lần, số liệu trùng khớp).

| Tham số                      | Giá trị                                                                                     |
| ---------------------------- | ------------------------------------------------------------------------------------------- |
| Seed sinh tương tác tổng hợp | `20261212` (persona lấy với seed `20261210`, AI-02)                                         |
| Seed baseline Random         | `42`                                                                                        |
| K                            | 5 và 10                                                                                     |
| Grid                         | 66 bộ α/β/γ ≥ 0, tổng bằng 1, bước 0,1                                                      |
| Hàng xóm tính sẵn mỗi item   | top 50 theo content ∪ top 50 theo đồng mua                                                  |
| Lịch sử dùng để chấm điểm    | tối đa 20 item gần nhất của người dùng                                                      |
| Lọc UCI                      | sản phẩm có ≥ 20 khách mua; khách có 5–200 sản phẩm khác nhau; mã sản phẩm bắt đầu 5 chữ số |

## 2. Phương pháp

- **Leave-last-out hai tầng.** Với mỗi người dùng, item cuối theo thời gian là **test**. Trên phần còn lại, item áp chót là **validation**. Grid α/β/γ chỉ chọn trên validation, mục test không dùng để chọn tham số (AI_PLAN §8). Lặp lại cùng một item chỉ tính lần đầu, và item đã tương tác bị loại khỏi danh sách gợi ý.
- **Bốn phương pháp:**
  - Random: chọn ngẫu nhiên trong các item chưa tương tác.
  - Popularity: số lượt trong train.
  - Content: chỉ cosine TF-IDF, tức α/β/γ = 1/0/0.
  - Hybrid: công thức của AI-03, chạy với bộ mặc định 0,6/0,3/0,1 và với bộ do grid chọn.
- **Cách tính điểm cho Content và Hybrid:** điểm của một ứng viên là điểm lai lớn nhất của nó so với các item trong lịch sử người dùng. Ứng viên có điểm 0 bị bỏ, nên baseline Content không lấy hàng xóm chỉ có đồng mua. Nếu thiếu ứng viên thì bù bằng Popularity, giống chuỗi cold start ở production (`pickWithFallback`). Từng thành phần điểm (content, đồng mua, popularity) dùng đúng công thức của production; unit test `grid.spec.ts` so khớp với `cosineSparse` và `cooccurrenceScores`.
- **Chỉ số:**
  - Mỗi người dùng chỉ giữ lại 1 item, nên **R@K = HR@K** và **P@K = HR@K / K**. Hai chỉ số này vẫn được ghi ra theo đúng tiêu chí xong.
  - MRR tính đến hạng 10.
  - Coverage@10 = số item khác nhau xuất hiện trong mọi top-10, chia cho tổng số item.

## 3. Kết quả

### 3.1 Dữ liệu TỔNG HỢP (persona × nghệ sĩ Wikidata) — `synthetic=true`, seed 20261212

Có 300 item, 500 persona, 4.943 tương tác; 500 người dùng được test. Có 349/500 persona có sở thích suy ra được từ văn bản; số còn lại được gán thể loại ngẫu nhiên theo seed.

**Test:**

| Phương pháp                        | HR@5 (%) | HR@10 (%) | P@5 (%) | P@10 (%) | R@5 (%) | R@10 (%) | MRR@10 | Coverage@10 (%) |
| ---------------------------------- | -------- | --------- | ------- | -------- | ------- | -------- | ------ | --------------- |
| Random                             | 1,60     | 3,40      | 0,32    | 0,34     | 1,60    | 3,40     | 0,0122 | 100,00          |
| Popularity                         | 7,00     | 12,60     | 1,40    | 1,26     | 7,00    | 12,60    | 0,0380 | 5,67            |
| Content (TF-IDF)                   | 2,80     | 8,40      | 0,56    | 0,84     | 2,80    | 8,40     | 0,0207 | 75,00           |
| Hybrid mặc định (0,6/0,3/0,1)      | 10,60    | 17,60     | 2,12    | 1,76     | 10,60   | 17,60    | 0,0741 | 66,33           |
| **Hybrid theo grid (0,1/0,7/0,2)** | 16,40    | 22,80     | 3,28    | 2,28     | 16,40   | 22,80    | 0,1098 | 42,00           |

**Grid trên validation (500 người dùng):**

| α/β/γ                  | HR@5 (%) | HR@10 (%) | MRR@10 | Coverage@10 (%) |
| ---------------------- | -------- | --------- | ------ | --------------- |
| 0,6/0,3/0,1 (mặc định) | 12,00    | 17,60     | 0,0763 | 71,67           |
| **0,1/0,7/0,2** (chọn) | 19,20    | 26,20     | 0,1306 | 50,33           |
| 0,3/0,6/0,1            | 18,20    | 25,80     | 0,1227 | 70,33           |
| 0,2/0,7/0,1            | 18,00    | 25,60     | 0,1267 | 76,33           |
| 0,0/0,8/0,2            | 19,20    | 25,60     | 0,1245 | 57,00           |
| 0,0/0,7/0,3            | 17,20    | 25,60     | 0,1185 | 30,33           |

### 3.2 UCI Online Retail II (giao dịch THẬT, `domain=retail`, CC BY 4.0)

Đọc cả hai sheet (2009–2010 và 2010–2011), được 802.693 dòng mua hợp lệ. Sau khi bỏ trùng và lọc còn 3.282 sản phẩm, 4.987 khách, 285.059 lượt (khách, sản phẩm); 4.987 khách được test. Văn bản của item là mô tả sản phẩm (tiếng Anh). Thứ tự thời gian lấy theo số hóa đơn, vì số hóa đơn tăng dần theo thời gian.

**Test:**

| Phương pháp                        | HR@5 (%) | HR@10 (%) | P@5 (%) | P@10 (%) | R@5 (%) | R@10 (%) | MRR@10 | Coverage@10 (%) |
| ---------------------------------- | -------- | --------- | ------- | -------- | ------- | -------- | ------ | --------------- |
| Random                             | 0,06     | 0,14      | 0,01    | 0,01     | 0,06    | 0,14     | 0,0004 | 100,00          |
| Popularity                         | 2,09     | 3,87      | 0,42    | 0,39     | 2,09    | 3,87     | 0,0122 | 0,82            |
| Content (TF-IDF)                   | 8,02     | 13,01     | 1,60    | 1,30     | 8,02    | 13,01    | 0,0464 | 72,46           |
| Hybrid mặc định (0,6/0,3/0,1)      | 11,69    | 17,47     | 2,34    | 1,75     | 11,69   | 17,47    | 0,0742 | 72,46           |
| **Hybrid theo grid (0,2/0,8/0,0)** | 14,64    | 20,83     | 2,93    | 2,08     | 14,64   | 20,83    | 0,0972 | 70,48           |

**Grid trên validation (4.987 người dùng):**

| α/β/γ                  | HR@5 (%) | HR@10 (%) | MRR@10 | Coverage@10 (%) |
| ---------------------- | -------- | --------- | ------ | --------------- |
| 0,6/0,3/0,1 (mặc định) | 11,75    | 17,35     | 0,0733 | 73,46           |
| **0,2/0,8/0,0** (chọn) | 15,24    | 21,88     | 0,0972 | 70,87           |
| 0,1/0,9/0,0            | 15,42    | 21,80     | 0,0983 | 69,59           |
| 0,2/0,7/0,1            | 14,76    | 21,76     | 0,0956 | 68,13           |
| 0,0/1,0/0,0            | 15,52    | 21,72     | 0,0982 | 67,82           |
| 0,1/0,8/0,1            | 15,18    | 21,60     | 0,0971 | 66,09           |

### 3.3 Suy luận thể loại so với nhãn Wikidata (P136) — catalog tổng hợp, 277 item có nhãn

Bộ suy luận là `inferCategories` chỉ dùng luật từ khóa; chạy offline nên không có embedding và không có bước tâm cụm. Nhãn thật là slug ánh xạ từ QID P136 qua `categories.wikidata_ids`.

| Văn bản đầu vào                        | Gán được (%) | Accuracy (%) | Accuracy, đúng một nhãn bất kỳ (%) | Macro-F1 | Baseline lớp đa số (%) |
| -------------------------------------- | ------------ | ------------ | ---------------------------------- | -------- | ---------------------- |
| Mô tả như seed (có dòng "Thể loại: …") | 100,00       | 95,67        | 99,64                              | 0,8862   | 53,07 (`pop`)          |
| Chỉ tên nghệ sĩ                        | 0,00         | 0,00         | 0,00                               | 0,0000   | 53,07 (`pop`)          |

### 3.4 "Dành cho bạn" (AI-10): HR@K theo người dùng

**Cách đo:**

- Đối tượng là hàm production `rankForYou` (`services/ai/src/modules/recommend/for-you.ts`), cũng là hàm mà `GET /v1/recommendations/me` gọi.
- Split leave-last-out giống mục 2, chỉ đo trên tập test.
- **Hàng xóm:** mô phỏng `item_neighbors`. Mỗi item giữ top 20 (`NEIGHBORS_PER_ITEM`) theo điểm lai, chỉ lấy cặp có content hoặc đồng mua lớn hơn 0.
- **Hạt giống:** 20 item gần nhất trong lịch sử.
- **Dự phòng:** lần lượt là thịnh hành trong thể loại ưa thích, thịnh hành chung, rồi item chưa ai tương tác.
  - Thể loại: tập tổng hợp dùng luật từ khóa; UCI không có thể loại.
  - Thịnh hành tính theo số lượt trong train.
- **Lý do** lấy từ thành phần trội của điểm lai: α·content cho ra `SIMILAR_TO`, β·đồng mua cho ra `ALSO_BOUGHT`.

**Test, dữ liệu TỔNG HỢP** (`synthetic=true`, seed 20261212, 500 người dùng):

| Cấu hình                        | HR@5 (%) | HR@10 (%) | P@5 (%) | P@10 (%) | R@5 (%) | R@10 (%) | MRR@10 | Coverage@10 (%) |
| ------------------------------- | -------- | --------- | ------- | -------- | ------- | -------- | ------ | --------------- |
| Trọng số mặc định (0,6/0,3/0,1) | 10,60    | 17,60     | 2,12    | 1,76     | 10,60   | 17,60    | 0,0741 | 66,33           |
| Trọng số grid (0,1/0,7/0,2)     | 16,40    | 22,80     | 3,28    | 2,28     | 16,40   | 22,80    | 0,1098 | 42,00           |

**Test, UCI Online Retail II** (giao dịch THẬT, `domain=retail`, 4.987 người dùng):

| Cấu hình                        | HR@5 (%) | HR@10 (%) | P@5 (%) | P@10 (%) | R@5 (%) | R@10 (%) | MRR@10 | Coverage@10 (%) |
| ------------------------------- | -------- | --------- | ------- | -------- | ------- | -------- | ------ | --------------- |
| Trọng số mặc định (0,6/0,3/0,1) | 11,69    | 17,47     | 2,34    | 1,75     | 11,69   | 17,47    | 0,0742 | 72,46           |
| Trọng số grid (0,2/0,8/0,0)     | 14,64    | 20,83     | 2,93    | 2,08     | 14,64   | 20,83    | 0,0972 | 70,48           |

**HR@10 (%) theo độ dài lịch sử trong train:**

| Tập, cấu hình        | 1–2 item | 3–5 item      | 6–10 item     | > 10 item       |
| -------------------- | -------- | ------------- | ------------- | --------------- |
| Tổng hợp, mặc định   | — (n=0)  | 16,00 (n=100) | 20,27 (n=222) | 15,17 (n=178)   |
| Tổng hợp, grid       | — (n=0)  | 29,00 (n=100) | 22,97 (n=222) | 19,10 (n=178)   |
| UCI (thật), mặc định | — (n=0)  | 30,25 (n=162) | 25,80 (n=438) | 16,16 (n=4.387) |
| UCI (thật), grid     | — (n=0)  | 33,95 (n=162) | 32,19 (n=438) | 19,22 (n=4.387) |

**Phân bố lý do trong các vị trí top-10** (chạy lại sau review AI-10, xếp hạng và HR không đổi):

- Lý do lấy theo thành phần đóng góp lớn nhất trong ba thành phần α·content, β·đồng mua, γ·popularity.
- Khi γ·popularity trội, lý do là `TRENDING` và không có mốc.
- Lý do `ALSO_BOUGHT` chỉ được dùng khi có ít nhất 3 người mua chung (`MIN_CO_BUYERS_FOR_REASON`). Dưới ngưỡng, lý do lùi về thành phần lớn hơn trong hai thành phần còn lại.

| Tập, cấu hình        | Lý do cá nhân (%) | `SIMILAR_TO` (%) | `ALSO_BOUGHT` (%) | `CATEGORY` / `TRENDING` / `UPCOMING` (%) |
| -------------------- | ----------------- | ---------------- | ----------------- | ---------------------------------------- |
| Tổng hợp, mặc định   | 99,26             | 91,28            | 7,98              | 0 / 0,74 / 0                             |
| Tổng hợp, grid       | 72,22             | 0,52             | 71,70             | 0 / 27,78 / 0                            |
| UCI (thật), mặc định | 99,90             | 99,30            | 0,60              | 0 / 0,10 / 0                             |
| UCI (thật), grid     | 100,00            | 0,09             | 99,91             | 0 / 0 / 0                                |

**Nhận xét:**

- **Số liệu trùng với dòng "Hybrid" ở mục 3.1 và 3.2 tới chữ số cuối.** Trên tập tổng hợp, chúng tôi đã so từng danh sách top-10: cả 500/500 người dùng đều cho danh sách giống hệt, với cả hai bộ trọng số. Trên UCI chưa so từng danh sách, chỉ thấy các chỉ số tổng hợp trùng nhau. Đây là điều có thể suy ra từ cách tính:
  - Giả sử ứng viên c nằm trong top-10 và có mốc là s.
  - Mọi hàng xóm của s có điểm cao hơn c đều đứng trên c trong danh sách cuối.
  - Do đó c luôn nằm trong top 20 hàng xóm của s. Ngoại lệ duy nhất là khi ít nhất 10 hàng xóm đứng trên c của s đã có trong lịch sử người dùng.
  - Hệ quả: việc production chỉ lưu 20 hàng xóm không làm giảm HR@10, và số đo của AI-04 cũng áp dụng được cho API `/me`.
- **Người dùng có lịch sử dài (> 10 item) có HR@10 thấp hơn nhóm 6–10 item ở mọi cấu hình.** Trên UCI và với bộ grid của tập tổng hợp, nhóm 3–5 item cao nhất. Trên tập tổng hợp với bộ mặc định, nhóm 3–5 item (16,00%, n=100) chỉ hơn nhóm > 10 item (15,17%) 0,8 điểm phần trăm, mức chênh này nằm trong nhiễu của một lần chạy, và nhóm 6–10 item mới cao nhất (20,27%). Chúng tôi chưa xác minh nguyên nhân. Một giả thuyết: lịch sử càng dài thì sở thích càng phân tán, trong khi gợi ý chỉ dựa trên 20 item gần nhất.
- **Loại lý do phụ thuộc vào trọng số.**
  - Với bộ mặc định, phần lớn lý do là "Vì bạn đã xem/mua X" (thành phần nội dung trội).
  - Với bộ grid của tập tổng hợp (0,1/0,7/0,2), 71,70% vị trí là "Người mua X cũng mua". 27,78% là `TRENDING`, vì γ·popularity lớn hơn cả hai thành phần còn lại.
  - Với bộ grid của UCI (γ = 0), gần như mọi lý do là đồng mua.
  - Nếu đổi `DEFAULT_WEIGHTS` theo gợi ý ở mục 4, giao diện sẽ hiển thị lý do khác hẳn.
- **Ngưỡng 3 người mua chung** chỉ đổi lý do, không đổi thứ hạng. Trên hai tập đánh giá, ngưỡng này ít khi được kích hoạt, vì dữ liệu dày: UCI chỉ giữ sản phẩm có ít nhất 20 khách mua. Ở catalog thật còn thưa, ngưỡng sẽ được kích hoạt thường xuyên hơn.
- Mọi người dùng được test đều có ít nhất 3 item trong train, nên dự phòng (`CATEGORY`, `TRENDING`, `UPCOMING`) chưa được dùng lần nào. Xem mục Giới hạn.

## 4. Nhận xét

- Trên cả hai tập, Hybrid đều hơn ba baseline. Trên UCI (giao dịch thật), Hybrid mặc định đạt HR@10 17,47% so với Content 13,01% và Popularity 3,87%.
- Grid trên cả hai tập đều chọn **β lớn** (0,7–0,8): đồng mua là tín hiệu mạnh nhất. Bộ được chọn trên validation cũng cho kết quả tốt hơn trên test: tập tổng hợp từ 17,60% lên 22,80%, UCI từ 17,47% lên 20,83%. Như vậy chênh lệch không phải do quá khớp với tập validation.
- Đổi lại, β lớn làm coverage giảm. Trên tập tổng hợp, coverage@10 giảm từ 66% xuống 42%. Popularity có coverage rất thấp (UCI 0,82%), đúng với rủi ro thiên lệch phổ biến nêu ở AI_PLAN §9.
- Trên tập tổng hợp, Content thua Popularity. Mô tả sự kiện gần như giống nhau ("Đêm nhạc của … Thể loại: …"), nên TF-IDF chủ yếu phân biệt theo tên nghệ sĩ.
- Kết quả này **chưa đủ** để đổi `DEFAULT_WEIGHTS`. Grid chỉ chạy một lần với một seed, nhiều bộ trọng số gần như hòa nhau (validation tổng hợp: HR@10 26,2% so với 25,8% và 25,6%), và catalog thật mới có ít lượt mua nên đồng mua còn thưa hơn hai tập đánh giá. Việc này ghi ở "Việc theo sau".

## 5. Giới hạn (bắt buộc đọc trước khi trích số)

- **Dữ liệu tổng hợp tự khớp với chính nó.**
  - Sở thích của persona được suy ra bằng chính bộ từ khóa thể loại mà hệ thống dùng.
  - Tương tác được sinh theo thể loại, độ phổ biến (`sitelinks` của Wikidata) và khoảng 30% nhiễu.
  - Vì vậy số liệu trên tập tổng hợp chỉ cho thấy thuật toán chạy đúng như thiết kế. Chúng **không** đo hành vi người dùng thật và không được trình bày như dữ liệu thật.
- **Accuracy thể loại 95,67% là cao giả tạo.** Mô tả sự kiện seed có sẵn nhãn thể loại Wikidata dưới dạng văn bản, nên luật từ khóa gần như chỉ đọc lại nhãn. Khi chỉ có tên nghệ sĩ, luật không gán được item nào. Bước tâm cụm embedding (có ở production) không được đánh giá ở đây, nên bảng 3.3 chỉ đo **luật từ khóa**, chưa đo toàn bộ bộ suy luận thể loại.
- **Hàng xóm khác production.** Eval giữ tối đa 50 hàng xóm theo content và 50 theo đồng mua cho mỗi item; tập đồng mua được cắt theo số lượt mua chung trước khi chuẩn hóa. Production chỉ lưu 20 hàng xóm (`NEIGHBORS_PER_ITEM`) xếp theo điểm lai. Vì vậy câu "đúng công thức production" chỉ áp dụng cho từng thành phần điểm, không áp dụng cho danh sách hàng xóm cuối cùng.
- **Không có embedding.** Đánh giá offline không gọi Gemini, nên content chỉ là TF-IDF. Ở production, content là trung bình TF-IDF và embedding khi có embedding.
- **Popularity không suy giảm theo thời gian.** Offline dùng số lượt trong train, vì UCI kéo dài 2 năm nên half-life 72 giờ của production không có ý nghĩa ở đây.
- **UCI là bán lẻ quà tặng ở Anh, không phải bán vé.** Tập này chỉ kiểm chứng thuật toán đồng mua trên giao dịch thật. Ngưỡng lọc (≥ 20 khách mỗi sản phẩm, 5–200 sản phẩm mỗi khách) làm dữ liệu dày hơn catalog sự kiện thật. Ngưỡng lọc được tính trên toàn bộ dữ liệu trước khi tách test, nên lượt mua test cũng góp vào việc chọn sản phẩm và khách được giữ (cách làm phổ biến, nhưng có ảnh hưởng nhẹ tới phân bố).
- **Mỗi người dùng chỉ có 1 item test**, nên P@K và R@K suy trực tiếp từ HR@K. Các item mua trong cùng một hóa đơn có cùng thời điểm; thứ tự giữa chúng lấy theo thứ tự dòng trong file.
- Chỉ có một lần chạy với một seed, không có khoảng tin cậy.
- Trên UCI, Content và Hybrid mặc định có cùng coverage@10 (72,46%). Đây là số đo thật, chưa xác minh nguyên nhân.
- **"Dành cho bạn" (mục 3.4) chưa đo được trường hợp cold start.** Người dùng ít nhất có 3 item trong train:
  - tập tổng hợp sinh 5–15 lượt cho mỗi persona rồi bỏ lượt trùng; lịch sử train ngắn nhất đo được là 3 item;
  - UCI lọc khách có 5–200 sản phẩm.
    Vì vậy chuỗi dự phòng `CATEGORY` → `TRENDING` → `UPCOMING` chỉ được kiểm bằng unit test và integration test, chưa có số đo HR@K.
- Lịch sử offline chỉ có lượt mua. Ở production, lịch sử gồm cả lượt xem và click, và lượt mua được tính nặng hơn khi chọn thể loại ưa thích.
