# 17 — Giám sát (observability): metric, log, trace, kiểm thử tải

## Cần biết trước

- [02 nhóm J](02_NEN_TANG_KIEN_THUC.md): ba trụ cột (metric/log/trace), phương pháp RED, phân vị p95, histogram, cardinality, span/trace, W3C traceparent.

**Ba câu tự kiểm:**

1. Vì sao không dùng `user_id` làm nhãn (label) Prometheus?
2. p95 = 300 ms nghĩa là gì? Vì sao không dùng giá trị trung bình?
3. Một đơn đi qua booking → Kafka → payment. Làm sao Jaeger nối được thành một cây vết?

## Tóm tắt 30 giây

- **Metric:** mọi service dùng chung middleware `HttpMetrics` (prom-client) ghi histogram `http_server_request_duration_seconds` với 4 nhãn có số giá trị giới hạn (service, method, route **dạng mẫu**, status_class 2xx/4xx/5xx). Ngoài ra có metric nghiệp vụ: kết quả giữ ghế, hoàn tiền, độ trễ relay outbox, chất lượng AI. Prometheus scrape mỗi 15 s.
- **Log:** Pino ghi JSON, mỗi dòng có `service`, `level`, `request_id`, `trace_id`, `span_id`; che authorization, cookie, admission token, password, token. Log ghi ra file; Alloy đọc file và đẩy sang Loki với **chỉ hai nhãn** service và level.
- **Trace:** OpenTelemetry (HTTP + Express) gửi OTLP tới Alloy rồi sang Jaeger. Trace context được lưu vào outbox, đi kèm header Kafka và được khôi phục ở Inbox, nên một luồng nghiệp vụ là một cây vết liền mạch.
- **Grafana:** 5 dashboard được nạp từ file JSON.
- **Hạn chế lớn:** không có cảnh báo (alert rule); 4 service không được scrape; kiểm thử tải 5.000 VU **chưa đạt**.

## Bản chất

| Trụ cột | Trả lời câu hỏi                      | Công cụ Ventix             | Phương án khác                                                 |
| ------- | ------------------------------------ | -------------------------- | -------------------------------------------------------------- |
| Metric  | "Cái gì đang chậm/lỗi, từ khi nào?"  | Prometheus (pull)          | InfluxDB, Datadog (trả phí)                                    |
| Log     | "Chuyện gì đã xảy ra với request X?" | Pino → file → Alloy → Loki | ELK (Elasticsearch nặng hơn nhiều; Loki chỉ đánh chỉ mục nhãn) |
| Trace   | "Chậm ở chặng nào?"                  | OTel → Alloy → Jaeger      | Zipkin, Tempo                                                  |

**Vì sao log ghi ra file mà không đọc qua docker.sock?** Báo cáo 2.6.3: quyền đọc docker.sock tương đương quyền quản trị máy chủ. Alloy chỉ cần quyền đọc một thư mục.

**Cardinality:** mỗi tổ hợp giá trị nhãn là một chuỗi thời gian riêng. Nhãn `route="/v1/orders/:orderId"` có 1 giá trị; nếu dùng `route="/v1/orders/1a2b..."` thì mỗi đơn tạo một chuỗi mới và Prometheus sẽ cạn bộ nhớ.

## Vận dụng trong Ventix

