# CHƯƠNG 1: TỔNG QUAN VỀ BÀI TOÁN VÀ CÔNG NGHỆ SỬ DỤNG (PHẦN KHẢ NĂNG QUAN SÁT HỆ THỐNG)

> _Ghi chú phạm vi tích hợp: Tài liệu này chứa nội dung cơ sở lý thuyết và lựa chọn công nghệ cho phân hệ Khả năng quan sát hệ thống (Observability), dùng để chèn vào mục **1.3. Cơ sở lý thuyết và công nghệ sử dụng** (đề xuất đặt tại mục **1.3.12**, ngay sau `1.3.11. Ứng dụng web tiến bộ và hoạt động ngoại tuyến` và trước mục `Nền tảng phát triển`). Không bao gồm nội dung triển khai hay vận hành máy chủ._

---

### 1.3.12. Khả năng quan sát hệ thống phân tán (Observability)

#### 1.3.12.1. Phân biệt giám sát truyền thống và khả năng quan sát hệ thống

Trong kiến trúc vi dịch vụ kết hợp truyền thông bất đồng bộ như Ventix (mục 1.3.1 và 1.3.6), một yêu cầu đặt vé của người dùng đi qua nhiều dịch vụ độc lập (`identity`, `event`, `booking`, `payment`, `ticket`, `ai`), tương tác với bộ nhớ đệm Redis, hàng đợi thông điệp Apache Kafka và nhiều cụm cơ sở dữ liệu PostgreSQL tách biệt.

- **Giám sát truyền thống (Monitoring)** trả lời các câu hỏi đã biết trước dưới dạng trạng thái nhị phân hoặc ngưỡng tĩnh (ví dụ: dịch vụ có còn phản hồi cổng kiểm tra sức khỏe hay không, tỷ lệ lỗi có vượt ngưỡng hay không). Cách tiếp cận này giúp phát hiện triệu chứng nhưng khó truy ra nguyên nhân gốc khi sự cố xảy ra ở các tổ hợp lỗi chưa dự liệu trước.
- **Khả năng quan sát hệ thống (Observability)** bắt nguồn từ lý thuyết điều khiển, là mức độ có thể suy luận được trạng thái nội tại của hệ thống chỉ từ các tín hiệu đầu ra mà hệ thống phát sinh, không cần sửa mã nguồn để chèn thêm lệnh gỡ lỗi [O1].

Để đạt được khả năng quan sát đầy đủ, các hệ thống phân tán hiện đại kết hợp **ba trụ cột tín hiệu** (Three Pillars of Observability) liên kết chặt chẽ thông qua các khóa tương quan (`request_id`, `trace_id`, `span_id`), như minh họa ở Hình 1.x1.

![](images/fig-1-obs-pillars.png){width=15.5cm}

**Hình 1.x1.** Mô hình ba trụ cột Observability và cơ chế tương quan tín hiệu trong nền tảng Ventix.

Như trình bày ở Hình 1.x1, mỗi trụ cột giải quyết một lát cắt khác nhau nhưng bổ trợ lẫn nhau:

1. **Chỉ số định lượng (Metrics):** Chuỗi dữ liệu số tổng hợp theo thời gian (time-series) có kích thước nhỏ gọn, tối ưu cho việc theo dõi xu hướng tải, tỷ lệ lỗi và độ trễ phân vị theo thời gian thực.
2. **Nhật ký có cấu trúc (Structured Logs):** Bản ghi rời rạc ở định dạng JSON ghi lại ngữ cảnh chi tiết tại từng sự kiện thực thi (lỗi nghiệp vụ, trạng thái thử lại, mã sự kiện), giúp giải thích _vì sao_ một yêu cầu thất bại.
3. **Vết thực thi phân tán (Distributed Traces):** Đồ thị cây có hướng mô tả chuỗi lời gọi nhân quả của một giao dịch đi xuyên qua các ranh giới tiến trình, mạng và hàng đợi thông điệp, giúp xác định _độ trễ hoặc lỗi phát sinh ở chặng nào_.

---

#### 1.3.12.2. Phương pháp RED, Histogram và kiểm soát độ phân tán nhãn

Đối với các dịch vụ hướng yêu cầu (request-driven), phương pháp **RED** (Rate – Errors – Duration) do Tom Wilkie đề xuất [O2] chuẩn hóa ba nhóm chỉ số phản ánh trực tiếp trải nghiệm người dùng cuối:

