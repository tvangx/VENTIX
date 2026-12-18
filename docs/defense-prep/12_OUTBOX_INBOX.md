# 12 — Transactional Outbox và Inbox (`packages/outbox-inbox`)

## Cần biết trước

- [02 nhóm C](02_NEN_TANG_KIEN_THUC.md): ghi kép (dual-write), at-least-once, idempotency.
- [02 nhóm G](02_NEN_TANG_KIEN_THUC.md): Kafka producer/consumer, offset, consumer group, DLQ.
- [02 nhóm B](02_NEN_TANG_KIEN_THUC.md): `FOR UPDATE SKIP LOCKED`, transaction.

**Ba câu tự kiểm:**

1. Viết `await db.commit(); await kafka.send(...)`. Tiến trình chết giữa hai dòng thì điều gì xảy ra? Đảo thứ tự hai dòng thì sao?
2. "Exactly-once" trong hệ phân tán thường được hiện thực bằng cách nào?
3. Commit offset _trước_ khi xử lý message thì sai ở đâu?

## Tóm tắt 30 giây

**Outbox:** service không gửi Kafka trực tiếp. Nó INSERT sự kiện vào bảng `outbox_events` **trong cùng transaction** với thay đổi nghiệp vụ, nên hai việc cùng thành công hoặc cùng thất bại. Một **relay** chạy nền cứ 200 ms lấy tối đa 100 dòng chưa gửi (`FOR UPDATE SKIP LOCKED`), gửi lên Kafka (idempotent, acks=-1), rồi đánh dấu `published_at`. Như vậy sự kiện không bao giờ mất nhưng **có thể bị gửi trùng**.
**Inbox:** consumer INSERT `(message_id, consumer)` vào `processed_events` với `ON CONFLICT DO NOTHING` **trong cùng transaction** với handler. Không chèn được dòng nào nghĩa là đã xử lý rồi, bỏ qua. Offset chỉ được commit sau khi xử lý xong. Lỗi tạm thời thì thử lại 5 lần với backoff full jitter; lỗi vĩnh viễn thì chuyển sang `<topic>.dlq`. finance gom mọi DLQ để admin xem và phát lại.
Kết quả: **at-least-once delivery + xử lý idempotent = hiệu quả như exactly-once.**

## Bản chất

**Vấn đề ghi kép** (ví dụ ở payment khi nhận IPN của đơn 450.000đ):

- Commit DB trước rồi gửi Kafka: chết ở giữa thì payment đã SUCCEEDED nhưng booking không bao giờ biết. Khách mất tiền mà không có vé.
- Gửi Kafka trước rồi commit DB: chết ở giữa thì booking xác nhận đơn trong khi payment rollback, tức là có vé mà không có tiền.

| Phương án                  | Ưu                                   | Nhược                                               | Lý do                                           |
| -------------------------- | ------------------------------------ | --------------------------------------------------- | ----------------------------------------------- |
| 2PC giữa Postgres và Kafka | Nguyên tử                            | Kafka không hỗ trợ XA; phức tạp                     | Không khả thi                                   |
| Kafka transactions (EOS)   | Exactly-once trong Kafka             | Chỉ bao phủ đọc Kafka → ghi Kafka, không bao phủ DB | Không giải quyết DB ↔ Kafka                     |
| CDC (Debezium đọc WAL)     | Không cần polling, độ trễ thấp       | Thêm Kafka Connect, cấu hình replication slot       | Thêm hạ tầng cho 1 máy; ghi là hướng phát triển |
| **Outbox + relay polling** | Đơn giản, chỉ cần Postgres + kafkajs | Độ trễ ≈ chu kỳ poll; tải polling; có thể gửi trùng | **Chọn** (ADR-0005)                             |
| Listen/Notify              | Độ trễ thấp                          | Mất thông báo khi mất kết nối                       | Không bền                                       |

## Vận dụng trong Ventix