| Khái niệm                 | Vị trí                                                                                                  | Vai trò                                                                                                                                       |
| ------------------------- | ------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Histogram HTTP            | `packages/common/src/http-metrics.ts:26-32`                                                             | Bucket 5 ms → 10 s                                                                                                                            |
| Route dạng mẫu            | `http-metrics.ts:47-51`                                                                                 | `req.route.path` (mẫu đã đăng ký); không khớp route nào thì `unmatched`; không bao giờ dùng URL thật                                          |
| Bỏ qua /metrics           | `http-metrics.ts:38-42`                                                                                 | Scrape không tự đo chính nó                                                                                                                   |
| Log JSON + che dữ liệu    | `packages/common/src/logger.ts:20-44`                                                                   | redact 5 đường dẫn; mixin gắn request_id, trace_id, span_id                                                                                   |
| OTel                      | `services/*/src/telemetry.ts` (ví dụ booking: dòng 7-28)                                                | Chỉ bật khi có `OTEL_EXPORTER_OTLP_ENDPOINT` (dev-apps: `http://alloy:4318`, `docker-compose.dev-apps.yml:31`); chỉ instrument HTTP + Express |
| Trace qua Kafka           | `packages/outbox-inbox/src/outbox-service.ts:23`, `outbox-relay.ts:117-132`, `inbox-consumer.ts:80-107` | PRODUCER span + traceparent → CONSUMER span                                                                                                   |
| Prometheus                | `infra/prometheus/prometheus.yml`                                                                       | scrape 15 s; job exporters (kafka, redis), postgres (4 cụm), application (file_sd)                                                            |
| Danh sách app được scrape | `infra/prometheus/targets/apps.json:1-8`                                                                | **identity, event, booking, payment, ticket, ai** (6/10)                                                                                      |
| Lưu trữ                   | `docker-compose.dev-apps.yml:357-358`                                                                   | Prometheus 7 ngày / 1 GB                                                                                                                      |
| Alloy                     | `infra/alloy/config.alloy:2-35`                                                                         | file `/var/log/ticketing/*.log` → nhãn service, level → Loki; OTLP → Jaeger                                                                   |
| Loki                      | `infra/loki/config.yml:22-26`                                                                           | `retention_period: 7d`                                                                                                                        |
| Jaeger                    | `infra/jaeger/config.yml:18-40`                                                                         | Badger, TTL span 168 h                                                                                                                        |
| Dashboard                 | `infra/grafana/dashboards/{red,system,business,logs,ai}.json`                                           | Nạp tự động qua provisioning                                                                                                                  |
| Metric nghiệp vụ          | ví dụ `services/booking/src/seat-hold/seat-hold.service.ts:82, 89, 96` (`seatHoldOutcomes`)             | conflict / limit / success                                                                                                                    |
| Kiểm thử tải              | `infra/k6/s1-seat-contention.js`; kết quả `docs/test-reports/s1-baseline.md`                            |                                                                                                                                               |

```mermaid
flowchart LR
  subgraph App[10 service NestJS]
    M[HttpMetrics /metrics]
    L[pino → /var/log/ticketing/*.log]
    T[OTel SDK]
  end
  P[Prometheus 15 s] -->|pull, chỉ 6 app| M
  P -->|pull| EX[kafka/redis/postgres×4 exporter]
  A[Grafana Alloy] -->|đọc file| L
  A -->|nhãn service, level| LK[Loki 7d]
  T -->|OTLP http :4318| A
  A -->|OTLP grpc :4317| J[Jaeger Badger 168h]
  G[Grafana 5 dashboard] --> P & LK & J
  K[Kong] -. 404 với /metrics .-x Internet((Internet))
```

## Liên hệ báo cáo