- **Rate ($R$):** Tốc độ xử lý yêu cầu trên một đơn vị thời gian (yêu cầu/giây) của dịch vụ $s$ trên cửa sổ trượt $\Delta t$:

$$R_s(\Delta t) = \sum_{m, r, c} \text{rate}\!\left(N_{s, m, r, c}[\Delta t]\right) \qquad (1.10)$$

trong đó $N_{s, m, r, c}$ là bộ đếm đơn điệu tăng (`_count`) số yêu cầu đã hoàn tất gắn với dịch vụ $s$, phương thức HTTP $m$, mẫu tuyến $r$ (loại trừ tuyến kiểm tra sức khỏe `/health/*`) và nhóm mã trạng thái $c \in \{\text{2xx}, \text{3xx}, \text{4xx}, \text{5xx}\}$.

- **Errors ($E$):** Tỷ lệ phần trăm yêu cầu phát sinh lỗi phía máy chủ (`status_class = "5xx"`) trên tổng lưu lượng hợp lệ ($R_s > 0$):

$$E_s(\Delta t) = 100 \times \frac{\sum_{m, r} \text{rate}\!\left(N_{s, m, r, \text{5xx}}[\Delta t]\right)}{R_s(\Delta t)} \qquad (1.11)$$

- **Duration ($D$):** Phân phối độ trễ xử lý yêu cầu đo bằng phân vị ($p_{50}, p_{95}, p_{99}$). Giá trị trung bình cộng thường che giấu độ trễ đuôi dài (tail latency) trong các đợt mở bán flash sale; ngược lại, mô hình **Histogram** trong Prometheus [O3] phân chia độ trễ thành các khoảng tích lũy (cumulative buckets) có cận trên $b_1 < b_2 < \dots < b_K < +\infty$ (ký hiệu nhãn `le`). Giá trị phân vị $\hat{q}_{\varphi}$ ở mức $\varphi \in (0, 1)$ được ước lượng bằng **nội suy tuyến tính** trong bucket đầu tiên $i$ thỏa mãn tốc độ tích lũy $C_i \ge \varphi \cdot C_{\text{total}}$:

$$\hat{q}_{\varphi} = b_{i-1} + (b_i - b_{i-1}) \cdot \frac{\varphi \cdot C_{\text{total}} - C_{i-1}}{C_i - C_{i-1}} \qquad (1.12)$$

với quy ước $b_0 = 0$, $C_0 = 0$, và $C_{\text{total}} = C_{+\infty} > 0$. Ưu điểm quyết định của Histogram tích lũy so với Summary là **tính cộng được theo nhiều thực thể dịch vụ** (`sum by (le, service)`), cho phép tính chính xác phân vị tổng hợp toàn dịch vụ mà không vi phạm toán học (không lấy trung bình của các phân vị).

**Bài toán bùng nổ độ phân tán nhãn (High Cardinality Explosion):** Trong cơ sở dữ liệu chuỗi thời gian (TSDB), mỗi tổ hợp giá trị nhãn khác nhau sinh ra một chuỗi thời gian riêng trong bộ nhớ. Với $k$ nhãn có tập giá trị $L_1, \dots, L_k$, số chuỗi thời gian tối đa tăng theo tích Descartes:

$$M_{\max} = \prod_{j=1}^{k} |L_j| \qquad (1.13)$$

Nếu đưa định danh thực thể không bị chặn (như `order_id`, `user_id`, URL thô chứa UUID hoặc `trace_id`) vào nhãn của Prometheus hoặc nhãn luồng của Loki, $M_{\max}$ tăng không giới hạn, gây cạn kiệt bộ nhớ và suy giảm hiệu năng truy vấn. Do đó, mọi nhãn chỉ số phải bị giới hạn tập giá trị hữu hạn (bounded cardinality): chỉ dùng mẫu tuyến đã đăng ký (`req.route.path`), gom tuyến lạ về `"unmatched"`, giới hạn danh sách trắng phương thức HTTP và nhóm mã phản hồi theo lớp (`2xx`–`5xx`).

---

#### 1.3.12.3. Ghi nhật ký có cấu trúc và tách biệt nhãn chỉ mục

