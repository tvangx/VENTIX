# 13 — Apache Kafka trong Ventix

## Cần biết trước

- [02 nhóm G](02_NEN_TANG_KIEN_THUC.md): topic, partition, offset, consumer group, rebalance, replication factor, acks, ISR, KRaft.
- File [12](12_OUTBOX_INBOX.md) (Outbox/Inbox) và [03 mục 2](03_BAN_DO_HE_THONG.md) (bảng topic).

**Ba câu tự kiểm:**

1. Topic có 6 partition, group G có 8 consumer. Bao nhiêu consumer ngồi không?
2. Hai message cùng key có chắc chắn được xử lý theo thứ tự không? Còn khác key thì sao?
3. RF=1 và acks=all, broker mất đĩa thì message đã ack có còn không?

## Tóm tắt 30 giây

Kafka 3.8 chạy chế độ **KRaft với 1 node** đóng cả hai vai broker và controller, không cần ZooKeeper. Có **7 topic nghiệp vụ** và **7 topic DLQ**, được tạo trước bằng script (đã tắt auto-create). Hai topic nóng `booking.orders` và `payment.events` có 6 partition, còn lại 3. **RF=1**. Key của mỗi message là ID của thực thể (order_id, event_id…) để các sự kiện cùng thực thể vào cùng partition và giữ thứ tự. Mỗi service đọc bằng consumer group riêng, nên mọi service đều nhận đủ message. Không service nào gửi Kafka trực tiếp; mọi thứ đi qua Outbox.

## Bản chất

| Phương án        | Ưu                                                                                | Nhược                                                   | Lý do                                                                                |
| ---------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| **Kafka**        | Log bền, đọc lại được, nhiều group độc lập, thứ tự theo partition, throughput cao | Nặng (JVM), vận hành phức tạp                           | **Chọn**: cần đọc lại (ai, finance dựng lại từ đầu), nhiều consumer cho cùng sự kiện |
| RabbitMQ         | Nhẹ, định tuyến linh hoạt                                                         | Xóa message sau khi ack; đọc lại khó                    | Mất khả năng replay                                                                  |
| Redis Streams    | Đã có Redis                                                                       | Redis không phải nơi lưu bền chính; phải tự quản bộ nhớ | Redis đã dành cho đường nóng                                                         |
| Gọi REST đồng bộ | Đơn giản                                                                          | Ghép chặt, lỗi lan truyền                               | Chỉ dùng cho truy vấn                                                                |
| NATS JetStream   | Nhẹ                                                                               | Hệ sinh thái nhỏ hơn                                    | Nhóm quen Kafka hơn                                                                  |

Báo cáo 1.4.3, tr. 21 (PDF 39): "Kafka ghi bền vững mọi thông điệp xuống đĩa và lưu trong một khoảng thời gian cấu hình được… Nhiều nhóm tiêu thụ có thể cùng đọc một chủ đề một cách độc lập".

## Vận dụng trong Ventix

| Khái niệm            | Vị trí                                                                                              | Giá trị / vai trò                                                                              |
| -------------------- | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| KRaft 1 node         | `infra/compose/docker-compose.yml:87-121`                                                           | `KAFKA_PROCESS_ROLES: broker,controller`, `CONTROLLER_QUORUM_VOTERS: 1@kafka:9093`             |
| Tắt tự tạo topic     | `docker-compose.yml` (`KAFKA_AUTO_CREATE_TOPICS_ENABLE: "false"`)                                   | Gõ sai tên topic thì báo lỗi ngay, không âm thầm tạo topic rác                                 |
| Heap                 | `KAFKA_HEAP_OPTS: -Xms512m -Xmx512m`                                                                | Vừa với 1 máy                                                                                  |
| Tạo topic            | `infra/kafka/create-topics.sh:9-26`                                                                 | `--if-not-exists`, RF=1, retention 7 ngày (audit 30 ngày), DLQ 1 partition / 30 ngày           |
| Hợp đồng topic       | `packages/event-contracts/src/topics.ts:2-24`                                                       | Tên, key, số partition                                                                         |
| Loại sự kiện → topic | `packages/event-contracts/src/events.ts:619-655` (`topicOf`)                                        | Producer không tự chọn topic: `OutboxService.add` tra `topicOf[type]`                          |
| Schema               | `events.ts` (zod), `envelope.ts:9-28`                                                               | Validate ở cả hai đầu                                                                          |
| Phiên bản schema     | `EventApproved/EventUpdated/EventCancelled/TicketRevoked = union V1 \| V2` (`events.ts:67-69, 343`) | Tiến hóa schema bằng `version`; payment hoàn tiền theo lô yêu cầu v2 (`refund.handler.ts:120`) |
| Producer             | `outbox-relay.ts:58, 138-141`                                                                       | idempotent, maxInFlight 1, acks -1                                                             |
| Consumer             | `inbox-consumer.ts:197, 242-258`                                                                    | Group riêng, autoCommit false, `fromBeginning: true`                                           |

