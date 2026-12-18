# 18 — AI: hệ gợi ý lai

## Cần biết trước

- [02 nhóm K](02_NEN_TANG_KIEN_THUC.md): TF-IDF, cosine, vector nhúng (embedding), lọc cộng tác item–item, cold start, HR@K/MRR/Coverage, leave-last-out.

**Ba câu tự kiểm:**

1. Vì sao TF-IDF dùng `1 + ln tf` thay vì `tf`?
2. Ochiai `n_ab / √(n_a·n_b)` khác việc đếm thô `n_ab` ở chỗ nào?
3. Với chu kỳ bán rã 72 h, một lượt mua cách đây 6 ngày còn bao nhiêu trọng số?

## Tóm tắt 30 giây

Một job nền chạy **mỗi 600 s**, tính **trước** top 20 "hàng xóm" cho mỗi sự kiện hoặc vật phẩm theo điểm lai `0,6·content + 0,3·đồng mua + 0,1·thịnh hành`, rồi lưu vào `item_neighbors`. Các thành phần:

- **content** = trung bình cosine TF-IDF (âm tiết + bigram, NFC, chữ thường) và cosine embedding 768 chiều (Gemini); thiếu embedding thì chỉ dùng TF-IDF;
- **đồng mua** = Ochiai trên số người mua phân biệt;
- **thịnh hành** = tổng có trọng số (mua 3, nhấp 2, xem 1) suy giảm `2^(−tuổi/72h)` trong 30 ngày, chuẩn hóa theo max.

API gợi ý chỉ đọc bảng đã tính sẵn. Khi thiếu dữ liệu (cold start) thì lùi dần: thể loại ưa thích → thịnh hành → sắp diễn ra. Đánh giá ngoại tuyến trên **UCI Online Retail II** (giao dịch thật) và dữ liệu tổng hợp: hybrid mặc định HR@10 = 17,47% so với Popularity 3,87% và Random 0,14%.

## Bản chất

| Phương án                                 | Ưu                                                     | Nhược                                           | Ventix                                                       |
| ----------------------------------------- | ------------------------------------------------------ | ----------------------------------------------- | ------------------------------------------------------------ |
| Chỉ phổ biến                              | Đơn giản, cold start tốt                               | Ai cũng thấy như nhau, thiên lệch phổ biến      | Dùng làm thành phần γ nhỏ và làm dự phòng                    |
| Chỉ nội dung                              | Xử lý được item mới                                    | Lặp đặc trưng hẹp; TF-IDF bỏ sót từ đồng nghĩa  | α, có thêm embedding để bắt nghĩa                            |
| Lọc cộng tác (user–user, ma trận phân rã) | Bắt sở thích ẩn                                        | Cần dữ liệu dày; cold start kém; huấn luyện tốn | Chọn dạng **item–item đồng mua** (đơn giản, giải thích được) |
| Deep learning (two-tower…)                | Mạnh                                                   | Cần dữ liệu lớn và GPU                          | Không phù hợp quy mô đồ án                                   |
| **Lai tuyến tính, tính sẵn**              | Giải thích được ("vì bạn xem X"), nhanh, không cần GPU | O(n²) mỗi lần tính; trọng số cố định            | **Chọn**                                                     |

**Vì sao tính sẵn (offline) thay vì tính lúc request?** Trang sự kiện được xem nhiều hơn rất nhiều so với tần suất catalog thay đổi. Tính một lần mỗi 10 phút rồi đọc bằng một câu SELECT thì API nhanh và không phụ thuộc Gemini lúc người dùng truy cập.

## Vận dụng trong Ventix