| Khái niệm                      | Vị trí code                                                                   | Vai trò                                                                                                                                                                                     |
| ------------------------------ | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ghi outbox                     | `packages/outbox-inbox/src/outbox-service.ts:18-38`                           | Validate bằng `parseMessage` (zod); chọn topic theo `topicOf[type]`; lưu trace context                                                                                                      |
| Relay                          | `outbox-relay.ts:89-167`                                                      | Một lượt = một transaction: SELECT → sendBatch → UPDATE published_at                                                                                                                        |
| Producer idempotent            | `outbox-relay.ts:58`                                                          | `idempotent: true, maxInFlightRequests: 1` → broker loại bản trùng do producer tự thử lại, giữ thứ tự                                                                                       |
| Tham số relay                  | `outbox-relay.ts:59-60`                                                       | Poll 200 ms, lô 100                                                                                                                                                                         |
| Inbox                          | `inbox-consumer.ts:126-143`                                                   | `processed_events` + handler trong cùng transaction                                                                                                                                         |
| Thử lại                        | `inbox-consumer.ts:66-68, 144-165`; `backoff.ts:2-10`                         | 5 lần; full jitter: `random() × min(10 000, 200 × 2^(n−1))` ms                                                                                                                              |
| Lỗi vĩnh viễn                  | `PermanentError` → `inbox-consumer.ts:145-152`                                | Vào DLQ ngay, không thử lại                                                                                                                                                                 |
| Message hỏng (JSON/schema sai) | `inbox-consumer.ts:112-124`                                                   | Vào DLQ ngay, attempts=1                                                                                                                                                                    |
| DLQ                            | `inbox-consumer.ts:213-232`                                                   | `${topic}.dlq`, giữ key/value gốc, header `x-error`, `x-attempts`, `x-original-topic/partition/offset`, `x-consumer`                                                                        |
| Commit offset                  | `inbox-consumer.ts:244-258`                                                   | `autoCommit: false`; commit `offset+1` sau khi xử lý xong hoặc đã vào DLQ                                                                                                                   |
| Gom DLQ                        | `services/finance/src/messaging/finance-worker.ts:97-117`                     | Group `finance-dlq-v1`, subscribe regex `/.*\.dlq$/`, lưu `dead_letters`                                                                                                                    |
| Phát lại                       | `services/finance/src/modules/dlq/dlq.service.ts:74-100`                      | Chỉ phát lại vào topic có trong hợp đồng, giữ nguyên từng byte của envelope                                                                                                                 |
| Bảng                           | booking `migration.sql:161-178` (tương tự ở mọi service)                      | `outbox_events(id=message_id, topic, message_key, event_type, payload, created_at, published_at)` + partial index `WHERE published_at IS NULL`; `processed_events PK(message_id, consumer)` |
| Nối trace                      | `outbox-service.ts:23`; `outbox-relay.ts:117-132`; `inbox-consumer.ts:80-107` | Chụp trace lúc ghi outbox → span PRODUCER + header traceparent → span CONSUMER                                                                                                              |

```mermaid
sequenceDiagram
  participant S as payment (handler IPN)
  participant DB as payment_db
  participant RL as OutboxRelay (200 ms)
  participant K as Kafka payment.events
  participant C as booking InboxConsumer
  participant BD as booking_db
  S->>DB: BEGIN
  S->>DB: UPDATE payments SET status='SUCCEEDED'
  S->>DB: INSERT outbox_events(PaymentSucceeded, key=O)
  S->>DB: COMMIT
  RL->>DB: BEGIN; SELECT … WHERE published_at IS NULL ORDER BY created_at,id FOR UPDATE SKIP LOCKED LIMIT 100
  RL->>K: sendBatch(acks=-1, idempotent)
  RL->>DB: UPDATE published_at=now(); COMMIT
  Note over RL,K: chết sau send, trước COMMIT → lượt sau gửi lại (trùng)
  K->>C: message (headers: message-id, event-type, traceparent)
  C->>BD: BEGIN; INSERT processed_events ON CONFLICT DO NOTHING RETURNING
  alt chèn được 1 dòng
    C->>BD: handler(exec) … COMMIT
  else 0 dòng (trùng)
    C->>BD: COMMIT (không làm gì)
  end
  C->>K: commitOffsets(offset+1)
```

