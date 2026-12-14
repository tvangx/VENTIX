# CHƯƠNG 2: PHÂN TÍCH VÀ THIẾT KẾ HỆ THỐNG (PHẦN KHẢ NĂNG QUAN SÁT HỆ THỐNG)

> _Ghi chú phạm vi tích hợp: Tài liệu này chứa phần bổ sung yêu cầu phi chức năng (**2.1.3b**), biểu đồ lớp (**2.4.1b**), biểu đồ tuần tự (**2.4.2b**), thiết kế mở rộng cơ sở dữ liệu và phân quyền giám sát (**2.5.x**) và kiến trúc quan sát hệ thống (**2.6.3**) dùng để ghép vào Chương 2 của quyển đồ án chung. Không bao gồm nội dung triển khai hay vận hành máy chủ._

---

### 2.1.3b. Bổ sung yêu cầu phi chức năng về khả năng quan sát hệ thống

Bên cạnh các yêu cầu phi chức năng về hiệu năng flash sale, an toàn dữ liệu cá nhân và tính nhất quán giao dịch, nền tảng Ventix bổ sung năm nhóm yêu cầu phi chức năng chuyên biệt cho phân hệ Observability nhằm đảm bảo hệ thống giám sát đáng tin cậy mà không gây suy giảm hay rủi ro cho các dịch vụ lõi. Bảng 2.x1 tóm tắt các yêu cầu và cơ chế thiết kế tương ứng.

**Bảng 2.x1.** Yêu cầu phi chức năng đối với khả năng quan sát hệ thống (Observability)

| Nhóm yêu cầu                                     | Yêu cầu cụ thể                                                                                                                                 | Cơ chế thiết kế đáp ứng                                                                                                                                                                                                              |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Không ảnh hưởng đường nghiệp vụ (Non-intrusive)  | Lỗi bộ thu thập, gián đoạn OTLP hoặc lỗi ghi tệp nhật ký không được làm chậm, chặn hoặc gây lỗi HTTP/Kafka cho nghiệp vụ đặt vé                | Khởi tạo OpenTelemetry dạng tùy chọn (tắt hoàn toàn nếu không cấu hình endpoint); `RotatingLogDestination` dùng hàng đợi bất đồng bộ giới hạn 10.000 dòng, gọi `callback()` ngay; lỗi telemetry không làm thay đổi kết quả giao dịch |
| Kiểm soát độ phân tán nhãn (Cardinality Control) | Không phát sinh chuỗi thời gian hoặc luồng nhật ký tăng vô hạn theo `order_id`, `user_id`, URL thô hay `trace_id`                              | Dùng mẫu tuyến `req.route.path` (tuyến lạ gộp thành `"unmatched"`), danh sách trắng 9 phương thức HTTP, lớp mã trạng thái `2xx`–`5xx`; Prometheus đặt `sample_limit`/`label_limit`; Loki chỉ đánh nhãn `service`/`level`             |
| Bảo mật dữ liệu và quyền tối thiểu               | Không rò rỉ token, cookie, mật khẩu trong nhật ký; không lộ cổng `/metrics` ra công khai; không cấp quyền đọc dữ liệu nghiệp vụ cho exporter   | Pino `redact` 5 trường nhạy cảm; Kong áp quy tắc `block-metrics` trả `404` cho truy cập công khai; Alloy chỉ đọc thư mục log (không dùng `docker.sock`); PostgreSQL dùng vai trò `ticketing_monitor` chỉ có `pg_monitor`             |
| Chống báo khỏe giả (Anti-False-Healthy)          | Không hiển thị tỷ lệ lỗi `0%` hoặc độ trễ `0 ms` khi dịch vụ chưa có lưu lượng, bị tắt hoặc chưa nâng cấp metric mới                           | Tách riêng chỉ số khả năng thu thập (`up`), sự hiện diện của metric (`count > 0`) và nhóm RED; kẹp điều kiện `rate > 0` và `up == 1` trong PromQL để các trường hợp thiếu dữ liệu hiển thị rõ `No data`                              |
| Tương quan đầu-cuối đồng bộ & bất đồng bộ        | Cho phép lần vết một giao dịch xuyên suốt từ HTTP qua Transactional Outbox, Apache Kafka tới Inbox Consumer và đối chiếu ngay với nhật ký JSON | Chuẩn W3C Trace Context (`traceparent`/`tracestate`) lưu bền vững tại `outbox_events.trace_context`, tiêm vào header Kafka và trích xuất riêng từng bản ghi; logger tự động chèn `trace_id`, `span_id`, `request_id`                 |