| Khái niệm             | Vị trí code (`services/ai/src/modules/recommend/`)                                                                             | Vai trò                                                                                                                                                        |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Trọng số mặc định     | `scoring.ts:16`                                                                                                                | α 0,6 / β 0,3 / γ 0,1                                                                                                                                          |
| Điểm lai (1.9)        | `scoring.ts:30-37`                                                                                                             |                                                                                                                                                                |
| Content (1.6)         | `scoring.ts:43-45`                                                                                                             | `embedding null ? tfidf : 0,5·tfidf + 0,5·emb`                                                                                                                 |
| Tách token            | `text.ts:6-22`                                                                                                                 | NFC + lowercase; unigram âm tiết + bigram nối bằng `_`                                                                                                         |
| TF-IDF (1.4)          | `text.ts:31-50` (công thức ở dòng 44)                                                                                          | `(1 + ln tf)·(ln((1+N)/(1+df)) + 1)`, chuẩn hóa L2                                                                                                             |
| Cosine (1.5)          | `text.ts:55-70`                                                                                                                | sparse và dense                                                                                                                                                |
| Đồng mua (1.7) Ochiai | `scoring.ts:51-83` (dòng 78)                                                                                                   | Đếm người dùng **phân biệt** (Set theo user)                                                                                                                   |
| Thịnh hành (1.8)      | `scoring.ts:89-104`                                                                                                            | trọng số 3/2/1 (`:21`), bán rã 72 h (`:23`), cửa sổ 30 ngày (`:24`); bỏ tương tác ở tương lai                                                                  |
| Chuẩn hóa max         | `scoring.ts:107-111`                                                                                                           |                                                                                                                                                                |
| Lọc sự kiện           | `scoring.ts:122-127`                                                                                                           | ACTIVE, chưa hủy, chưa bắt đầu, chưa hết đợt bán                                                                                                               |
| Top-K                 | `scoring.ts:147-179`; K = 20 (`:27`)                                                                                           | Bỏ cặp chỉ có "phổ biến" (content ≤ 0 và đồng mua ≤ 0)                                                                                                         |
| Cold start            | `scoring.ts:193-209` (`pickWithFallback`)                                                                                      |                                                                                                                                                                |
| Vật phẩm              | `scoring.ts:212-221`                                                                                                           | Còn hàng đứng trước                                                                                                                                            |
| Dành cho bạn          | `for-you.ts`                                                                                                                   | 20 item gần nhất làm hạt giống; 2 thể loại ưa thích; câu "người mua cũng mua" chỉ hiện khi ≥ 3 người mua chung (`for-you.ts:11`), **không ảnh hưởng xếp hạng** |
| Job                   | `recommend.job.ts:31-40`; chu kỳ `RECO_REFRESH_INTERVAL_S=600` (`services/ai/src/config/env.schema.ts:168`)                    | Suy luận thể loại (`category.ts`) + `computeNeighbors`                                                                                                         |
| Dữ liệu vào           | `services/ai/src/modules/ingest/event-lifecycle.handler.ts`, `order-confirmed.handler.ts`; tương tác ở `modules/interactions/` | event.lifecycle → items; OrderConfirmed → interactions PURCHASE; `POST /v1/interactions` cho view/click                                                        |
| API                   | `recommend.controller.ts:168-257`                                                                                              | similar, trending, merch, categories, me                                                                                                                       |
| Đánh giá              | `eval/`, `eval/grid.ts` (`simplexGrid(10)` → 66 bộ)                                                                            | Lệnh `eval:reco`                                                                                                                                               |

```mermaid
flowchart LR
  E[event.lifecycle] --> I[(items)]
  O[OrderConfirmed] --> X[(interactions PURCHASE)]
  W[POST /v1/interactions] --> X
  subgraph Job[RecommendJob mỗi 600 s]
    I --> T[TF-IDF âm tiết+bigram]
    I --> EM[embedding 768 - Gemini]
    T & EM --> C[content = 0,5/0,5]
    X --> CO[Ochiai đồng mua]
    X --> P[thịnh hành 2^-t/72h, 30 ngày, /max]
    C & CO & P --> H[0,6·c + 0,3·co + 0,1·p]
    H --> K[top 20 / item]
    I --> CAT[suy luận thể loại]
  end
  K --> N[(item_neighbors)]
  N --> API[GET /v1/recommendations/similar, /me]
  API --> F{đủ k?}
  F -- không --> FB[thể loại ưa thích → thịnh hành → sắp diễn ra]
```

## Ví dụ tính tay (dữ liệu giả định)

Sự kiện gốc a = "Đêm nhạc trẻ Sài Gòn", ứng viên b = "Liveshow nhạc trẻ Hà Nội".

- TF-IDF cosine = 0,40; embedding cosine = 0,80 → content = 0,5·0,40 + 0,5·0,80 = **0,60**.
- 12 người mua a, 8 người mua b, 4 người mua cả hai → cooccur = 4/√(12·8) = 4/9,80 = **0,41**.
- b có 2 lượt mua 6 ngày trước: 3·2^(−144/72) = 3·0,25 = 0,75 mỗi lượt, tổng 1,5. Item phổ biến nhất có 6,0 → popularity = **0,25**.
- score = 0,6·0,60 + 0,3·0,41 + 0,1·0,25 = 0,36 + 0,123 + 0,025 = **0,508**.

## Liên hệ báo cáo

