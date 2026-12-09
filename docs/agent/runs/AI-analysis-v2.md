# Phân tích AI, bản cập nhật lần 2 (09/12/2026)

Bản này kế tiếp `docs/agent/runs/AI-analysis.md` (lần 1). Khi hai bản mâu thuẫn, **khối "Quyết định đã chốt" ngay dưới đây có hiệu lực**, kể cả với mục F và các đề xuất trong thân bài.

## Quyết định đã chốt (cập nhật 09/12/2026, theo Tuấn)

| Chủ đề                              | Quyết định                                                                                                                                                                                                                                       |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Hạn                                 | Nộp báo cáo **17/12/2026**; code được đến **20/12/2026**; deploy hoàn chỉnh **một lần** trước buổi bảo vệ **22/12/2026**                                                                                                                         |
| LLM chính                           | **Gemini API bậc miễn phí**: khóa từ AI Studio, chưa bật thanh toán. Model chat là `gemini-2.5-flash-lite`                                                                                                                                       |
| LLM dự phòng                        | **Amazon Bedrock**: model của Amazon (Nova Micro/Lite, vùng ap-southeast-2), **chỉ khi tín dụng AWS áp dụng được**. Tuấn kiểm tra trong Billing → Credits → _Applicable products_. Nếu không áp dụng được thì dự phòng là chế độ "chỉ truy xuất" |
| Test / CI / load test               | **Mock**: không gọi API thật, không cần khóa                                                                                                                                                                                                     |
| Embedding                           | `gemini-embedding-2`, **768 chiều**. Khi lỗi thì chỉ dùng `tsvector`, không đổi sang embedder khác giữa chừng                                                                                                                                    |
| Hệ quả từ điều khoản bậc miễn phí   | Không gửi thông tin cá nhân hoặc nhạy cảm. Che PII trước khi gửi. Kết quả công cụ chỉ đọc (AI-14) **không đưa vào LLM**. Người dùng từ 18 tuổi. Giao diện chat ghi rõ nội dung được gửi tới dịch vụ AI bên thứ ba và có thể được con người xem   |
| Credit $10/tháng của gói AI Pro     | **Không dùng lúc này.** Giữ làm phương án nâng cấp nếu quota bậc miễn phí không đủ                                                                                                                                                               |
| AI-11                               | Chỉ giữ phần **dự phòng LLM bằng Bedrock Nova**. **Bỏ cache ngữ nghĩa**                                                                                                                                                                          |
| AI-16 (phát hiện bất thường)        | Bỏ                                                                                                                                                                                                                                               |
| AI-17 (buổi thử nghiệm với bạn học) | Bỏ. Không có dữ liệu người dùng thật; đánh giá dựa trên dữ liệu tổng hợp, giao dịch thật UCI và bộ câu hỏi tự viết                                                                                                                               |
| Tính năng COULD được làm            | AI-13 tìm kiếm ngôn ngữ tự nhiên · AI-14 công cụ chỉ đọc cho chatbot · AI-15 nháp mô tả sự kiện (tóm tắt bán vé nếu còn thời gian)                                                                                                               |
| Ngôn ngữ ai-service                 | TypeScript/NestJS (ADR-0026)                                                                                                                                                                                                                     |
| Thể loại                            | Suy ra trong ai-service, khoảng 8 thể loại cố định ánh xạ từ Wikidata P136                                                                                                                                                                       |
| FE                                  | Agent được sửa `apps/web`; Vũ review                                                                                                                                                                                                             |
| Nội dung sự kiện                    | Lấy qua REST công khai, không đổi hợp đồng                                                                                                                                                                                                       |
| Lịch sử chat                        | Lưu bản đã che PII, TTL 30 ngày                                                                                                                                                                                                                  |
| Lõi dự án                           | G2 đã duyệt; load test T-403 để sau                                                                                                                                                                                                              |

---

Đầu vào 4 và 5 vẫn để trống (`[dd/mm/yyyy]`, `[số ngày]`), nên tôi dùng các giá trị đã chốt trong cuộc trò chuyện:

- Hạn bảo vệ **15/12/2026**.
- Code từ **tối 09/12 đến tối 13/12**, tức khoảng 4,5 ngày công.
- Ngày 14/12 dành cho báo cáo và slide.

> Ghi chú: các mốc ngày ở đoạn trên và ở mục E đã được thay bằng khối "Quyết định đã chốt" phía trên.

Các quyết định đã chốt, lấy từ `docs/agent/runs/AI-analysis.md`:

- ai-service viết bằng TypeScript/NestJS (ADR-0026).
- Thể loại sự kiện do ai-service tự suy ra.
- Agent được sửa `apps/web`, Vũ review.
- G2 đã duyệt, load test để sau, deploy một bản trước.
- Lấy nội dung sự kiện qua REST.

Hai mục **chưa chốt**: lưu lịch sử chat và phạm vi cụ thể.