---

### 2.4.1b. Biểu đồ lớp thành phần đo lường và lan truyền ngữ cảnh vết

Để đảm bảo mọi vi dịch vụ trong nền tảng sử dụng cùng một chuẩn đo lường, ghi nhật ký và truy vết mà không sao chép mã nguồn lặp lại, hệ thống đóng gói các thành phần cốt lõi vào hai gói thư viện dùng chung trong monorepo là `@ticketing/common` (tầng HTTP và nhật ký) và `@ticketing/outbox-inbox` (tầng truyền thông sự kiện bất đồng bộ). Biểu đồ lớp thiết kế được trình bày ở Hình 2.x1.

![](images/fig-2-obs-class.png){width=15.5cm}

**Hình 2.x1.** Biểu đồ lớp các thành phần đo lường chỉ số, ghi nhật ký có cấu trúc và lan truyền ngữ cảnh vết.

Chi tiết trách nhiệm và các bất biến thiết kế của từng lớp/mô-đun trong Hình 2.x1 được tổng hợp tại Bảng 2.x2.

**Bảng 2.x2.** Đặc tả vai trò các lớp và mô-đun Observability dùng chung

| Gói / Lớp                                                        | Trách nhiệm chính                                                                                                                                      | Bất biến thiết kế quan trọng                                                                                                                    |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `@ticketing/common` · `RequestIdMiddleware`                      | Tiếp nhận hoặc sinh mới `requestId` (UUID), phản hồi tiêu đề `X-Request-Id`, tách `traceId` dự phòng từ `traceparent` và khởi tạo ngữ cảnh bất đồng bộ | Kiểm tra `x-request-id` đầu vào theo biểu thức chính quy `^[A-Za-z0-9._-]{1,128}$` để chặn log injection trước khi đưa vào `AsyncLocalStorage`  |
| `@ticketing/common` · `RequestContext`                           | Lưu trữ `{ requestId, traceId? }` theo từng chuỗi thực thi bất đồng bộ dựa trên `AsyncLocalStorage` của Node.js                                        | Tự động cô lập giữa các yêu cầu đồng thời mà không phải truyền tham số ngữ cảnh thủ công qua từng hàm nghiệp vụ                                 |
| `@ticketing/common` · `HttpMetrics`                              | Đăng ký Histogram `http_server_request_duration_seconds` (11 bucket từ `5 ms` đến `10 s`) và ghi nhận độ trễ khi phản hồi hoàn tất                     | Dùng `WeakSet<Response>` và `res.once("finish")` để ghi đúng một lần cho mỗi yêu cầu; loại trừ `/metrics`; tuyệt đối không đưa URL thô vào nhãn |
| `@ticketing/common` · `LoggerFactory` (`createLogger`)           | Khởi tạo bộ ghi JSON Pino kèm cấu hình che trường nhạy cảm và hàm `mixin()` đọc trực tiếp OpenTelemetry active span                                    | Ưu tiên `trace_id`/`span_id` từ OpenTelemetry SDK đang hoạt động; hỗ trợ xuất đa luồng đồng thời ra `stdout` và tệp xoay vòng                   |
| `@ticketing/common` · `RotatingLogDestination`                   | Luồng ghi tệp JSON kế thừa `stream.Writable`, quản lý hàng đợi nội bộ và xoay tệp khi chạm ngưỡng `maxBytes` / `maxFiles`                              | Hàng đợi tối đa `10.000` bản ghi; gọi `callback()` ngay khi nhận dữ liệu để thao tác đĩa không bao giờ ảnh hưởng thời gian phản hồi nghiệp vụ   |
| `@ticketing/outbox-inbox` · `TraceContextPropagator`             | Cung cấp ba hàm chuẩn hóa `captureTraceContext`, `parseStoredTraceContext`, `extractTraceContext` chỉ cho cặp W3C `traceparent`/`tracestate`           | Bỏ qua mọi dữ liệu sai định dạng hoặc `tracestate` > 512 ký tự / chứa ký tự xuống dòng; không bao giờ lưu `baggage` hay header tùy ý            |
| `@ticketing/outbox-inbox` · `OutboxService`                      | Xác thực thông điệp theo hợp đồng sự kiện, chụp ngữ cảnh vết đang hoạt động và chèn vào `outbox_events` trong cùng giao dịch SQL nghiệp vụ             | Nếu giao dịch nghiệp vụ rollback thì cả bản ghi sự kiện lẫn `trace_context` đều tự động hủy nguyên tử                                           |
| `@ticketing/outbox-inbox` · `OutboxRelay` & `OutboxRelayMetrics` | Đọc các bản ghi chưa phát (`FOR UPDATE SKIP LOCKED`), mở `PRODUCER` span, tiêm header Kafka, gửi lô `acks = -1` và ghi 3 chỉ số Prometheus             | Cập nhật `outbox_relay_published_total`, `outbox_relay_errors_total`, `outbox_relay_publish_lag_seconds`; luôn đóng span trong khối `finally`   |
| `@ticketing/outbox-inbox` · `InboxProcessor`                     | Trích xuất W3C header riêng cho từng bản ghi Kafka, mở `CONSUMER` span, xử lý lũy đẳng trên `processed_events` và quản lý retry/DLQ                    | Thiếu hoặc sai header vết vẫn xử lý sự kiện bình thường (không làm hỏng luồng tiêu thụ); mỗi bản ghi có phạm vi span cô lập hoàn toàn           |