## Hoạt động thế nào: vì sao không mất, vì sao có thể trùng

Trích `packages/outbox-inbox/src/outbox-relay.ts:89-158` (rút gọn):

```ts
async tick(): Promise<number> {
  const rows = await this.db.transaction(async (exec) => {
    // Khóa các dòng chưa gửi; relay khác (nếu có) bỏ qua dòng đang khóa thay vì chờ
    const selected = await exec.query(
      `SELECT id, topic, message_key, event_type, payload::text AS payload_text, …, trace_context
         FROM outbox_events WHERE published_at IS NULL
        ORDER BY created_at, id FOR UPDATE SKIP LOCKED LIMIT $1`, [this.batchSize]);
    if (selected.length === 0) return selected;
    // Gom theo topic; header gồm message-id, event-type, traceparent/tracestate
    …
    await this.producer.sendBatch({ acks: -1, topicMessages: … });   // (1) Kafka đã nhận
    await exec.query(`UPDATE outbox_events SET published_at = now() WHERE id = ANY($1::uuid[])`, …); // (2)
    return selected;
  });                                                                 // (3) COMMIT
  …
}
```

- Chết trước (1): transaction rollback, dòng vẫn chưa gửi, lượt sau gửi. **Không mất.**
- Chết giữa (1) và (3): Kafka đã có message nhưng `published_at` vẫn NULL, lượt sau gửi lại **cùng message_id**. **Trùng**, và Inbox sẽ chặn.
- Test (chưa chạy lại trong đợt ôn này) trong `packages/outbox-inbox/test/integration/outbox-inbox.int-spec.ts`:
  - dòng 111: "rollback ⇒ không có đơn và không có sự kiện; commit ⇒ có cả hai";
  - dòng 176: "không mất sự kiện; có thể trùng trên Kafka nhưng consumer chỉ xử lý một lần";
  - dòng 245: message sai schema vào DLQ ngay;
  - dòng 279: lỗi tạm thời 2 lần rồi thành công;
  - dòng 318: PermanentError vào DLQ ngay;
  - dòng 379: thứ tự theo key qua nhiều lô.
- Ngoài ra `test/concurrency/relay.conc-spec.ts:26`: 3 relay chạy cùng lúc, mỗi dòng chỉ xuất hiện đúng 1 bản trên Kafka.

**Vì sao `processed_events` phải nằm trong cùng transaction với handler?** Nếu ghi `processed_events` trước rồi handler lỗi, message bị đánh dấu đã xử lý trong khi thực tế chưa, tức là mất. Nếu chạy handler trước rồi mới ghi `processed_events` ở transaction khác, chết ở giữa sẽ dẫn tới xử lý hai lần. Đặt chung một transaction thì cả hai cùng thành công hoặc cùng rollback.

**Vì sao khóa Inbox là `(message_id, consumer)` mà không chỉ `message_id`?** Một service có thể có nhiều consumer cùng đọc một message. Ví dụ booking có hai group cùng đọc `event.lifecycle`: một group cập nhật snapshot, một group hủy đơn. Mỗi consumer phải được xử lý message đó một lần.

## Liên hệ báo cáo

