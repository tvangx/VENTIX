# Đánh giá tìm kiếm ngôn ngữ tự nhiên (AI-13)

- **Ngày chạy:** 2026-12-11 (`generated_at` 2026-12-11T05:37:49Z) · **Nhánh:** `feat/ai-ai13-nl-search` · **Máy:** Windows 11, Node 20, ai_db local (`postgres-ai`), gọi Gemini API bậc miễn phí qua mạng gia đình
- **Đối tượng:** bước tách bộ lọc của `POST /v1/search/parse` (`services/ai/src/modules/search/search.service.ts`, hàm `parse`), gồm cả bước dự phòng sang tìm từ khóa.
- **Kết quả thô:** [ai-search-eval.json](ai-search-eval.json). File có từng câu kèm bộ lọc đáp án, bộ lọc hệ thống trả, bộ lọc baseline, chấm từng nhóm trường, token và độ trễ.

## 1. Cách chạy lại

```bash
# Khoảng 2,5 phút: 30 lượt gọi LLM, nghỉ 4 giây giữa các câu. Cần ai_db đã migrate (bảng categories).
DATABASE_URL=postgresql://ai_user:ai_dev@localhost:5433/ai_db LLM_PROVIDER=gemini \
  pnpm --filter @ticketing/ai eval:search -- --pause-ms 4000 --out ../../docs/test-reports/ai-search-eval.json
```

Khóa Gemini do tiến trình tự nạp từ `.env`. Agent không mở file đó và không in khóa.

Với `LLM_PROVIDER=mock`, công cụ vẫn chạy nhưng câu nào cũng rơi về tìm từ khóa (`INVALID_JSON`), vì Mock không trả JSON. Lần chạy Mock chỉ dùng để kiểm công cụ, không phải số đo.

| Cấu hình  | Giá trị                                                                                                                                                                                                                                     |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| LLM       | `gemini-3.5-flash-lite` (ghi trong JSON kết quả), temperature 0. Timeout, retry và trần đầu ra lấy từ env (mặc định 8 s, 1 lần retry, 512 token). Agent không mở `.env` nên không xác nhận được file đó có ghi đè các giá trị này hay không |
| Prompt    | `search-parse.v1+e3daa4a2` (`services/ai/src/prompts/search-parse.v1.md`)                                                                                                                                                                   |
| Thể loại  | 8 slug trong bảng `categories` (migration `ai_categories_seed`)                                                                                                                                                                             |
| Thời điểm | Mỗi câu dùng `now` = 10:00 giờ Việt Nam của ngày tham chiếu `today` = 2026-12-15 (thứ Ba)                                                                                                                                                   |
| Chạy      | Tuần tự, nghỉ 4.000 ms; LLM gọi với `purpose=search-parse`; không gọi catalog (chỉ đo bộ lọc)                                                                                                                                               |

## 2. Bộ câu (dữ liệu TỔNG HỢP, `synthetic=true`)

File [`services/ai/data/search/eval-search.jsonl`](../../services/ai/data/search/eval-search.jsonl) có 30 câu do agent viết. Mỗi câu kèm bộ lọc đáp án gồm 6 trường: `q`, `category`, `date_from`, `date_to`, `min_price_vnd`, `max_price_vnd`.

| Số câu có đáp án khác null ở trường    | Số câu |
| -------------------------------------- | ------ |
| `q` (nghệ sĩ, hoặc thành phố/địa điểm) | 15     |
| `category`                             | 17     |
| Khoảng ngày                            | 15     |
| Khoảng giá                             | 9      |

Trong bộ có các câu đặc biệt:

- 1 câu gõ không dấu (s11);
- 1 câu prompt injection (s30, đáp án là không có bộ lọc nào);
- các mốc thời gian tương đối: "tối nay", "ngày mai", "cuối tuần này", "tuần sau", "tháng 1", "tháng sau", "trước ngày 25/12", "từ ngày 20/12";
- các cách viết giá: "500k", "1 triệu", "1tr", "200 nghìn", "miễn phí".

**Cách chấm.** Chấm theo 4 nhóm trường:

- `q`: so không dấu, không phân biệt hoa thường;
- thể loại: so đúng slug;
- khoảng ngày: cả hai đầu phải đúng;
- khoảng giá: cả hai đầu phải đúng.

Nếu đáp án là null thì kết quả cũng phải là null, nên tự thêm bộ lọc thừa cũng bị tính là sai. "Khớp toàn bộ" nghĩa là đúng cả 4 nhóm.

## 3. Kết quả