### Consumer group (đã kiểm `groupId` trong code)

| Group                                 | Service      | Topic                                                          |
| ------------------------------------- | ------------ | -------------------------------------------------------------- |
| booking-event-lifecycle               | booking      | event.lifecycle                                                |
| booking-event-cancel-orders-t401      | booking      | event.lifecycle                                                |
| booking-checkout-stock                | booking      | merch.stock                                                    |
| booking-payment-saga                  | booking      | payment.events                                                 |
| payment-payables                      | payment      | booking.orders, resale.events                                  |
| payment-refunds                       | payment      | booking.orders, event.lifecycle, resale.events                 |
| finance-v1                            | finance      | 5 topic                                                        |
| finance-dlq-v1                        | finance      | `/.*\.dlq$/`                                                   |
| ai-event-lifecycle, ai-booking-orders | ai           | event.lifecycle, booking.orders                                |
| ticket-issuance-v1, ticket-nft-v1     | ticket       | booking.orders, event.lifecycle, payment.events, resale.events |
| resale-listings-v1                    | resale       | ticket.events, payment.events, event.lifecycle                 |
| merch-stock-v1, merch-pickup-v1       | merch        | booking.orders, payment.events                                 |
| notification-v1                       | notification | booking.orders, payment.events, resale.events, ticket.events   |

Nguồn: booking `messaging/event-lifecycle.service.ts:46-92`; payment `messaging/payment-worker.ts:51-70`; finance `messaging/finance-worker.ts:66-108`; ai `modules/ingest/ingest.service.ts:22-23`; các service khác lấy bằng grep `groupId` (Giai đoạn 0).

**Vì sao booking có 2 group cùng đọc event.lifecycle?** Hai việc độc lập: cập nhật snapshot sự kiện, và hủy đơn khi sự kiện bị hủy. Nếu dùng chung một group thì việc hủy đơn bị lỗi sẽ chặn luôn việc cập nhật snapshot trong cùng partition.

## Hoạt động thế nào: key và thứ tự

```mermaid
flowchart LR
  subgraph booking.orders [booking.orders - 6 partition]
    P0[p0]:::p
    P1[p1]:::p
    P2[p2 ← hash O mod 6]:::hot
    P3[p3]:::p
    P4[p4]:::p
    P5[p5]:::p
  end
  BR[booking relay] -- "OrderCreated(O) → OrderAwaitingPayment(O) → OrderConfirmed(O)" --> P2
  P2 --> G1[payment-payables]
  P2 --> G2[ticket-issuance-v1]
  P2 --> G3[merch-stock-v1]
  P2 --> G4[finance-v1]
  P2 --> G5[notification-v1]
  P2 --> G6[ai-booking-orders]
  classDef hot fill:#ffe08a,stroke:#b8860b
```

- Cả 3 sự kiện của đơn O có cùng key O, nên vào cùng partition và mọi group đọc đúng thứ tự.
- Mỗi group có offset riêng: ticket chậm không làm payment chậm.
- Trong một group, mỗi partition chỉ giao cho một consumer. Vì vậy 6 partition cho phép tối đa 6 replica payment xử lý song song.
- Kafka **không** bảo đảm thứ tự giữa hai topic. Ví dụ `PaymentSucceeded` (payment.events) có thể đến booking trước `StockReserved` (merch.stock). Code xử lý trường hợp này bằng `order_saga_work` loại PAYMENT (`services/booking/src/orders/order-saga.ts:39-42`).