| Báo cáo                                                               | Vị trí                 | Code                                                                                                                                                                                 | Khớp?         |
| --------------------------------------------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------- |
| (1.4) TF-IDF log + IDF làm mượt, NFC, âm tiết + bigram                | 1.3.5, tr. 15 (PDF 33) | `text.ts:6-44`                                                                                                                                                                       | ✅            |
| (1.6) content 0,5/0,5; thiếu embedding thì chỉ TF-IDF                 | 1.3.5                  | `scoring.ts:43-45`                                                                                                                                                                   | ✅            |
| (1.7) Ochiai                                                          | 1.3.5                  | `scoring.ts:78`                                                                                                                                                                      | ✅            |
| (1.8) 3/2/1, 72 h, 30 ngày, chia max                                  | 1.3.5, tr. 16 (PDF 34) | `scoring.ts:21-24, 89-111`                                                                                                                                                           | ✅            |
| (1.9) α=0,6, β=0,3, γ=0,1; lưới 66 bộ                                 | 1.3.5                  | `scoring.ts:16`; `eval/grid.ts`                                                                                                                                                      | ✅            |
| Job 600 s, top 20, suy luận thể loại                                  | 1.3.5; H1.5            | ✅                                                                                                                                                                                   | ✅            |
| Loại sự kiện ẩn/hủy/đã bắt đầu/hết đợt bán; vật phẩm ưu tiên còn hàng | 1.3.5                  | `scoring.ts:122-127, 212-221`. **Không loại sự kiện hết vé** (chỉ xét hết đợt bán)                                                                                                   | ⚠️            |
| Cold start: thể loại → thịnh hành → sắp diễn ra                       | 1.3.5                  | ✅                                                                                                                                                                                   | ✅            |
| H1.5: "suy luận 8 thể loại", gemini-embedding-2, 768                  | H1.5                   | 8 dòng seed `categories` (migration `*ai_categories_seed*`); `EMBEDDING_MODEL` mặc định `gemini-embedding-2`, `EMBEDDING_DIM=768` (`services/ai/src/config/env.schema.ts:11, 34-35`) | ✅            |
| Bảng 3.3 (tr. 73, PDF 91)                                             | 3.3                    | Khớp `docs/test-reports/ai-recommender-eval.md:76-84`                                                                                                                                | ✅            |
| "Thiếu số tham chiếu công thức" ở 3.3.1 a.2 ("theo và chuẩn hóa")     | 3.3.1                  | —                                                                                                                                                                                    | Lỗi trình bày |

### Bảng 3.3 (UCI Online Retail II, test, 4.987 người dùng)

| Phương pháp                 | HR@5   | HR@10  | MRR@10 | Coverage@10 |
| --------------------------- | ------ | ------ | ------ | ----------- |
| Random                      | 0,06%  | 0,14%  | 0,0004 | 100%        |
| Popularity                  | 2,09%  | 3,87%  | 0,0122 | 0,82%       |
| Content (TF-IDF)            | 8,02%  | 13,01% | 0,0464 | 72,46%      |
| Hybrid mặc định 0,6/0,3/0,1 | 11,69% | 17,47% | 0,0742 | 72,46%      |
| Hybrid grid 0,2/0,8/0,0     | 14,64% | 20,83% | 0,0972 | 70,48%      |

**Đọc bảng:** grid chọn β lớn (0,8) vì UCI là dữ liệu bán lẻ dày giao dịch, nên tín hiệu đồng mua mạnh. Production vẫn giữ mặc định vì danh mục sự kiện mới có rất ít đồng mua. Nếu đặt β = 0,8 thì phần lớn cặp có điểm gần 0 và gợi ý sẽ nghèo nàn (báo cáo 1.3.5 có lý giải này). Popularity có coverage 0,82%: ai cũng nhận cùng 10 món.

**Phương pháp đo** (`docs/test-reports/ai-recommender-eval.md:31-43`):

- leave-last-out hai tầng: item cuối của mỗi người dùng làm test, item áp chót làm validation; grid **chỉ chọn trên validation**;
- lọc UCI: sản phẩm có ≥ 20 khách mua; khách có 5–200 sản phẩm;
- mỗi người dùng chỉ giữ 1 item test nên R@K = HR@K, P@K = HR@K / K.

**Eval khác production ở đâu** (nói thật nếu bị hỏi):

- eval lấy hàng xóm là top 50 theo content ∪ top 50 theo đồng mua; production lấy top 20 theo điểm lai;
- Content trong eval chỉ dùng TF-IDF (không embedding);
- thịnh hành trong eval là số lượt trong tập train (không suy giảm);
- file UCI `.xlsx` bị gitignore, phải tải lại từ UCI để tái lập.

## Kịch bản lỗi