| Báo cáo                                                                 | Vị trí                    | Code                                                                                                                                                                                                                                                 | Khớp?              |
| ----------------------------------------------------------------------- | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| H1.6: Prometheus v3.13.5, Loki v3.5.5, Jaeger v2.8.0, Grafana 13.3.2    | H1.6                      | Image ghim đúng phiên bản (`docker-compose.dev-apps.yml:353-403`)                                                                                                                                                                                    | ✅                 |
| Middleware prom-client, route chuẩn hóa, status gộp nhóm                | 3.4.1, tr. 62 (PDF 80)    | ✅                                                                                                                                                                                                                                                   | ✅                 |
| Pino JSON có request_id, trace_id, span_id; che token, cookie, mật khẩu | 3.4.1                     | ✅                                                                                                                                                                                                                                                   | ✅                 |
| traceparent lưu cùng Outbox, cây vết 3 chặng                            | 3.4.1                     | ✅ (khi bật OTel)                                                                                                                                                                                                                                    | ✅                 |
| Scrape 15 s; cả ba kho lưu 7 ngày; nhãn Loki chỉ service + level        | 3.4.2                     | Prometheus 7d ✅; Jaeger 168h ✅; Loki: có `retention_period: 7d` nhưng compactor **không** có `retention_enabled: true`. Theo tài liệu Loki, khi đó compactor không xóa dữ liệu, nên retention có thể không hiệu lực (⚠️ chưa kiểm chứng chạy thật) | ⚠️                 |
| 5 dashboard (Bảng 3.2, tr. 63 (PDF 81))                                 | Bảng 3.2                  | 5 file JSON ✅. Tiêu đề `red.json` bị lỗi mã hóa thành "VENTIX ? HTTP RED"                                                                                                                                                                           | ✅ / lỗi trình bày |
| HTTP RED "của từng dịch vụ"                                             | Bảng 3.2                  | Chỉ 6 service có dữ liệu. finance, merch, notification, resale dùng metric **khác tên** (`http_request_duration_seconds`, ví dụ `services/finance/src/metrics/metrics.ts`) và **không có trong** `apps.json`                                         | ❌ ghi 08          |
| Business: "Kết quả giữ ghế, kết quả hoàn tiền"                          | Bảng 3.2                  | 2 panel; tiêu đề panel còn ghi "(No data until Booking is deployed/scraped)"                                                                                                                                                                         | ✅ (mỏng)          |
| System: Redis, Kafka, bốn cụm PostgreSQL                                | Bảng 3.2; 2.6.3           | 4 postgres_exporter ✅                                                                                                                                                                                                                               | ✅                 |
| Mục tiêu p95 < 300 ms với 10.000 người xem; 5xx < 1%                    | Bảng 2.3, tr. 25 (PDF 43) | **Chưa đo kịch bản này.** S1 chỉ đo giữ ghế: smoke 100 VU p95 230,86 ms (đạt); 5.000 VU lỗi kết nối 86–96%, p95 của request thành công 1,9–3,3 s. Báo cáo test tự ghi "Chưa nghiệm thu G1"                                                           | ❌ ghi 08          |
| Hạn chế: "khả năng mở rộng ngang chưa được kiểm chứng"                  | 3.7.2, tr. 74 (PDF 92)    | Đúng, trung thực                                                                                                                                                                                                                                     | ✅                 |

## Kết quả kiểm thử tải S1 (`docs/test-reports/s1-baseline.md`)

Môi trường: một laptop (Ryzen 5 6600HS, 6 core/12 luồng, ~13,7 GiB RAM), k6 và booking chạy cùng máy, **một replica booking**, `ADMISSION_REQUIRED=false`, telemetry tắt.

|                      | Trực tiếp 5.000 VU | Qua Kong 5.000 VU | Smoke 100 VU |
| -------------------- | ------------------ | ----------------- | ------------ |
| 201 / 409 / 5xx      | 597 / 82 / 0       | 203 / 12 / 0      | 98 / 2 / 0   |
| Lỗi kết nối          | 86,42%             | 95,70%            | 0%           |
| p95 chỉ tính 201/409 | 3.261 ms           | 1.916 ms          | 230,86 ms    |
| **Oversell**         | **0**              | **0**             | **0**        |

**Cách trình bày khi bảo vệ:** tính đúng đắn đã được chứng minh dưới tải: không bán trùng, số ghế giữ thành công bằng đúng số key trong Redis. Thông lượng thì chưa: lỗi kết nối do một máy vừa phát tải vừa chạy hệ thống (giới hạn socket và kết nối của Windows/Docker Desktop), chưa phải giới hạn của Lua. Không được nói là "đạt 10.000 người".

k6 không đặt ngưỡng độ trễ (`infra/k6/s1-seat-contention.js:33-39` chỉ kiểm số iteration, checks, success, unexpected, 5xx).

## Kịch bản lỗi (vận hành)

| #   | Tình huống                | Quan sát được bằng gì                                                                                                                         |
| --- | ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | booking p95 tăng vọt      | Dashboard RED (panel p95 theo service) → Loki lọc `service="booking", level="error"` → lấy trace_id → Jaeger                                  |
| 2   | Kafka sập                 | System dashboard (kafka brokers); metric độ trễ relay outbox tăng                                                                             |
| 3   | Một cụm PG sập            | `pg_up` theo cụm = 0                                                                                                                          |
| 4   | finance lỗi 5xx           | **Không thấy trên RED** (không được scrape), chỉ thấy qua log                                                                                 |
| 5   | Lỗi xảy ra lúc 3 giờ sáng | **Không ai được báo**: không có Alertmanager hay alert rule (`prometheus.yml` không có `rule_files`)                                          |
| 6   | Không có lưu lượng        | Dashboard hiện "No data" thay vì 0% lỗi (biểu thức `and on(service) up == 1`, kiểm bằng `infra/prometheus/red.test.yml`) — tránh báo khỏe giả |