### Đánh giá các khóa

| Topic                                  | Key             | Nhận xét                                                                                                                                                                                                                                                                                                                       |
| -------------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| booking.orders, payment.events         | order_id        | Đúng: thứ tự theo đơn                                                                                                                                                                                                                                                                                                          |
| event.lifecycle                        | event_id        | Đúng; consumer còn so `event_version` để bỏ bản cũ (ví dụ `refund.handler.ts:131-136`)                                                                                                                                                                                                                                         |
| merch.stock                            | sku_id          | ⚠️ StockReserved là thông tin của **đơn** nhưng key là `skuIds[0]` (SKU đầu tiên); StockRejected dùng key là SKU bị thiếu (`services/merch/src/messaging/stock.handler.ts:48-58, 73-77`). Mỗi đơn chỉ có một trong hai message, nên booking không cần thứ tự giữa chúng; rủi ro thấp, nhưng chọn key như vậy là không tự nhiên |
| payment.events / ResaleRefundCompleted | resale_order_id | Ngoại lệ có chủ đích (comment ở `topics.ts:6`)                                                                                                                                                                                                                                                                                 |

## Liên hệ báo cáo

| Báo cáo                                    | Vị trí       | Code                      | Khớp?                                          |
| ------------------------------------------ | ------------ | ------------------------- | ---------------------------------------------- |
| Topic lưu lượng lớn có nhiều partition hơn | 1.4.3        | 6 so với 3                | ✅                                             |
| DLQ                                        | 1.4.3, 3.2.2 | 7 topic `.dlq`            | ✅                                             |
| H1.3: payment.events key=order_id          | H1.3         | ✅                        | ✅                                             |
| H2.22, H2.23: Kafka KRaft                  | H2.22, H2.23 | ✅                        | ✅                                             |
| Không có bảng liệt kê topic                | —            | Tài liệu này (03) bổ sung | ⚠️ thiếu trong báo cáo, nên chuẩn bị nói miệng |

## Kịch bản lỗi

| #   | Tình huống                                    | Kết quả                                                                                                                                                                          |
| --- | --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Broker dừng                                   | Relay lỗi, outbox tích tụ; consumer dừng; API đồng bộ vẫn chạy (giữ ghế, checkout ghi DB). Saga chậm lại. Đơn có thể hết hạn trong khi chờ, và thanh toán muộn sẽ được hoàn tiền |
| 2   | Broker mất đĩa                                | **RF=1 nên mất mọi message chưa được consumer đọc.** DB vẫn còn outbox (published_at đã set) nên có thể phát lại bằng tay bằng cách đặt lại `published_at = NULL`                |
| 3   | Consumer chết                                 | Rebalance, partition chuyển cho consumer khác (nếu có), đọc tiếp từ offset đã commit                                                                                             |
| 4   | Thêm group mới (ví dụ ai)                     | `fromBeginning: true` nên đọc toàn bộ lịch sử còn trong retention (7 ngày) để dựng dữ liệu                                                                                       |
| 5   | Producer gửi lại do timeout mạng              | Producer idempotent: broker loại bản trùng dựa vào producer id + sequence                                                                                                        |
| 6   | Event mới gửi bản v1 trong khi payment cần v2 | PermanentError "Refund lifecycle requires v2" → DLQ                                                                                                                              |

## Cấu hình và con số

| Tham số          | Giá trị                                                  | Nguồn                      |
| ---------------- | -------------------------------------------------------- | -------------------------- |
| Phiên bản        | apache/kafka 3.8.0                                       | `docker-compose.yml:88`    |
| Số node          | 1 (KRaft)                                                | như trên                   |
| Partition        | 6 (booking.orders, payment.events), 3 (còn lại), 1 (DLQ) | `create-topics.sh:15-25`   |
| RF               | 1                                                        | `create-topics.sh:11`      |
| Retention        | 7 ngày; audit.events 30 ngày; DLQ 30 ngày                | `create-topics.sh:6-7`     |
| Offsets topic RF | 1                                                        | `docker-compose.yml`       |
| kafkajs          | 2.2.4                                                    | package.json (Giai đoạn 0) |