---

### 2.4.2b. Biểu đồ tuần tự lan truyền ngữ cảnh vết đầu-cuối qua HTTP và Outbox/Kafka/Inbox

Một trong những điểm phức tạp nhất của kiến trúc hướng sự kiện là giữ liên tục cây truy vết khi yêu cầu rời khỏi đường gọi HTTP đồng bộ sang tiến trình gửi-nhận bất đồng bộ qua cơ sở dữ liệu và Apache Kafka. Hình 2.x2 mô tả chi tiết trình tự tương tác đầu-cuối cho một giao dịch điển hình (ví dụ tạo và xác nhận đơn đặt vé giữa dịch vụ `booking` và các dịch vụ tiêu thụ như `payment`, `ticket`, `ai`), kèm các luồng đẩy dữ liệu quan sát song song về Prometheus, Loki và Jaeger.

![](images/fig-2-obs-seq-trace.png){width=16cm}

**Hình 2.x2.** Biểu đồ tuần tự lan truyền ngữ cảnh vết W3C Trace Context qua HTTP, Transactional Outbox, Apache Kafka và Inbox Consumer.

Quan sát Hình 2.x2 cho thấy ba thuộc tính then chốt của luồng tương quan:

1. **Ở chặng HTTP đồng bộ:** `RequestIdMiddleware` và instrumentation HTTP/Express của OpenTelemetry khởi tạo `SERVER` span gốc (`trace_id = T`, `span_id = S1`). Trong suốt giao dịch nghiệp vụ, mọi dòng log Pino đều tự động mang cặp `(request_id, trace_id = T, span_id = S1)`, còn `HttpMetrics` đo chính xác thời gian cho đến sự kiện `finish` của phản hồi.
2. **Tại ranh giới bền vững Outbox:** Trước khi đóng giao dịch SQL, `OutboxService.add()` gọi `captureTraceContext()` để tuần tự hóa `traceparent = 00-T-S1-01` vào cột `outbox_events.trace_context` (JSONB). Khi `OutboxRelay.tick()` chạy ở vòng quét nền sau đó (mặc định chu kỳ 200 ms), nó khôi phục ngữ cảnh cha `S1`, tạo `PRODUCER` span `S2` (`"messaging publish"`) thuộc cùng `trace_id = T`, rồi tiêm `traceparent = 00-T-S2-01` vào tiêu đề bản ghi Kafka trước khi gọi `sendBatch`.
3. **Tại phía tiêu thụ bất đồng bộ:** Khi dịch vụ đích nhận bản ghi từ Kafka, `InboxProcessor.process()` trích xuất `traceparent` từ tiêu đề bản ghi đó để tạo `CONSUMER` span `S3` (`"messaging process"`) có cha là `S2` và vẫn thuộc `trace_id = T`. Nhờ đó, trên giao diện Grafana/Jaeger, quản trị viên chỉ cần tra một `trace_id = T` duy nhất là xem được liền mạch cả cây span (`S1 → S2 → S3`) lẫn toàn bộ dòng log JSON từ tất cả các dịch vụ tham gia giao dịch trên Loki.