Nhật ký dạng văn bản tự do (plain text) khó phân tích tự động và dễ bị lỗi định dạng khi có ký tự xuống dòng hoặc dữ liệu do người dùng nhập (log injection). **Ghi nhật ký có cấu trúc (Structured Logging)** chuẩn hóa mỗi dòng nhật ký thành một đối tượng JSON với các trường nhất quán (`time`, `level`, `service`, `request_id`, `trace_id`, `span_id`, `msg`).

Trong hệ thống thu thập nhật ký **Grafana Loki** [O4], thay vì đánh chỉ mục toàn văn (full-text index) tốn dung lượng như các bộ tìm kiếm truyền thống, Loki chỉ đánh chỉ mục dựa trên tập **nhãn luồng (stream labels)** có số lượng giá trị nhỏ (như `service`, `level`), còn phần thân JSON được nén thành khối (chunk). Từ lược đồ TSDB v13, Loki hỗ trợ **siêu dữ liệu có cấu trúc (Structured Metadata)** cho phép gắn các định danh có độ phân tán cao (`request_id`, `trace_id`) để tra cứu nhanh mà không làm phình chỉ mục chính.

Bên cạnh đó, hệ thống ghi nhật ký trong kiến trúc chịu tải cao phải đảm bảo hai tính chất an toàn: (1) **che dữ liệu nhạy cảm** (redaction) ngay trước khi xuất bản ghi để không làm lộ JWT, cookie, vé hàng đợi (`x-admission-token`) hay mật khẩu; và (2) **tách rời khỏi độ trễ nghiệp vụ** (non-blocking sink) để sự cố ghi tệp hoặc đầy đĩa cục bộ không tạo áp lực ngược (back-pressure) làm chậm hay gián đoạn luồng xử lý HTTP.

---

#### 1.3.12.4. Theo vết phân tán, chuẩn W3C Trace Context và ranh giới bất đồng bộ

Trong hệ thống phân tán, một **Trace** đại diện cho toàn bộ hành trình của một yêu cầu với mã định danh toàn cục `trace_id` dài 128 bit (32 ký tự thập lục phân). Mỗi bước xử lý trong hành trình đó là một **Span** mang mã `span_id` dài 64 bit (16 ký tự thập lục phân), thời điểm bắt đầu/kết thúc, loại nút (`SpanKind`: `SERVER`, `CLIENT`, `PRODUCER`, `CONSUMER`), tập thuộc tính ngữ nghĩa (semantic attributes) và liên kết tới `parent_span_id`.

Để truyền ngữ cảnh vết thống nhất giữa các dịch vụ và thư viện không phụ thuộc nhà cung cấp, đặc tả **W3C Trace Context** [O5] quy định hai tiêu đề vận chuyển chuẩn:

- `traceparent`: định dạng cố định gồm 4 thành phần ngăn cách bởi dấu gạch nối:

$$\texttt{traceparent} = \underbrace{\texttt{00}}_{\text{version}}-\underbrace{\texttt{<32 hex>}}_{\text{trace-id}}-\underbrace{\texttt{<16 hex>}}_{\text{parent-id}}-\underbrace{\texttt{0[0|1]}}_{\text{trace-flags}}$$

- `tracestate`: chuỗi cặp `key=value` tùy chọn (giới hạn độ dài và không chứa ký tự xuống dòng) lưu trạng thái bổ sung của hệ thống truy vết.

**Thách thức tại ranh giới Transactional Outbox và Apache Kafka:** Với lời gọi HTTP đồng bộ, thư viện **OpenTelemetry** [O6] tự động trích xuất và tiêm `traceparent` qua tiêu đề HTTP. Tuy nhiên, như trình bày ở mục 1.3.6, Ventix sử dụng mẫu **Transactional Outbox** để đảm bảo tính nguyên tử giữa ghi cơ sở dữ liệu và phát sự kiện Kafka. Quá trình này chia cắt luồng thực thi thành hai tiến trình hoàn toàn tách biệt về thời gian và bộ nhớ: (1) tiến trình xử lý HTTP ghi bản ghi vào bảng `outbox_events` rồi kết thúc, và (2) tiến trình nền `OutboxRelay` quét bảng này sau đó để gửi lên Kafka. Nếu không lưu bền vững ngữ cảnh W3C (`traceparent`, `tracestate`) vào bảng `outbox_events` trong cùng giao dịch nghiệp vụ, chuỗi vết sẽ bị đứt gãy thành hai trace rời rạc giữa dịch vụ phát và dịch vụ nhận (`InboxProcessor`).