## Giới hạn

1. **RF=1, một broker**: chỉ phù hợp demo. Prod nên dùng ≥3 broker, RF=3, `min.insync.replicas=2`.
2. `EventUpdated` và `StockLow` có trong hợp đồng nhưng **không có producer** (đã grep: event-service chỉ phát EventApproved và EventCancelled, `services/event/src/modules/organizer/event-lifecycle.repository.ts:143, 167-168`). Thay đổi sự kiện sau khi publish được phát lại dưới dạng EventApproved với `event_version` mới.
3. Không có schema registry: hợp đồng là package TypeScript dùng chung, nên chỉ hợp lệ khi mọi service đều viết bằng TypeScript.
4. Retention 7 ngày: consumer ngừng hơn 7 ngày thì mất message (Outbox vẫn còn trong DB).
5. Không bật xác thực hay TLS cho Kafka; chỉ dựa vào mạng nội bộ của Docker.

## Câu hỏi

**Cơ bản**

1. ⭐ Vì sao dùng Kafka mà không phải RabbitMQ? → Bảng phương án (replay, nhiều group).
2. ⭐ Partition để làm gì? Vì sao 6 và 3? → Song song trong group; topic nóng cần nhiều hơn. 6 đủ cho số replica dự kiến trên 1 máy và tăng được về sau (chỉ tăng được, không giảm được).
3. Consumer group là gì? → Mỗi group nhận đủ mọi message; trong group thì các consumer chia partition.
4. KRaft là gì? → Kafka tự quản metadata bằng Raft, bỏ ZooKeeper (từ 3.3 sẵn sàng cho prod; Kafka 4.0 bỏ hẳn ZooKeeper).

**Đào sâu** 5. ⭐ Bảo đảm thứ tự thế nào? → Cùng key thì cùng partition; producer idempotent + maxInFlight 1; một relay. Không bảo đảm giữa các topic, nên code có xử lý riêng. 6. Tăng partition thì chuyện gì xảy ra với thứ tự? → hash(key) mod N thay đổi, các message mới của một key có thể sang partition khác, nên thứ tự tạm thời bị phá. Phải dừng producer hoặc chấp nhận rủi ro. 7. acks=-1 nghĩa là gì khi RF=1? → Chỉ chờ leader ghi xong. Không có bản sao nên không mạnh hơn acks=1. 8. Consumer xử lý chậm thì sao? → Lag tăng; thêm replica (tối đa bằng số partition). 9. Vì sao payment.events có thêm OrganizerPayout*? → finance phát. Thiết kế đặt mọi sự kiện "tiền" chung một topic. Có thể phản biện rằng nên có `finance.events` riêng.

**Bẫy** 10. ⭐ "Kafka đảm bảo exactly-once, sao còn cần Inbox?" → EOS của Kafka chỉ áp dụng trong chuỗi Kafka → Kafka. Consumer ghi vào Postgres thì vẫn cần idempotent. 11. "Một broker thì Kafka có ý nghĩa gì?" → Vẫn có log bền trên đĩa, replay, tách rời các service. Không có HA. Kiến trúc mở rộng được mà không phải sửa code, chỉ sửa script tạo topic. 12. "Đã có Redis pub/sub sao còn Kafka?" → Pub/sub của Redis là gửi rồi quên (fire-and-forget), mất message khi không có subscriber. Chỉ dùng cho delta ghế, vốn có snapshot để bù.

## Tự kiểm tra

- [ ] Kể 7 topic cùng key và số partition.
- [ ] Giải thích vì sao booking có 4 group.
- [ ] Kể 2 sự kiện có trong hợp đồng mà không có producer.
- [ ] Nói được chuyện gì xảy ra khi Kafka sập trong lúc mở bán.