| #   | Tình huống                                                    | Kết quả                                                                                                                                                                                                              |
| --- | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Gemini lỗi hoặc hết quota khi embed                           | Content chỉ dùng TF-IDF cho các item chưa có embedding; job vẫn chạy. Để tránh 429 của bậc miễn phí, job nghỉ `RECO_EMBED_PAUSE_MS=30000` ms giữa hai lô embed (`services/ai/src/config/env.schema.ts:125-133, 170`) |
| 2   | Sự kiện mới chưa có tương tác                                 | Có content nên vẫn có hàng xóm; thịnh hành = 0                                                                                                                                                                       |
| 3   | Người dùng mới                                                | `pickWithFallback` → thịnh hành → sắp diễn ra                                                                                                                                                                        |
| 4   | Bot bơm lượt xem để lên "thịnh hành"                          | Kong giới hạn `/v1/interactions` 60/phút/IP, `policy: local` (`infra/kong/kong.yml:194-200`); lượt xem chỉ có trọng số 1                                                                                             |
| 5   | Lộ hành vi mua của một người qua câu "người mua X cũng mua Y" | Chỉ hiện câu đó khi ≥ 3 người mua chung                                                                                                                                                                              |
| 6   | Catalog 10.000 item                                           | O(n²) = 10^8 cặp mỗi 10 phút: quá nặng. Phải chuyển sang ANN (pgvector HNSW đã có) để lấy ứng viên trước                                                                                                             |

## Giới hạn

1. O(n²), chỉ phù hợp vài trăm tới vài nghìn item (comment ở `scoring.ts:145`).
2. Không lọc sự kiện hết vé.
3. Trọng số cố định, không học theo từng người dùng.
4. Không có đánh giá trực tuyến (A/B, CTR) vì chưa có người dùng thật (3.7.2 đã nêu).
5. Đồng mua không có ngưỡng tối thiểu khi tính điểm (ngưỡng 3 chỉ dùng cho phần giải thích lý do).

## Câu hỏi

**Cơ bản**

1. ⭐ Hệ gợi ý hoạt động thế nào? → Tóm tắt + sơ đồ.
2. ⭐ Vì sao kết hợp ba tín hiệu? → Mỗi tín hiệu bù điểm yếu của tín hiệu khác (bảng Bản chất).
3. Cold start xử lý thế nào? → Chuỗi dự phòng.
4. Vì sao dùng bigram âm tiết? → Tiếng Việt tách theo âm tiết, nên "nhạc trẻ" phải được giữ thành một token.

**Đào sâu** 5. ⭐ Vì sao không dùng bộ grid (0,2/0,8/0,0) cho production? → Dữ liệu UCI dày, dữ liệu sự kiện thưa. 6. Ochiai khác Jaccard? → Ochiai = cosine trên vector nhị phân; Jaccard = n_ab / (n_a + n_b − n_ab). Cả hai đều phạt item quá phổ biến. 7. HR@10 = 17,47% có cao không? → Mỗi người chỉ có 1 item đúng trong khoảng 3.282 item, Random chỉ đạt 0,14%, nên hybrid cao hơn khoảng 125 lần. 8. Đánh giá có rò rỉ dữ liệu (data leakage) không? → Chọn tham số trên validation, báo cáo kết quả trên test; theo thứ tự thời gian. 9. Embedding từ đâu, bao nhiêu chiều? → Gemini `gemini-embedding-2`, 768 chiều, lưu pgvector.

**Bẫy** 10. ⭐ "Dữ liệu tổng hợp thì kết quả có ý nghĩa gì?" → Vì vậy nhóm đánh giá thêm trên UCI là giao dịch thật. Thừa nhận UCI là bán lẻ chứ không phải sự kiện; mục đích là kiểm chứng thuật toán đúng và tốt hơn baseline, không phải để khẳng định hiệu quả trong sản phẩm. 11. "Có cần AI không, sắp theo phổ biến là đủ?" → Popularity HR@10 3,87% so với hybrid 17,47%, coverage 0,82% so với 72%. Phổ biến làm mọi người thấy cùng một thứ. 12. "Gọi là AI mà chỉ có công thức?" → Hệ gợi ý cổ điển là một nhánh của IR/ML; phần embedding dùng mô hình học sâu (Gemini). Nhóm chọn cách giải thích được thay vì hộp đen.

## Tự kiểm tra

- [ ] Viết lại 5 công thức (1.4)–(1.9) và chỉ ra dòng code tương ứng.
- [ ] Tự tính lại ví dụ 0,508.
- [ ] Đọc thuộc HR@10 của 5 phương pháp.
- [ ] Kể 3 điểm eval khác production.