Việc chuẩn hóa bộ ba _lưu ngữ cảnh tại Outbox → tạo `PRODUCER` span và tiêm header Kafka tại Relay → trích xuất và mở `CONSUMER` span riêng cho từng bản ghi tại Inbox_ giúp tái dựng trọn vẹn đường đi của một đơn hàng từ yêu cầu HTTP ban đầu cho tới các bước xử lý bất đồng bộ phía sau, đồng thời hoàn toàn không làm thay đổi tải trọng nghiệp vụ (payload) của hợp đồng sự kiện.

---

#### 1.3.12.5. Lựa chọn ngăn xếp công nghệ Observability cho Ventix

Dựa trên cơ sở lý thuyết trên và yêu cầu nhất quán với ngăn xếp TypeScript/NestJS cùng các thành phần hạ tầng đã chọn (PostgreSQL 16, Redis, Apache Kafka, Kong Gateway), Bảng 1.x1 tổng hợp các công nghệ Observability được lựa chọn cho nền tảng Ventix và lý do kỹ thuật.

**Bảng 1.x1.** Tổng hợp công nghệ và công cụ Observability lựa chọn cho nền tảng Ventix

| Thành phần                 | Công nghệ / Phiên bản lựa chọn                           | Phương án thay thế đã cân nhắc             | Lý do lựa chọn kỹ thuật                                                                                                                                                                  |
| -------------------------- | -------------------------------------------------------- | ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Đo lường chỉ số ứng dụng   | `prom-client` (v15.x) tích hợp trong `@ticketing/common` | OpenTelemetry Metrics đẩy (push)           | Nhẹ, tương thích trực tiếp mô hình kéo (pull) `/metrics` của Prometheus; kiểm soát chặt danh sách nhãn và bucket Histogram ngay trong middleware Express toàn cục                        |
| Thu thập và lưu trữ Metric | **Prometheus** (v3.13.5 LTS) + Exporters                 | InfluxDB / VictoriaMetrics                 | Chuẩn công nghiệp cho hệ sinh thái Cloud-Native; hỗ trợ ngôn ngữ truy vấn PromQL, `histogram_quantile`, giới hạn `sample_limit`/`label_limit` và kiểm thử quy tắc bằng `promtool`        |
| Ghi nhật ký ứng dụng       | **Pino** JSON Logger + `RotatingLogDestination`          | Winston / ghi văn bản `console.log`        | Hiệu năng tuần tự hóa JSON rất cao; hỗ trợ `redact` che thông tin nhạy cảm, `mixin` chèn tự động `trace_id`/`span_id` từ OpenTelemetry và luồng ghi tệp xoay vòng không chặn luồng chính |
| Bộ thu thập thống nhất     | **Grafana Alloy** (v1.10.2)                              | Promtail + OpenTelemetry Collector rời rạc | Một bộ thu thập duy nhất xử lý đồng thời hai đường ống: đọc tệp JSON log đẩy sang Loki và nhận OTLP (gRPC/HTTP) gộp lô đẩy sang Jaeger; không cần truy cập `docker.sock`                 |
| Lưu trữ & truy vấn Logs    | **Grafana Loki** (v3.5.5, lược đồ TSDB v13)              | Elasticsearch + Kibana (ELK Stack)         | Không đánh chỉ mục toàn văn nên tiết kiệm đáng kể bộ nhớ so với ELK; hỗ trợ `allow_structured_metadata` để tra cứu `trace_id`/`request_id` mà không gây bùng nổ nhãn                     |
| Theo vết phân tán          | **OpenTelemetry SDK** (OTLP/HTTP) + **Jaeger** (v2.8.0)  | Zipkin / Grafana Tempo                     | Tuân thủ chuẩn mở W3C Trace Context và OTLP; Jaeger v2 xây dựng trực tiếp trên kiến trúc OpenTelemetry, tích hợp bộ lưu trữ nhúng Badger bền vững và giao diện tìm kiếm vết trực quan    |
| Trực quan hóa hợp nhất     | **Grafana** (v13.3.2)                                    | Giao diện rời của từng công cụ             | Hợp nhất cả ba nguồn dữ liệu (Prometheus, Loki, Jaeger) trên một giao diện duy nhất; hỗ trợ khai báo bảng điều khiển dưới dạng mã nguồn (provisioning JSON) có thể kiểm thử tự động      |