---

### 2.5.x. Thiết kế mở rộng dữ liệu và phân quyền giám sát cơ sở dữ liệu

#### 2.5.x.1. Cột lưu ngữ cảnh vết trên bảng `outbox_events`

Để hỗ trợ lan truyền vết qua mẫu Transactional Outbox mà không thay đổi cấu trúc các bảng nghiệp vụ cũng như không làm thay đổi lược đồ hợp đồng sự kiện (`@ticketing/event-contracts`), bảng `outbox_events` tại các dịch vụ sử dụng Outbox được bổ sung một cột mở rộng duy nhất theo kiểu tăng thêm (additive migration):

- **Tên cột:** `trace_context`
- **Kiểu dữ liệu và ràng buộc:** `JSONB NULL` (không có giá trị mặc định bắt buộc; các bản ghi cũ hoặc các dịch vụ chưa bật OpenTelemetry lưu giá trị `NULL`).
- **Cấu trúc giá trị lưu trữ:** Đối tượng JSON tối giản gồm đúng hai khóa tùy chọn theo đặc tả W3C: `{"traceparent": "00-<32hex>-<16hex>-0[0|1]", "tracestate": "<optional <=512 chars>"}`. Hệ thống cố ý **không** lưu `baggage`, tiêu đề HTTP tùy ý hay dữ liệu người dùng vào cột này để ngăn nguy cơ rò rỉ dữ liệu cá nhân và giới hạn dung lượng lưu trữ.

#### 2.5.x.2. Thiết kế vai trò giám sát cơ sở dữ liệu quyền tối thiểu (`ticketing_monitor`)

Trong kiến trúc database-per-service của Ventix, dữ liệu ứng dụng được phân tách thành bốn cụm PostgreSQL 16 độc lập (`shared` cho các dịch vụ dùng chung, `booking` cho `booking_db`, `payment` cho `payment_db` và `ticket` cho `ticket_db`). Việc cấp tài khoản quản trị cơ sở dữ liệu cho bộ thu thập chỉ số (`postgres_exporter`) vi phạm nghiêm trọng nguyên tắc đặc quyền tối thiểu (Principle of Least Privilege). Do đó, mỗi cụm PostgreSQL được thiết kế một vai trò chuyên biệt `ticketing_monitor` (`infra/postgres/monitoring-role.sql`) với các thuộc tính chặt chẽ như Bảng 2.x3.

**Bảng 2.x3.** Đặc tả thuộc tính và quyền hạn của vai trò giám sát `ticketing_monitor` trên PostgreSQL 16

| Hạng mục cấu hình   | Giá trị thiết kế                                                                                  | Ý nghĩa bảo mật và kỹ thuật                                                                                                                           |
| ------------------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Thuộc tính vai trò  | `LOGIN`, `NOSUPERUSER`, `NOCREATEDB`, `NOCREATEROLE`, `NOINHERIT`, `NOREPLICATION`, `NOBYPASSRLS` | Ngăn hoàn toàn khả năng tạo bảng, sửa quyền, sao chép dữ liệu (replication) hoặc vượt qua chính sách bảo mật mức hàng (RLS)                           |
| Giới hạn kết nối    | `CONNECTION LIMIT 3`                                                                              | Bảo đảm trình thu thập chỉ số không bao giờ chiếm dụng cạn kiệt bể kết nối (connection pool) của dịch vụ nghiệp vụ                                    |
| Quyền nhóm hệ thống | `GRANT pg_monitor TO ticketing_monitor WITH INHERIT TRUE, SET FALSE`                              | Cung cấp quyền chỉ đọc thống kê cụm (`pg_stat_*`, `pg_database_size()`) thông qua `pg_read_all_stats`; cấm chuyển vai trò (`SET FALSE`)               |
| Quyền kết nối CSDL  | Chỉ `GRANT CONNECT ON DATABASE postgres`; thu hồi toàn bộ quyền trên mọi `*_db`                   | Không thể kết nối vào các cơ sở dữ liệu nghiệp vụ (`booking_db`, `payment_db`, `ticket_db`,...) và hoàn toàn không có `USAGE`/`SELECT` bảng nghiệp vụ |