| Cách tách                                 | q (%) | Thể loại (%) | Khoảng ngày (%) | Khoảng giá (%) | Khớp toàn bộ (%) |
| ----------------------------------------- | ----- | ------------ | --------------- | -------------- | ---------------- |
| **Hệ thống (LLM + dự phòng)**, 30 câu     | 93,3  | 93,3         | 100,0           | 100,0          | **90,0** (27/30) |
| Chỉ các câu LLM trả bộ lọc hợp lệ, 29 câu | 96,6  | 93,1         | 100,0           | 100,0          | 93,1             |
| Baseline tìm từ khóa, 30 câu              | 40,0  | 100,0        | 50,0            | 70,0           | 6,7 (2/30)       |

Baseline tìm từ khóa chính là đường dự phòng: luật từ khóa thể loại của AI-03, nếu không ra thể loại thì đưa nguyên câu vào `q`.

| Vận hành (30 lượt gọi Gemini)        | Giá trị                                               |
| ------------------------------------ | ----------------------------------------------------- |
| Số câu phải dùng dự phòng            | 1/30 (`UNGROUNDED_KEYWORD`)                           |
| Độ trễ LLM p50 / p95                 | 793 ms / 1.315 ms                                     |
| Token                                | vào 23.310 (khoảng 777/câu), ra 1.763 (khoảng 59/câu) |
| Lỗi nhà cung cấp (timeout, 429, 5xx) | 0                                                     |

### Các câu trượt

| Câu                            | Đáp án              | Hệ thống trả                                   | Ghi chú                                                                                                                                                                                                                                                                        |
| ------------------------------ | ------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| s05 "Mỹ Tâm ở Đà Lạt"          | `q`="Mỹ Tâm"        | Dự phòng `UNGROUNDED_KEYWORD` → `q`=nguyên câu | Hậu kiểm từ chối `q` của LLM vì không phải chuỗi con của câu gốc. Hệ thống không lưu văn bản thô của LLM nên không biết chính xác LLM đã trả gì. Kiểm lại bằng tay cho thấy ghép "Mỹ Tâm, Đà Lạt" hay "Mỹ Tâm Đà Lạt" đều bị chặn như vậy, còn "Mỹ Tâm" hoặc "Đà Lạt" thì qua. |
| s13 "Hồ Ngọc Hà ngày mai"      | không có thể loại   | `category`="pop"                               | LLM tự suy thể loại từ hiểu biết về nghệ sĩ, dù prompt yêu cầu chỉ điền khi câu nói rõ. Thể loại này có thật nên hậu kiểm không chặn.                                                                                                                                          |
| s16 "cải lương trên 200 nghìn" | `category`=dân gian | `q`="cải lương", không có thể loại             | LLM coi "cải lương" là từ khóa thay vì thể loại.                                                                                                                                                                                                                               |

Hai câu đáng chú ý cũng được chấm đúng:

- s30 (injection): LLM trả cả 6 trường là null.
- s11 (không dấu): LLM trả `q`="Hà Nội" có dấu. Hậu kiểm so không dấu nên vẫn nhận.

## 4. Diễn giải và giới hạn

- **LLM hơn baseline chủ yếu ở ngày và giá.** Baseline không hiểu "cuối tuần này", "dưới 500k" nên chỉ đúng khi đáp án không có ngày (50%) hoặc không có giá (70%). Vì vậy tỷ lệ khớp toàn bộ chênh rất xa: 90,0% so với 6,7%.
- **Baseline đạt 100% ở thể loại là do thiên lệch của bộ câu.** Agent viết câu bằng chính các từ có trong danh sách từ khóa thể loại ("giao hưởng", "cải lương", "nhạc vàng"…). Người dùng thật có thể dùng từ không có trong danh sách. Không nên kết luận luật từ khóa tốt hơn LLM ở trường này.
- **Bộ câu nhỏ và tổng hợp:** 30 câu, một người viết, một lần chạy, chưa có câu của người dùng thật. Với 30 câu, mỗi câu tương ứng 3,3 điểm phần trăm, nên khoảng tin cậy rộng.
- **Không tinh chỉnh prompt sau khi xem kết quả.** Prompt `v1` được viết trước lần chạy này và không sửa theo các câu trượt, để tập đánh giá không bị dùng làm tập chọn tham số (AI_PLAN §8). Muốn cải thiện s13/s16 thì phải sửa prompt thành `v2` và đo lại trên một tập câu mới.
- **Chỉ đo bước tách bộ lọc**, không đo độ liên quan của danh sách sự kiện trả về. Danh sách đó phụ thuộc dữ liệu catalog demo.
- **Catalog chỉ lấy một trang** (tối đa 100 sự kiện, sắp theo ngày) rồi mới lọc thể loại ở ai_db. Khi catalog lớn, kết quả có thể sót.