| Báo cáo                                                                        | Vị trí                 | Code                                                                                                                                                                       | Khớp?                           |
| ------------------------------------------------------------------------------ | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| SQL relay `SELECT * … ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 100`    | 3.2.2, tr. 56 (PDF 74) | `ORDER BY created_at, id`, chọn cột cụ thể, LIMIT tham số hóa = 100                                                                                                        | ✅ (khác chi tiết nhỏ)          |
| "SKIP LOCKED cho phép nhiều bản sao cùng chạy mà không gửi trùng một dòng"     | 3.2.2                  | Đúng là không gửi trùng do khóa; **nhưng** comment code cảnh báo nhiều relay có thể **đảo thứ tự** cùng key (`outbox-relay.ts:40-41`); README booking yêu cầu chạy 1 relay | ⚠️ báo cáo bỏ qua vấn đề thứ tự |
| Inbox chèn `(message_id, consumer)` ON CONFLICT DO NOTHING                     | 3.2.2, tr. 56–57       | `inbox-consumer.ts:129-134`                                                                                                                                                | ✅                              |
| Bảng 2.19: processed_events PK (message_id, consumer)                          | tr. 48 (PDF 66)        | Khớp migration                                                                                                                                                             | ✅                              |
| H2.20 (ERD booking_db): PK (event_id, consumer)                                | H2.20                  | Tên cột là `message_id`; envelope giải thích đã đổi tên để không nhầm với event_id nghiệp vụ (`packages/event-contracts/src/envelope.ts:4-8`)                              | ❌ hình lỗi thời                |
| DLQ `*.dlq` để quản trị viên xem và phát lại                                   | 3.2.2                  | Có (finance)                                                                                                                                                               | ✅                              |
| H1.3: payment → outbox → relay → payment.events key=order_id → 4 nhóm consumer | H1.3                   | Đúng; payment.events thực tế có 6 consumer group thuộc booking, ticket, resale, merch, notification, finance                                                               | ✅ (hình đơn giản hóa)          |
| traceparent đi kèm outbox                                                      | 3.4.1                  | Có; chỉ hoạt động khi bật OTel                                                                                                                                             | ✅                              |

## Kịch bản lỗi

| #   | Tình huống                                                  | Kết quả                                                                                                                                             |
| --- | ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Kafka sập 5 phút                                            | Relay ném lỗi, transaction rollback; outbox tích tụ; nghiệp vụ vẫn chạy (đặt vé vẫn ghi được DB). Kafka lên lại thì relay xả dần, metric `lag` tăng |
| 2   | Relay chết sau khi gửi, trước khi commit                    | Gửi trùng, Inbox chặn                                                                                                                               |
| 3   | Consumer chết giữa handler                                  | Transaction rollback, offset chưa commit, giao lại                                                                                                  |
| 4   | Handler lỗi tạm thời (DB deadlock, "order not visible yet") | Thử lại tối đa 5 lần với backoff, rồi vào DLQ                                                                                                       |
| 5   | Message sai schema (producer gửi sai hợp đồng)              | Vào DLQ ngay. Thực tế khó xảy ra vì `OutboxService.add` đã validate trước khi ghi                                                                   |
| 6   | Một dòng outbox gửi lỗi mãi (ví dụ topic không tồn tại)     | Cả lô rollback và thử lại mãi: **chặn đầu hàng (head-of-line blocking)** cho mọi sự kiện sau nó của service đó                                      |
| 7   | Gửi DLQ thất bại                                            | `process` ném lỗi, offset không commit, message được giao lại sau                                                                                   |
| 8   | Đang thử lại thì shutdown                                   | Ném lỗi "shutting down; message will be redelivered", không commit offset (`inbox-consumer.ts:162-164`)                                             |
| 9   | Đổi `consumerName`                                          | Toàn bộ lịch sử bị coi là chưa xử lý, xử lý lại từ đầu (comment dòng 173). Kết hợp `fromBeginning: true` thì rất nguy hiểm                          |

## Cấu hình và con số

| Tham số             | Giá trị                             | Nguồn                                        |
| ------------------- | ----------------------------------- | -------------------------------------------- |
| Poll interval relay | 200 ms                              | `outbox-relay.ts:59`                         |
| Batch size relay    | 100                                 | `outbox-relay.ts:60` (báo cáo: LIMIT 100 ✅) |
| acks                | -1 (all)                            | `outbox-relay.ts:139`                        |
| Số lần thử          | 5                                   | `inbox-consumer.ts:66`                       |
| Backoff             | base 200 ms, trần 10 s, full jitter | `inbox-consumer.ts:67-68`, `backoff.ts:8-9`  |
| fromBeginning       | true                                | `inbox-consumer.ts:242`                      |
| DLQ                 | 1 partition, giữ 30 ngày            | `infra/kafka/create-topics.sh:23-25`         |

## Giới hạn