Một điểm kỹ thuật quan trọng cần lưu ý ở PostgreSQL 16 là hành vi của `NOINHERIT`: từ phiên bản PostgreSQL 16 trở đi [O7], thuộc tính `NOINHERIT` ở mức vai trò làm cho các lệnh `GRANT <role> TO <user>` mặc định có `inherit_option = false`. Vì `postgres_exporter` không thực hiện lệnh `SET ROLE`, nếu không khai báo tường minh `WITH INHERIT TRUE, SET FALSE` thì vai trò giám sát sẽ không thừa kế được `pg_read_all_stats` và mọi truy vấn thống kê sẽ thất bại. Thiết kế SQL kèm khối kiểm chứng tự động (`DO $$ ... $$`) sau khi cấp quyền giúp bảo đảm trạng thái quyền luôn chính xác và lũy đẳng trên cả bốn cụm.

---

### 2.6.3. Kiến trúc quan sát và giám sát hệ thống

Kiến trúc phân hệ Observability của Ventix được thiết kế theo mô hình **tách biệt độc lập (additive standalone architecture)** gồm bốn tầng chức năng rõ ràng, đảm bảo thu thập đủ ba trụ cột tín hiệu mà không làm thay đổi giao thức nghiệp vụ hay mở rộng bề mặt tấn công của các dịch vụ lõi. Hình 2.x3 trình bày biểu đồ kiến trúc thành phần của toàn bộ phân hệ.

![](images/fig-2-obs-arch.png){width=16cm}

**Hình 2.x3.** Biểu đồ kiến trúc thành phần phân hệ Khả năng quan sát hệ thống (Observability) của nền tảng Ventix.

Bốn quyết định kiến trúc cốt lõi thể hiện trong Hình 2.x3 bao gồm:

1. **Bảo vệ cổng `/metrics` tại biên mạng (Kong Gateway):** Các vi dịch vụ mở đường dẫn `/metrics` trên mạng nội bộ để Prometheus kéo chỉ số, đồng thời Kong Gateway áp dụng quy tắc chặn (`block-metrics`) trả mã `404` đối với mọi yêu cầu `GET`/`OPTIONS` từ bên ngoài tới `/api/{identity,event,booking,payment,ticket}/metrics`, ngăn lộ thông tin nội bộ của hệ thống ra công khai.
2. **Mỗi cụm PostgreSQL một exporter chuyên biệt:** Thay vì sử dụng chế độ đa đích `/probe` (đang ở trạng thái thử nghiệm BETA trên `postgres_exporter v0.17.1`), kiến trúc gắn bốn thực thể `postgres_exporter` độc lập tương ứng với bốn cụm `shared`, `booking`, `payment`, `ticket` kèm nhãn cố định `cluster`, đi cùng `kafka-exporter` và `redis-exporter` để tách bạch lỗi kết nối ở từng hạ tầng dữ liệu.
3. **Thu thập nhật ký chỉ đọc qua tệp xoay vòng — không sử dụng `docker.sock`:** Thay vì gắn trực tiếp socket quản trị Docker (`docker.sock`) vốn tạo rủi ro leo thang đặc quyền trên máy chủ, ứng dụng ghi đồng thời JSON log ra `stdout` và tệp xoay vòng có giới hạn; Grafana Alloy chỉ gắn thư mục tệp ở chế độ chỉ đọc (`read-only`) để đọc và đẩy về Loki, đồng thời nhận các span OTLP (gRPC/HTTP) gộp lô đẩy sang Jaeger v2.
4. **Hợp nhất truy vấn và phân tích trên Grafana:** Ba kho dữ liệu chuyên biệt (Prometheus cho chuỗi thời gian, Loki cho nhật ký JSON, Jaeger v2 kèm lưu trữ Badger cục bộ cho cây vết) đều được khai báo làm nguồn dữ liệu read-only cho Grafana, phục vụ năm bảng điều khiển chuyên trách bao phủ từ tầng mạng HTTP, tầng hạ tầng dữ liệu, tầng nghiệp vụ, tầng điều tra vết/nhật ký cho tới tầng chất lượng dịch vụ AI.