Có một điểm trong đầu vào 1 cần sửa: gói AI Pro **có** kèm $10/tháng credit để gọi API có tính phí, chỉ cần nạp trước $5 (ghi trong [Google AI plans](https://aistudio.google.com/docs/google-ai-plans)). Tôi vẫn lấy bậc miễn phí làm phương án chính theo đúng ý anh, và đưa lựa chọn này vào câu F1.

---

## A. Nhà cung cấp LLM và embedding

### A1. Gemini API bậc miễn phí (tra điều khoản và bảng giá hiện hành)

| Mục                             | Nội dung                                                                                                                                                                                                                     | Nguồn                                                                   |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Model có bậc miễn phí           | Có, cho `gemini-2.5-flash-lite`, `3.1/3.5-flash-lite`, các bản flash và `gemini-embedding-001/-2`                                                                                                                            | [Pricing](https://aistudio.google.com/docs/pricing)                     |
| Giới hạn tốc độ (RPM, TPM, RPD) | **Không xác minh được.** Tài liệu chỉ ghi "can be viewed in Google AI Studio"                                                                                                                                                | [Rate limits](https://aistudio.google.com/docs/rate-limits)             |
| Việt Nam có được dùng không     | **Có**                                                                                                                                                                                                                       | [Available regions](https://aistudio.google.com/docs/available-regions) |
| Dữ liệu gửi lên ở bậc miễn phí  | Google dùng để "provide, improve, and develop"; **"human reviewers may read, annotate, and process your API input and output"**; **"Do not submit sensitive, confidential, or personal information to the Unpaid Services"** | [Terms](https://aistudio.google.com/docs/terms)                         |
| Tuổi                            | Người dùng phải từ **18 tuổi** trở lên, và ứng dụng không được hướng tới người dưới 18                                                                                                                                       | như trên                                                                |

**Có đủ dùng không:** đủ về mặt chức năng, còn tốc độ thì **chưa xác minh được**. Thiết kế để không phụ thuộc vào quota:

- Embedding cho kho tri thức chỉ tạo một lần rồi lưu lại.
- Chạy eval tuần tự, có nghỉ giữa các lượt, và lưu đáp án.
- Load test dùng Mock.

**Hệ quả bắt buộc từ điều khoản:**

- Câu hỏi của người dùng phải được **che thông tin cá nhân trước khi gửi**.
- Công cụ đọc dữ liệu cá nhân (vé, đơn hàng) **không được đưa kết quả qua Gemini bậc miễn phí**.
- Người tham gia buổi thử nghiệm phải được báo trước rằng nội dung chat có thể bị người của Google đọc.

### A2. Embedding của Gemini

Theo [tài liệu Embeddings](https://aistudio.google.com/docs/embeddings):

| Model                  | Số chiều                                                                   | Giới hạn đầu vào | Ghi chú                                                                                               |
| ---------------------- | -------------------------------------------------------------------------- | ---------------- | ----------------------------------------------------------------------------------------------------- |
| `gemini-embedding-2`   | Mặc định 3072; chỉnh được từ 128 đến 3072; khuyến nghị 768, 1536 hoặc 3072 | 8.192 token      | Tự chuẩn hóa khi cắt chiều; dùng tiền tố `task: search result \| query:` và `title: … \| text:`       |
| `gemini-embedding-001` | Như trên                                                                   | 2.048 token      | Có `task_type` RETRIEVAL_QUERY / RETRIEVAL_DOCUMENT; **phải tự chuẩn hóa** khi dùng ít hơn 3072 chiều |

### A3. Amazon Bedrock

**Tín dụng có áp dụng không:**

- Điều khoản tín dụng khuyến mãi loại trừ "AWS Marketplace" trừ khi được cho phép ([AWS Promotional Credit](https://aws.amazon.com/awscredits/)).
- FAQ của Bedrock ghi: "Customers will see an AWS Marketplace bill for **certain** Bedrock serverless models", vì đó là nội dung của bên thứ ba ([Bedrock FAQ](https://aws.amazon.com/bedrock/faqs/)).
- Model **Nova và Titan do Amazon làm** ("Titan models are created by AWS"). FAQ **không ghi** kênh tính tiền của Nova/Titan.
- Kết luận: **tín dụng có áp dụng cho Nova/Titan hay không thì không xác minh được** từ tài liệu công khai.

**Cách anh tự kiểm tra:**

1. Vào Billing and Cost Management → **Credits** → xem cột _Applicable products_ xem có "Amazon Bedrock" không ([re:Post](https://repost.aws/knowledge-center/aws-promotional-credit)).
2. Gọi thử Nova Micro vài lượt, sau 24–48 giờ xem trong Bills: dòng phí nằm dưới **Amazon Web Services** (tín dụng trừ được) hay **AWS Marketplace** (không trừ được).

**Model có dùng được không:**

- Nova Micro, Nova Lite, Nova Pro có ở **Asia Pacific (Sydney)**, cùng vùng với EC2 hiện tại ([Nova docs](https://docs.aws.amazon.com/nova/latest/userguide/what-is-nova.html)).
- Nova hỗ trợ "200+" ngôn ngữ nhưng **tiếng Việt không nằm trong 15 ngôn ngữ được tối ưu**. Phải thử 20 câu trong bộ eval trước khi dùng làm dự phòng.
- Titan Text Embeddings V2 (`amazon.titan-embed-text-v2:0`) có 1024, 512 hoặc 256 chiều. Tiếng Việt có trong danh sách đa ngôn ngữ nhưng ở mức **preview** ([Titan docs](https://docs.aws.amazon.com/bedrock/latest/userguide/titan-embedding-models.html)).

### A4. So sánh ba cách làm embedding

|                    | Gemini API                | Bedrock Titan V2                                       | Chạy cục bộ trên Node (ONNX, ví dụ e5-small 384 chiều hoặc bge-m3 1024 chiều) |
| ------------------ | ------------------------- | ------------------------------------------------------ | ----------------------------------------------------------------------------- |
| Chi phí            | $0 ở bậc miễn phí         | Tính vào tín dụng nếu được áp dụng (chưa xác minh)     | $0, tốn RAM/CPU trên EC2                                                      |
| Tiếng Việt         | Chưa đo                   | Mức preview                                            | Model card công bố đa ngôn ngữ (chưa tra lại); chưa đo                        |
| RAM trên máy 16 GB | 0                         | 0                                                      | **Không xác minh được**, phải đo                                              |
| Quyền riêng tư     | Bậc miễn phí bị người đọc | Không dùng để huấn luyện (chưa tra điều khoản Bedrock) | Dữ liệu không rời máy                                                         |
| Rủi ro             | Quota chưa rõ             | Lệch số chiều với Gemini                               | Image Docker nặng, khởi động chậm                                             |

**Đề xuất:** dùng `gemini-embedding-2` ở **768 chiều**, lưu `vector(768)` kèm cột tên model.

- Lý do chọn 768: là một mốc được khuyến nghị và model tự chuẩn hóa ở mức này. Tôi cũng nhớ README của pgvector giới hạn chỉ mục HNSW ở khoảng 2.000 chiều, nên không dùng 3072; con số này **chưa tra lại**, sẽ kiểm ở AI-01.
- **Không chuyển embedding sang nhà cung cấp khác khi Gemini lỗi**, vì vector của hai model khác nhau không so sánh được với nhau. Khi Gemini lỗi thì chỉ tìm bằng `tsvector`. Bedrock chỉ làm dự phòng cho phần **sinh câu trả lời**.

---

## B. Nguồn dữ liệu

| #   | Nguồn                                                          | Cách lấy                                                                                                                                                       | Giấy phép / điều khoản                                                                                                                                                                                                                                                                                                                                                        | Dùng cho đồ án        | Rủi ro                                                                                                         | Gắn nhãn                                                                                 |
| --- | -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- | -------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| 1a  | Venue thật (đã có trong repo)                                  | `services/event/src/tools/real-venues.data.ts`                                                                                                                 | Wikidata là **CC0**; mô tả lấy từ vi.wikipedia là **CC BY-SA 4.0** (ghi ở `real-venues.data.ts:1`)                                                                                                                                                                                                                                                                            | Được, phải ghi nguồn  | Nếu index mô tả Wikipedia vào RAG hoặc TF-IDF thì phải **ghi công tác giả** và tuân điều kiện chia sẻ tương tự | `source=wikipedia`                                                                       |
| 1b  | Nghệ sĩ Việt Nam kèm thể loại (P136)                           | Truy vấn SPARQL Wikidata, cùng cách với `scripts/fetch-venues.mjs`                                                                                             | **CC0** ([Wikidata Licensing](https://www.wikidata.org/wiki/Wikidata:Licensing))                                                                                                                                                                                                                                                                                              | Được                  | Thể loại ở Wikidata thiếu hoặc lẫn                                                                             | Sự kiện ghép "nghệ sĩ × venue" là **tổng hợp** (`synthetic=true`); thể loại là nhãn thật |
| 1c  | Lễ hội Việt Nam (dưới 1K dòng)                                 | Hugging Face                                                                                                                                                   | **CC BY 4.0** ([nhatnguyet/le-hoi-viet-nam](https://huggingface.co/datasets/nhatnguyet/le-hoi-viet-nam))                                                                                                                                                                                                                                                                      | Được, phải ghi nguồn  | Đây là lễ hội, không phải sự kiện bán vé                                                                       | `source=festival`                                                                        |
| 2a  | Persona người Việt                                             | Hugging Face, khoảng 1M dòng                                                                                                                                   | **CC BY 4.0** ([Nemotron-Personas-Vietnam](https://huggingface.co/datasets/nvidia/Nemotron-Personas-Vietnam))                                                                                                                                                                                                                                                                 | Được                  | Bản thân persona đã là dữ liệu tổng hợp                                                                        | Hành vi sinh ra: `synthetic=true`, ghi seed                                              |
| 2b  | Giao dịch thật UCI Online Retail II (1.067.371 dòng)           | Tải từ UCI                                                                                                                                                     | **CC BY 4.0** ([UCI](https://archive.ics.uci.edu/dataset/502/online+retail+ii))                                                                                                                                                                                                                                                                                               | Được                  | Là bán lẻ, không phải vé, nên chỉ dùng để kiểm chứng thuật toán đồng mua                                       | `domain=retail`                                                                          |
| 3a  | Chính sách của chính hệ thống                                  | Viết lại từ các ADR (giữ ghế, thanh toán, hoàn tiền, resale, check-in) và `faq.json`                                                                           | Của nhóm                                                                                                                                                                                                                                                                                                                                                                      | Được                  | Lệch với code; cần đối chiếu với ADR                                                                           | `source=adr-xxxx`                                                                        |
| 3b  | Văn bản pháp luật (bảo vệ người tiêu dùng, thương mại điện tử) | Tải từ cổng văn bản pháp luật chính thức                                                                                                                       | Khoản 2 Điều 15 Luật SHTT: văn bản quy phạm pháp luật **không thuộc phạm vi bảo hộ quyền tác giả** (theo [cổng PBGDPL Hà Nội](https://pbgdpl.hanoi.gov.vn/pt_PT/chi-tiet-tim-kiem/-/asset_publisher/kyB8zPQFRdzV/content/-oi-tuong-khong-thuoc-pham-vi-bao-ho-quyen-tac-g-1)). Bản sửa đổi 2025 có hiệu lực 04/2026 **chưa xác minh**; số hiệu văn bản cụ thể **cần tra lại** | Được                  | Chatbot bị hiểu là tư vấn pháp lý; văn bản có thể đã hết hiệu lực                                              | `source=law` kèm câu miễn trừ "không phải tư vấn pháp lý"                                |
| 4   | Bộ câu hỏi đánh giá                                            | Tự viết: ≥ 50 câu trong phạm vi, khoảng 10 câu ngoài phạm vi, khoảng 5 câu prompt injection, khoảng 30 câu tìm kiếm tự nhiên; cộng câu thật từ buổi thử nghiệm | Của nhóm                                                                                                                                                                                                                                                                                                                                                                      | Được                  | Người viết câu hỏi cũng là người viết KB nên dễ thiên lệch                                                     | Ghi rõ nguồn từng câu (`author` / `pilot`)                                               |
| 5   | Buổi thử nghiệm với bạn học                                    | Xem thiết kế ngay dưới                                                                                                                                         | Phiếu đồng ý                                                                                                                                                                                                                                                                                                                                                                  | Được, sau khi ẩn danh | Mẫu nhỏ                                                                                                        | `pilot=true`                                                                             |

**Không** crawl trang bán vé thương mại và không chép mô tả sự kiện có bản quyền.

### Thiết kế buổi thử nghiệm (10–20 người, khoảng 45 phút, chạy trên bản deploy với VNPay sandbox)

> Ghi chú: Tuấn đã **bỏ** buổi thử nghiệm (AI-17). Phần thiết kế dưới đây chỉ giữ để tham khảo.

1. **Phiếu đồng ý** (1 trang), nêu rõ:
   - mục đích nghiên cứu cho đồ án;
   - dữ liệu được thu;
   - **nội dung chat được gửi tới Gemini bậc miễn phí và có thể bị người của Google đọc**, nên không nhập thông tin cá nhân;
   - chỉ nhận người **từ 18 tuổi**;
   - có thể rút lui bất cứ lúc nào;
   - dữ liệu bị xóa sau ngày bảo vệ.
2. **Ẩn danh:** mỗi người dùng tài khoản cấp sẵn `pilot-01`…`pilot-20` với email giả. Không thu tên, số điện thoại, email thật. Sổ đối chiếu mã–người không được tạo ra.
3. **Kịch bản:**
   - xem 5 sự kiện bất kỳ;
   - đánh giá 5 gợi ý "tương tự" và 5 gợi ý "dành cho bạn" theo thang 1–5;
   - mua thử 1 vé bằng sandbox và xem gợi ý merch;
   - hỏi chatbot ít nhất 5 câu, trong đó có 1 câu ngoài phạm vi;
   - bấm 👍/👎 cho từng câu trả lời;
   - làm bảng hỏi SUS 10 câu.
4. **Dữ liệu thu được:** lượt xem/click/mua, điểm đánh giá, log chat đã che thông tin cá nhân, feedback, điểm SUS.
5. **Đưa vào đánh giá:**
   - CTR thật của widget;
   - mức liên quan trung bình do người dùng chấm, so baseline với hybrid;
   - câu hỏi thật được gán nhãn rồi **thêm vào bộ eval dưới dạng tập riêng `pilot`**;
   - tỷ lệ 👍.
6. **Giới hạn phải nêu khi bảo vệ:** mẫu nhỏ, người tham gia không phải người mua thật, nên chỉ báo cáo mô tả, không kiểm định thống kê.

---

## C. Danh mục tính năng

Ngày công là ước lượng thô.

| #   | Tính năng                                                                                  | Đợt          | Giá trị                               | Phụ thuộc                                                      | Tái dùng                                       | Rủi ro                                                                                                                                                                       | Ngày | Cách đo                                          | Hiện trạng trong repo                                                                                          |
| --- | ------------------------------------------------------------------------------------------ | ------------ | ------------------------------------- | -------------------------------------------------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| 1   | Gợi ý tương tự (nội dung + đồng mua)                                                       | MUST         | Trụ cột 1 của UC-06                   | Ingest, REST catalog                                           | Embedder, Eval                                 | Dữ liệu thưa                                                                                                                                                                 | 0,75 | HR@K, MRR, so với baseline                       | [CHƯA CÓ]                                                                                                      |
| 2   | Thịnh hành (độ phổ biến có suy giảm theo thời gian)                                        | MUST         | Phương án A1/A3                       | interactions                                                   | —                                              | Thiên lệch phổ biến                                                                                                                                                          | 0,25 | coverage                                         | [CHƯA CÓ]                                                                                                      |
| 3   | Suy luận thể loại và bộ lọc                                                                | MUST         | Bộ lọc thể loại của UC-06             | Nhãn Wikidata                                                  | Embedder                                       | Sai nhãn                                                                                                                                                                     | 0,5  | Accuracy, macro-F1                               | Event không có category (`schema.prisma:24-48`)                                                                |
| 4   | Gợi ý vật phẩm khi checkout, ưu tiên còn hàng                                              | MUST         | Bán kèm, có doanh thu                 | `OrderConfirmed`, `sku.available`                              | #1                                             | Gợi ý hàng đã hết                                                                                                                                                            | 0,5  | HR trên UCI + CTR buổi thử nghiệm                | Đã có `merch-picker.tsx` (`apps/web/src/pages/booking/`); `sku.available` ở `public-products.controller.ts:85` |
| 5   | RAG có trích nguồn, ngưỡng từ chối, phân loại ý định                                       | MUST         | Trụ cột 2 của UC-16                   | KB, pgvector                                                   | LlmClient, Embedder, Guardrail, Eval           | Ảo giác, prompt injection                                                                                                                                                    | 1,5  | hit@k, MRR, độ trung thực, tỷ lệ từ chối đúng    | [CHƯA CÓ]                                                                                                      |
| 6   | Guardrail che thông tin cá nhân, công tắc tắt AI                                           | MUST         | Bắt buộc theo điều khoản bậc miễn phí | —                                                              | Dùng chung                                     | Bỏ sót thông tin cá nhân                                                                                                                                                     | 0,5  | Test với tập câu chứa PII                        | [CHƯA CÓ]                                                                                                      |
| 7   | "Dành cho bạn"                                                                             | SHOULD       | Cá nhân hóa (A2)                      | Interactions theo người dùng, JWT                              | #1                                             | Lộ sở thích                                                                                                                                                                  | 0,5  | HR@K theo người dùng                             | [CHƯA CÓ]                                                                                                      |
| 8   | Giải thích gợi ý ("Vì bạn đã xem X")                                                       | SHOULD       | Minh bạch, dễ bảo vệ                  | #1, #7                                                         | Thành phần điểm                                | Giải thích sai                                                                                                                                                               | 0,25 | Điểm tin cậy trong buổi thử nghiệm               | [CHƯA CÓ]                                                                                                      |
| 9   | Chat nhiều lượt + streaming SSE                                                            | SHOULD       | Trải nghiệm                           | #5                                                             | LlmClient                                      | Ngữ cảnh dài gây injection                                                                                                                                                   | 0,75 | p50/p95 đến token đầu tiên                       | [CHƯA CÓ]                                                                                                      |
| 10  | Dự phòng nhiều nhà cung cấp (Gemini → Nova → chỉ truy xuất)                                | SHOULD       | Độ tin cậy                            | Kết quả câu A3                                                 | LlmClient, circuit breaker                     | Tiếng Việt của Nova kém                                                                                                                                                      | 0,5  | Test tiêm lỗi                                    | [CHƯA CÓ]                                                                                                      |
| 11  | Đánh giá trong CI (truy xuất, LLM giả lập, embedding cố định)                              | SHOULD       | Độ nghiêm túc kỹ thuật                | Eval                                                           | `ci.yml:13-27`                                 | Ngưỡng bị nới để cho qua (vi phạm AGENTS luật 7)                                                                                                                             | 0,5  | Gate CI                                          | Có CI, chưa có eval                                                                                            |
| 12  | Dashboard chất lượng AI                                                                    | SHOULD       | Vận hành                              | Metrics                                                        | `packages/common` http-metrics, Grafana sẵn có | —                                                                                                                                                                            | 0,5  | Có panel                                         | Đã có hạ tầng observability                                                                                    |
| 13  | Tìm kiếm ngôn ngữ tự nhiên (LLM tách câu → bộ lọc kiểm bằng zod → `GET /v1/events`)        | COULD        | Rất dễ thấy khi demo                  | Catalog API                                                    | LlmClient, Embedder                            | Bộ lọc bị bịa                                                                                                                                                                | 0,75 | Độ khớp chính xác bộ lọc trên khoảng 30 câu      | Catalog có q, thời gian, giá (`public-catalog.dto.ts:32-99`)                                                   |
| 14  | Công cụ chỉ đọc cho chatbot (vé, đơn của tôi)                                              | COULD        | A3 có nội dung thật                   | `GET /tickets` (`ticket.controller.ts:26`), `order-read.ts:66` | Guardrail                                      | **Bảo mật**, xem ghi chú dưới bảng                                                                                                                                           | 0,75 | Test IDOR và injection                           | API đã có                                                                                                      |
| 15  | Cache ngữ nghĩa (chỉ câu hỏi công khai)                                                    | COULD        | Đỡ tốn quota bậc miễn phí             | #5                                                             | Embedder                                       | Trả lời cũ sau khi KB đổi                                                                                                                                                    | 0,5  | Tỷ lệ trúng cache, độ đúng trên câu diễn đạt lại | [CHƯA CÓ]                                                                                                      |
| 16  | Sinh nháp mô tả sự kiện cho Organizer                                                      | COULD        | Giúp ban tổ chức                      | Form organizer                                                 | LlmClient                                      | Bịa sự thật                                                                                                                                                                  | 0,5  | Organizer chấm điểm trong buổi thử nghiệm        | Có trường `description` (`organizer.dto.ts:99`)                                                                |
| 17  | Tóm tắt tình hình bán vé (số do backend tính, LLM chỉ diễn đạt, kiểm số trong câu trả lời) | COULD        | Organizer                             | `finance.controller.ts:49,58`                                  | LlmClient                                      | Sai số liệu                                                                                                                                                                  | 0,5  | Kiểm khớp số                                     | API stats đã có                                                                                                |
| 18  | Phát hiện bất thường / đầu cơ                                                              | COULD        | Chống phe vé                          | Sự kiện resale, booking                                        | —                                              | Báo động nhầm; **chỉ gắn cờ, không tự chặn**                                                                                                                                 | 1,0  | P/R trên bất thường tiêm vào                     | Có `askPriceVnd/originalPriceVnd` (`resale/prisma/schema.prisma:17-18`), `price_cap_rules` (`:40`)             |
| 19  | Kiểm duyệt tin rao resale                                                                  | —            | —                                     | —                                                              | —                                              | **Không làm được như mô tả**: tin rao chỉ có seller và giá, không có văn bản tự do (`resale/prisma/schema.prisma:14-29`). Nên gộp vào #18 dưới dạng phát hiện giá bất thường | —    | —                                                | —                                                                                                              |
| 20  | Feedback 👍/👎, admin quản lý KB, xem log chat                                             | SHOULD/COULD | Vòng cải tiến                         | #5                                                             | —                                              | Lộ log                                                                                                                                                                       | 0,75 | —                                                | [CHƯA CÓ]                                                                                                      |

> Ghi chú: theo khối "Quyết định đã chốt", #15 (cache ngữ nghĩa) và #18 (phát hiện bất thường) đã bị **bỏ**. #10 (dự phòng Bedrock) chỉ làm khi tín dụng AWS áp dụng được.

**Ghi chú bảo mật cho #14:**

- Rủi ro chính là confused deputy, IDOR, prompt injection kích hoạt công cụ, và gửi thông tin cá nhân sang Gemini bậc miễn phí.
- Cách thiết kế:
  - LLM **chỉ chọn ý định**;
  - service gọi API **bằng chính JWT của người dùng**, không bao giờ dùng internal key;
  - **kết quả hiển thị theo mẫu cố định và không đưa ngược vào LLM**;
  - danh sách công cụ là danh sách trắng và chỉ đọc;
  - có giới hạn tốc độ.

**Tổng ngày công:** MUST khoảng 4, SHOULD khoảng 3,75, COULD khoảng 4,75. **Tổng gấp đôi 4,5 ngày đang có.**

---

## D. Kiến trúc cập nhật

```mermaid
flowchart TB
  subgraph Core[Nền tảng AI dùng chung - services/ai]
    LLM[LlmClient: Gemini free → Bedrock Nova → Mock<br/>circuit breaker, trần token]
    EMB[Embedder: gemini-embedding-2 768d<br/>lỗi thì dùng tsvector]
    GR[Guardrail: che PII, chống injection,<br/>kiểm trích nguồn, công tắc AI]
    RET[Retrieval: pgvector + tsvector + RRF]
    EV[Eval harness: offline, buổi thử nghiệm, CI]
  end
  subgraph P1[Trụ cột 1 - Khám phá và gợi ý UC-06]
    R1[Tương tự] & R2[Thịnh hành] & R3[Dành cho bạn + giải thích] & R4[Merch khi checkout] & R5[Thể loại] & R6[Tìm kiếm ngôn ngữ tự nhiên]
  end
  subgraph P2[Trụ cột 2 - Trợ lý RAG UC-16]
    C1[RAG có trích nguồn] & C2[Nhiều lượt + SSE] & C3[Công cụ chỉ đọc] & C4[Cache ngữ nghĩa]
  end
  subgraph Ext[Mở rộng mỏng - COULD]
    X1[Nháp mô tả sự kiện] & X2[Tóm tắt bán vé]
  end
  P1 --> RET & EMB & EV
  P2 --> RET & EMB & LLM & GR & EV
  Ext --> LLM & GR
  KF[(Kafka: event.lifecycle, booking.orders)] --> Core
  Core --> DB[(postgres-ai + pgvector)]
  Kong[Kong /api/ai] --> Core
```

**Vì sao cách đặt vấn đề này vẫn là "chọn một hướng làm sâu":**

- Hướng được chọn là **truy xuất thông tin và xếp hạng cho nền tảng bán vé**.
  - Gợi ý là truy xuất _không có câu hỏi_: đầu vào là ngữ cảnh người dùng hoặc sự kiện đang xem.
  - RAG là truy xuất _có câu hỏi_.
- Hai trụ cột dùng chung một biểu diễn (TF-IDF và embedding), một cơ chế xếp hạng lai (trộn điểm, RRF) và một phương pháp đo (HR, MRR, hit@k).
- Phần "sâu" nằm ở các thí nghiệm bóc tách (ablation): baseline so với hybrid, tsvector so với vector so với RRF, có và không có reranker, và đánh giá trên ba loại dữ liệu (tổng hợp, UCI, buổi thử nghiệm).
- Các tính năng mở rộng chỉ là lớp vỏ mỏng trên LlmClient. Báo cáo ghi rõ chúng là phần mở rộng, không tính vào chiều sâu.
- **Rủi ro:** hội đồng vẫn có thể thấy đồ án dàn trải. Cách giảm rủi ro là chương đánh giá chỉ đi sâu vào hai trụ cột.

---

## E. Kế hoạch theo hạn (giả định code từ tối 09/12 đến tối 13/12)

> Ghi chú: lịch dưới đây theo giả định ban đầu (bảo vệ 15/12). Lịch có hiệu lực là bản trong `docs/agent/AI_PLAN.md`, theo các mốc 17/12, 20/12 và 22/12.

| Ngày              | Task  | Mục tiêu                                                                           | Phụ thuộc    | Ước lượng | Tiêu chí xong                     | Mục báo cáo |
| ----------------- | ----- | ---------------------------------------------------------------------------------- | ------------ | --------- | --------------------------------- | ----------- |
| 09 tối            | AI-00 | AI_PLAN, ADR-0026, đặc tả UC, sửa tham chiếu ADR 0011                              | —            | 0,25      | Đã merge                          | 1–3         |
| 10                | AI-01 | Dựng service, postgres-ai với pgvector, Kong, LlmClient, Embedder, Guardrail khung | AI-00        | 0,75      | Health qua Kong, test Mock xanh   | 4           |
| 10                | AI-02 | Ingest qua Inbox; nhập Wikidata nghệ sĩ và persona                                 | AI-01        | 0,5       | Chạy trùng message vẫn idempotent | 4           |
| 11                | AI-03 | Gợi ý tương tự, thịnh hành, merch khi checkout, thể loại                           | AI-02        | 1         | Unit và integration test          | 5.1, 7.1    |
| 11                | AI-04 | Eval offline: tổng hợp và UCI                                                      | AI-03        | 0,5       | Bảng số liệu thật                 | 5.1, 7.1    |
| 12                | AI-05 | KB và truy xuất lai RRF                                                            | AI-01        | 0,5       | hit@k                             | 4.4, 5.2    |
| 12                | AI-06 | Chat RAG, ý định, từ chối, trích nguồn                                             | AI-05        | 1         | Test injection và PII             | 4.4, 5.3    |
| 13 sáng           | AI-07 | Eval RAG ≥ 50 câu                                                                  | AI-06        | 0,5       | Bảng số đo                        | 7.2         |
| 13 sáng           | AI-09 | FE: widget, ghi VIEW/CLICK, merch, khung chat                                      | AI-03, AI-06 | 0,75      | E2E chạy được                     | 6           |
| 13 chiều          | AI-08 | Deploy lại lên EC2 (nâng 16 GB nếu cần), demo công tắc AI                          | AI-09        | 0,25      | Chạy được trên VPS                | 6, 8, 9     |
| 13 tối            | AI-17 | Buổi thử nghiệm và phân tích                                                       | AI-08        | 0,5       | Bảng CTR, điểm liên quan, SUS     | 7.3         |
| Nếu còn thời gian | AI-10 | "Dành cho bạn" và giải thích gợi ý                                                 | AI-03        | 0,75      | HR theo người dùng                | 5.1         |
| Nếu còn thời gian | AI-11 | Dự phòng Nova và cache ngữ nghĩa                                                   | AI-06, F3    | 1         | Test tiêm lỗi                     | 5.3         |
| Nếu còn thời gian | AI-12 | Eval trong CI và dashboard                                                         | AI-07        | 1         | Gate CI xanh                      | 7, 8        |
| Nếu còn thời gian | AI-13 | Tìm kiếm ngôn ngữ tự nhiên                                                         | AI-01        | 0,75      | Độ khớp bộ lọc                    | 5.1         |
| Nếu còn thời gian | AI-14 | Công cụ chỉ đọc cho chatbot                                                        | AI-06        | 0,75      | Test bảo mật                      | 5.3, 8      |
| Nếu còn thời gian | AI-15 | Nháp mô tả sự kiện và tóm tắt bán vé                                               | AI-01        | 1         | Kiểm khớp số                      | 5.4         |
| Bỏ                | AI-16 | Phát hiện bất thường                                                               | —            | 1         | —                                 | —           |

**Đánh giá thẳng:** chỉ riêng MUST và AI-17 đã gần hết 4,5 ngày. SHOULD và COULD chỉ làm được nếu các task MUST xong sớm hơn ước lượng.

**Thứ tự cắt giảm** (cắt mục 1 trước tiên):

1. AI-16.
2. Tóm tắt bán vé (nửa sau của AI-15).
3. Cache ngữ nghĩa.
4. Dự phòng Nova (giữ Mock).
5. Dashboard.
6. AI-14.
7. AI-13.
8. AI-10.
9. Streaming (giữ chat thường).
10. Khung chat trên FE (giữ widget gợi ý).
11. Bước LLM sinh câu trả lời (chỉ còn truy xuất).

**Nếu chỉ làm được 2–3 tính năng COULD, đề xuất:**

1. **Tìm kiếm ngôn ngữ tự nhiên (#13):** làm sâu thêm trụ cột 1, rất dễ thấy khi demo, tận dụng API catalog có sẵn.
2. **Công cụ chỉ đọc cho chatbot (#14):** giúp A3 của UC-16 có nội dung thật, và phần thiết kế bảo mật là chất liệu tốt để trả lời hội đồng.
3. **Nháp mô tả sự kiện (#16):** chỉ khoảng 0,5 ngày, phục vụ thêm vai trò Organizer.

Phát hiện bất thường nên bỏ: nó thành trụ cột thứ ba làm loãng "một hướng", và không có nhãn để đánh giá.

---

## F. Quyết định còn lại

> Ghi chú: các câu dưới đây đã được Tuấn trả lời. Kết quả nằm trong khối "Quyết định đã chốt" ở đầu file.

1. **Bậc miễn phí hay dùng credit của AI Pro (nạp trước $5)?**
   - Đề xuất: dùng credit, vì gói trả phí không dùng dữ liệu để cải thiện sản phẩm, không bị người đọc, và quota cao hơn.
   - Nếu chọn bậc miễn phí sai chỗ: lộ nội dung chat của người tham gia, eval bị chặn vì quota.
2. **Model embedding:** đề xuất `gemini-embedding-2`, 768 chiều.
   - Nếu chọn sai: phải viết lại migration và embedding lại toàn bộ kho.
3. **Bedrock:** anh kiểm tra trong Billing → Credits. Nếu tín dụng được áp dụng cho Nova thì làm AI-11; nếu không thì bỏ, chỉ giữ dự phòng "chỉ truy xuất".
   - Nếu chọn sai: phát sinh phí ngoài tín dụng.
4. **Điền hạn và số ngày thật** thay cho các ô để trống. Nếu khác giả định 15/12 với 4,5 ngày code, lịch ở mục E phải xếp lại.
5. **Buổi thử nghiệm:** chốt thời điểm (đề xuất tối 13/12), danh sách người tham gia từ 18 tuổi, và duyệt nội dung phiếu đồng ý.
   - Nếu không làm: mất nguồn dữ liệu thật duy nhất.
6. **Chọn COULD:** đề xuất #13, #14, #16. Nếu chọn sai: dàn trải mà không có số liệu.
7. **Lưu lịch sử chat:** đề xuất lưu bản đã che thông tin cá nhân trong 30 ngày; dữ liệu buổi thử nghiệm xóa sau ngày bảo vệ.
8. **Danh mục thể loại:** đề xuất khoảng 8 thể loại cố định, ánh xạ từ P136 của Wikidata.
   - Nếu chọn sai: đánh giá bộ suy luận thể loại vô nghĩa.

Nguồn:

- [Gemini Terms](https://aistudio.google.com/docs/terms)
- [Gemini Pricing](https://aistudio.google.com/docs/pricing)
- [Rate limits](https://aistudio.google.com/docs/rate-limits)
- [Available regions](https://aistudio.google.com/docs/available-regions)
- [Embeddings](https://aistudio.google.com/docs/embeddings)
- [Google AI plans](https://aistudio.google.com/docs/google-ai-plans)
- [AWS Promotional Credit](https://aws.amazon.com/awscredits/)
- [Bedrock FAQ](https://aws.amazon.com/bedrock/faqs/)
- [re:Post – promotional credit](https://repost.aws/knowledge-center/aws-promotional-credit)
- [Amazon Nova](https://docs.aws.amazon.com/nova/latest/userguide/what-is-nova.html)
- [Titan Embeddings](https://docs.aws.amazon.com/bedrock/latest/userguide/titan-embedding-models.html)
- [Wikidata Licensing](https://www.wikidata.org/wiki/Wikidata:Licensing)
- [Nemotron-Personas-Vietnam](https://huggingface.co/datasets/nvidia/Nemotron-Personas-Vietnam)
- [UCI Online Retail II](https://archive.ics.uci.edu/dataset/502/online+retail+ii)
- [le-hoi-viet-nam](https://huggingface.co/datasets/nhatnguyet/le-hoi-viet-nam)
- [PBGDPL Hà Nội – Điều 15 Luật SHTT](https://pbgdpl.hanoi.gov.vn/pt_PT/chi-tiet-tim-kiem/-/asset_publisher/kyB8zPQFRdzV/content/-oi-tuong-khong-thuoc-pham-vi-bao-ho-quyen-tac-g-1)

CHƯA VIẾT CODE.