1. **Không dọn bảng:** cả `outbox_events` (đã gửi) lẫn `processed_events` đều tăng mãi. Partial index giúp relay không chậm đi, nhưng dung lượng vẫn tăng. Cần job xóa dòng có `published_at` cũ hơn N ngày, và xóa `processed_events` cũ hơn thời gian giữ của topic (7 ngày).
2. **Head-of-line blocking** (kịch bản 6).
3. **Khóa dòng được giữ trong lúc chờ Kafka:** relay giữ transaction mở trong lúc gửi mạng.
4. **Thứ tự khi chạy nhiều relay** chưa được bảo đảm (đã được ghi chú trong code).
5. **RF=1** nên acks=-1 không bảo vệ được trường hợp mất broker (file 13).
6. Xử lý tuần tự trong từng partition: một message thử lại lâu sẽ làm chậm cả partition (tối đa khoảng 3 s backoff cộng thời gian handler).

## Câu hỏi

**Cơ bản**

1. ⭐ Outbox giải quyết vấn đề gì? → Ghi kép DB + Kafka.
2. ⭐ Inbox giải quyết vấn đề gì? → Message bị giao trùng (at-least-once).
3. Vì sao dùng `FOR UPDATE SKIP LOCKED`? → Nhiều relay không lấy cùng một dòng và không phải chờ nhau.
4. DLQ là gì? Ai xem? → Admin qua finance `GET /v1/admin/dlq`, có thể phát lại hoặc bỏ qua.

**Đào sâu** 5. ⭐ "Exactly-once" ở Ventix là thật không? → Không tuyệt đối. Giao hàng là at-least-once; Inbox biến xử lý thành idempotent nên **hiệu quả** như exactly-once trên DB của consumer. Các tác động ra ngoài như gửi email thì vẫn có thể lặp nếu handler gửi email trước khi commit. 6. Vì sao producer phải `idempotent: true` khi đã có Inbox? → Producer tự thử lại khi mạng lỗi có thể ghi một bản trùng _trong Kafka_ và đảo thứ tự. Cấu hình idempotent loại trùng ở broker và giữ thứ tự với `maxInFlightRequests: 1`. 7. Relay ảnh hưởng độ trễ end-to-end thế nào? → Thêm tối đa khoảng 200 ms cho mỗi bước. Một đơn có vật phẩm đi qua 4–5 bước nên khoảng 1 s chỉ để chờ poll. 8. Vì sao không dùng Debezium? → Thêm Kafka Connect và replication slot. Với 1 máy và thời gian 6 tuần thì polling là đủ; CDC là hướng phát triển. 9. Sự kiện được validate ở đâu? → Khi ghi (`OutboxService.add` → `parseMessage`) và khi đọc (`inbox-consumer.ts:115`).

**Bẫy** 10. ⭐ "Nếu Kafka mất message?" → Với RF=1 thì có thể, khi đĩa broker hỏng. Outbox chỉ bảo đảm từ DB tới khi Kafka xác nhận. Prod thật cần RF=3, `min.insync.replicas=2`. 11. "processed_events phình to thì sao?" → Thừa nhận: chưa có job dọn. Giải pháp: xóa dòng cũ hơn thời gian giữ của topic, vì Kafka không còn giao lại message cũ hơn mức đó. 12. "Sao báo cáo nói nhiều relay không trùng mà code lại nói chạy một relay?" → Không trùng là đúng; vấn đề là **thứ tự**. Hai relay có thể gửi lô sau của cùng key trước lô trước, nên chạy một relay cho mỗi DB.

## Tự kiểm tra

- [ ] Vẽ lại sơ đồ sequence ở trên và đánh dấu 3 điểm chết có thể xảy ra cùng hậu quả của từng điểm.
- [ ] Giải thích vì sao commit offset sau DLQ mà không phải trước.
- [ ] Nói lại công thức backoff full jitter và lý do dùng jitter (tránh hiệu ứng "đàn bò" (thundering herd)).
- [ ] Chỉ ra chỗ H2.20 khác code và giải thích vì sao đổi tên thành `message_id`.