## Cấu hình và con số

| Tham số                   | Giá trị                             | Nguồn                                 |
| ------------------------- | ----------------------------------- | ------------------------------------- |
| scrape_interval / timeout | 15 s / 5 s                          | `prometheus.yml:2-3`                  |
| Giới hạn mẫu              | sample_limit 20.000, label_limit 20 | job application                       |
| Bucket histogram          | 0.005 … 10 s (11 bucket)            | `http-metrics.ts:30`                  |
| Retention Prometheus      | 7d / 1 GB                           | `docker-compose.dev-apps.yml:357-358` |
| Retention Loki            | 7d (có thể không hiệu lực)          | `loki/config.yml:24`                  |
| TTL Jaeger                | 168 h                               | `jaeger/config.yml:27-28`             |
| Nhãn Loki                 | service, level                      | `alloy/config.alloy:15`               |

## Giới hạn

1. **Không có cảnh báo.** Dashboard chỉ hữu ích khi có người đang nhìn.
2. **Thiếu 4 service** trên RED (tên metric khác + không có trong targets).
3. Không cấu hình sampler cho OTel (mặc định lấy mẫu 100%). Tải cao sẽ tốn tài nguyên.
4. Không instrument pg, ioredis, kafkajs ở mức thư viện: trace chỉ có span HTTP, span outbox publish và span Inbox process; không thấy từng câu SQL.
5. Retention của Loki có thể không hiệu lực.
6. Kiểm thử tải chưa đạt mục tiêu; chưa đo checkout, thanh toán, hay kịch bản Redis restart dưới tải.

## Câu hỏi

**Cơ bản**

1. ⭐ Ba trụ cột observability là gì? → Bảng Bản chất.
2. ⭐ RED là gì? → Rate, Errors, Duration (báo cáo 1.3.7).
3. Vì sao p95 mà không dùng trung bình? → Trung bình che mất nhóm nhỏ request rất chậm.
4. Log có lộ token không? → Redact (`logger.ts:25-34`).

**Đào sâu** 5. ⭐ Làm sao nối trace qua Kafka? → traceparent lưu trong outbox → header Kafka → Inbox extract. 6. Vì sao Loki chỉ dùng 2 nhãn? → Cardinality; trace_id để trong nội dung hoặc metadata. 7. Vì sao `route` là mẫu? → Cardinality. 8. ⭐ Kết quả load test ra sao? → Phải nói thật (mục trên). 9. p95 tính từ histogram thế nào? → `histogram_quantile(0.95, sum by (le, service)(rate(..._bucket[1m])))`, nội suy tuyến tính trong bucket nên chỉ là xấp xỉ.

**Bẫy** 10. ⭐ "Hệ thống chịu được 10.000 người chưa?" → Chưa kiểm chứng. Đã chứng minh không bán trùng dưới 5.000 VU trên 1 máy; thông lượng bị giới hạn bởi môi trường. Báo cáo 3.7.2 đã ghi hạn chế này. 11. "Sự cố ban đêm ai biết?" → Chưa có alerting; là việc cần làm tiếp (Alertmanager + rule cho 5xx > 1%, p95 > 300 ms, relay lag). 12. "Dashboard RED có đủ 10 service không?" → Không, có 6. Thừa nhận (08).

## Tự kiểm tra

- [ ] Kể 4 nhãn của histogram HTTP và lý do từng nhãn có số giá trị giới hạn.
- [ ] Vẽ đường đi của log và của trace.
- [ ] Đọc thuộc 4 con số của S1 (5.000 VU, lỗi kết nối 86%/96%, smoke p95 231 ms, oversell 0).
