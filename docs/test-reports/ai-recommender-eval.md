# Đánh giá offline recommender (AI-04)

- **Ngày chạy:** 2026-12-10 · **Code:** nhánh `feat/ai-ai04-reco-offline-eval`, chạy lại sau review ở commit `d8a4d24` (số liệu không đổi so với lần chạy đầu ở `78b0468`) · **Máy:** Windows 11, Node 20, chạy local
- **Đối tượng:** gợi ý "tương tự" của AI-03 (`services/ai/src/modules/recommend/scoring.ts`, điểm lai `α·content + β·cooccurrence + γ·popularity`) và bộ suy luận thể loại (`category.ts`).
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
