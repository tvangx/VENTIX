# 10 — Redis: phòng chờ, giữ ghế, sơ đồ ghế thời gian thực

## Cần biết trước

- [02 nhóm F](02_NEN_TANG_KIEN_THUC.md): Redis đơn luồng, TTL, kiểu dữ liệu SET/ZSET/HASH, pub/sub, Lua, hash tag, định luật Little.
- [02 nhóm C](02_NEN_TANG_KIEN_THUC.md): race condition, kiểm-tra-rồi-ghi (check-then-act).
- [02 nhóm B](02_NEN_TANG_KIEN_THUC.md): partial unique index.

**Ba câu tự kiểm trước khi đọc:**

1. Vì sao `GET seat` rồi `SET seat` bằng hai lệnh riêng thì không an toàn, còn đặt hai lệnh đó trong một script Lua thì an toàn?
2. `{evt:123}` trong tên key dùng để làm gì khi chạy Redis Cluster?
3. L = λ × W: nếu W = 300 s và hệ thống chịu được L = 2.000 phiên đồng thời thì λ bằng bao nhiêu?

## Tóm tắt 30 giây

Lúc mở bán, người dùng vào **phòng chờ**, là một sorted set FIFO trong Redis. Mỗi giây một worker cho `admit_rate` người đi tiếp và cấp cho họ **admission token** (JWT, 5–10 phút). Có token thì người dùng mới gọi được API giữ ghế và checkout. **Giữ ghế** là một script Lua chạy nguyên tử: kiểm tra tất cả ghế, nếu đều trống thì đặt `seat:{evt:E}:<id> = H:<user>` với TTL 600 s; chỉ cần một ghế bận là từ chối toàn bộ. Mọi thay đổi được PUBLISH lên kênh `delta:{evt:E}`, booking gom lại 500 ms rồi đẩy qua **SSE** tới trình duyệt. Redis chỉ là lớp nhanh. **PostgreSQL với `uq_seat_active` mới là lớp chặn cuối**, và DB chỉ được ghi khi checkout.

## Bản chất

**Vấn đề:** 10.000 người cùng bấm ghế A-06 trong 1 giây. Nếu dùng `SELECT … WHERE seat='A-06'` rồi `INSERT`, hai transaction có thể cùng thấy "trống" rồi cùng ghi. Nếu dùng khóa dòng của DB thì 10.000 kết nối xếp hàng chờ một dòng, và DB sập trước khi kịp bán.

**Ý tưởng:** Redis thực thi lệnh trên một luồng duy nhất. Một script Lua chạy trọn vẹn, không lệnh nào chen vào giữa. Vì vậy "kiểm tra tất cả rồi ghi tất cả" trở thành một bước nguyên tử, xử lý trong RAM cỡ micro giây.

| Phương án                          | Ưu                                        | Nhược                                                                        | Vì sao không chọn                   |
| ---------------------------------- | ----------------------------------------- | ---------------------------------------------------------------------------- | ----------------------------------- |
| Khóa dòng DB `SELECT … FOR UPDATE` | Đơn giản, bền                             | Tranh khóa, cạn pool kết nối khi tải đỉnh                                    | DB là thành phần khó scale nhất     |
| Chỉ dùng unique index ở DB         | Đúng tuyệt đối                            | Mọi lần thử đều tốn một INSERT và rollback                                   | Vẫn giữ nó, nhưng làm lớp chặn cuối |
| Redis `SETNX` từng ghế             | Nhanh                                     | Giữ được A-05 nhưng hỏng ở A-06 thì phải tự hoàn tác, giữa chừng có thể chết | Không đảm bảo "tất cả hoặc không"   |
| Redis `MULTI/EXEC` + `WATCH`       | Nguyên tử                                 | Lạc quan: tranh chấp cao thì thử lại liên tục                                | Tranh chấp lúc mở bán rất cao       |
| Redlock / khóa phân tán            | Dùng được cho nhiều tài nguyên            | Phức tạp, có tranh cãi về độ đúng                                            | Không cần vì mọi key cùng một slot  |
| **Lua script**                     | Nguyên tử, một lượt gọi mạng, logic tùy ý | Script phải ngắn (chặn Redis trong lúc chạy); Lua không rollback lỗi runtime | **Chọn**                            |

## Vận dụng trong Ventix

| Khái niệm              | Vị trí code                                                                                    | Vai trò                                                                                                  |
| ---------------------- | ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Phòng chờ FIFO         | `services/booking/src/queue/lua/queue.lua:50-58`                                               | `INCR` số thứ tự + `ZADD NX`: mỗi người một chỗ, bấm lại không mất chỗ                                   |
| Cho vào theo nhịp      | `queue.lua:24-45`; worker 1 s ở `queue/admission-worker.service.ts:29-42`                      | Lease `SET NX PX` hết hạn ở ranh giới giây của Redis, nên nhiều replica vẫn chỉ cho vào một lần mỗi giây |
| Admission token        | `queue/admission-token.ts:17-47`                                                               | HS256, `sub`, `evt`, `jti`, thời hạn 300–600 s                                                           |
| Kiểm tra token         | `queue/queue.service.ts:107-128`, `queue/admission.guard.ts:10-26`                             | Chữ ký **và** grant còn trong Redis                                                                      |
| Giữ ghế nguyên tử      | `seat-hold/lua/hold_seats.lua:24-58`                                                           | Đọc hết rồi mới ghi; giới hạn số ghế; TTL; PUBLISH                                                       |
| Gia hạn khi checkout   | `checkout/lua/checkout_hold.lua:9-29`                                                          | Marker `checkout:` + PEXPIREAT tới hạn của đơn                                                           |
| Nhả ghế                | `seat-hold/lua/release_seats.lua:17-27`                                                        | Chỉ nhả ghế có giá trị đúng `H:<user>`                                                                   |
| Bán / nhả theo Saga    | `seat-hold/lua/saga_seats.lua:31-52`                                                           | SELL → `'S'` vĩnh viễn; RELEASE có kiểm tra marker (fencing)                                             |
| Dọn ghế hết hạn        | `seat-status/lua/sweep_seats.lua:1-27`, timer 1 s ở `seat-status/seat-status.service.ts:63-77` | Redis TTL xóa key; sweep chỉ dọn chỉ mục và phát `A:`                                                    |
| Snapshot + delta       | `seat-status/lua/seat_snapshot.lua:1-7`; `seat-status.service.ts:57, 128`                      | Marker `snapshot:<id>` trên cùng kênh để client chỉ áp các delta xảy ra sau snapshot                     |
| Dựng lại từ DB         | `rehydrate/seat-rehydrate.service.ts:45-80`, `rehydrate/lua/rehydrate_seat.lua`                | Chạy khi khởi động; SOLD → `S`, HELD → `H:` PXAT                                                         |
| Lớp chặn cuối          | `services/booking/prisma/migrations/20261028152531_booking_schema/migration.sql:151-155`       | `uq_seat_active … WHERE state IN ('HELD','SOLD')`                                                        |
| Redis không tự xóa key | `infra/compose/docker-compose.yml:63-74`                                                       | `noeviction`, `appendonly yes`, 512 MB                                                                   |

### Danh sách key (mọi key của một sự kiện đều có hash tag `{evt:E}`)

| Key                                        | Kiểu                                 | Giá trị                                                                               | TTL                                                        |
| ------------------------------------------ | ------------------------------------ | ------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `seat:{evt:E}:<seat>`                      | string                               | `H:<userId>` (đang giữ) hoặc `S` (đã bán)                                             | 600 s khi giữ; tới hạn đơn sau checkout; không TTL khi bán |
| `hold:{evt:E}:<userId>`                    | set                                  | các seat_id user đang giữ                                                             | theo ghế dài nhất                                          |
| `hexp:{evt:E}`                             | zset                                 | seat_id → thời điểm hết hạn (ms)                                                      | — (chỉ mục cho sweep)                                      |
| `sold:{evt:E}`                             | set                                  | seat_id đã bán                                                                        | —                                                          |
| `checkout:{evt:E}:<seat>`                  | string                               | `H:<user>:<deadlineMs>`                                                               | PXAT deadline                                              |
| `delta:{evt:E}`                            | kênh pub/sub                         | `H:id`, `A:id`, `S:id`, `snapshot:x`                                                  | —                                                          |
| `holdlog:{evt:E}`                          | stream                               | nhật ký giữ ghế (tắt mặc định, `HOLDLOG_ENABLED=false`, `config/env.schema.ts:79-82`) | không MAXLEN                                               |
| queue / admitted / grant / tick / sequence | zset / zset / hash / string / string | 5 key của `queue.lua` (dòng 1-4)                                                      | queue 86.400 s; grant theo exp                             |

**Vì sao cần hash tag?** Redis Cluster chia key vào 16.384 slot theo hash của tên key. Script Lua chỉ được truy cập các key nằm cùng một slot. `{evt:E}` buộc Redis chỉ băm phần trong ngoặc, nên mọi key của sự kiện E nằm cùng slot. Hiện tại Redis chỉ chạy một node, nhưng thiết kế đã sẵn cho Cluster. Báo cáo viết: "Dữ liệu ghế của cùng một sự kiện được tổ chức để luôn nằm cùng một chỗ" (3.2.1). Lưu ý: một số script tự ghép tên key (ví dụ `'seat:' .. slot .. ':' .. id` trong `hold_seats.lua:35`) thay vì nhận qua KEYS. Trên Cluster điều này vẫn chạy vì cùng slot, nhưng vi phạm khuyến nghị của Redis là khai báo mọi key trong KEYS.

## Hoạt động thế nào: hold_seats.lua từng bước

Tình huống trong H1.7: A giữ A-05, A-06; sau đó B xin A-06, A-07.

1. Dòng 14-22: kiểm tra kiểu của hold set, hexp, holdlog. Lua **không rollback** khi gặp lỗi runtime: script ghi được nửa chừng rồi lỗi thì nửa đã ghi vẫn còn. Vì vậy mọi kiểm tra phải nằm trước lệnh ghi đầu tiên.
2. Dòng 24-29: với từng ghế, `GET`. B xin A-06: giá trị là `H:A`, khác `H:B`, nên `return {0, 'seat:{evt:E}:A-06'}` ngay lập tức. **Chưa ghi gì**, nên A-07 không bị khóa thừa (đúng như H1.7).
3. Dòng 31-43: đếm số ghế user đang giữ thực sự (`live`). Bỏ những ghế trong hold set đã hết hạn hoặc đã bị người khác lấy.
4. Dòng 44: `live + added > limit` → `{2}`.
5. Dòng 47-53: `SET seat H:user EX ttl`, `SADD`, `ZADD hexp`, `EXPIRE hold`.
6. Dòng 54: PUBLISH `H:<id>` cho mỗi ghế.

**Gọi lại với cùng ghế** (A bấm giữ lại A-05): `value == holder` nên không báo trùng, `added` không tăng, và `SET … EX ttl` làm mới TTL. Như vậy gọi lại chính là **gia hạn**, và gia hạn được vô hạn lần (xem Giới hạn).

```mermaid
sequenceDiagram
  participant A as User A
  participant B as User B
  participant BK as booking
  participant R as Redis (Lua)
  A->>BK: POST /v1/holds [A-05,A-06]
  BK->>R: EVALSHA hold_seats
  R->>R: GET A-05=nil, GET A-06=nil → live+added=2 ≤ 6
  R->>R: SET A-05,A-06 = H:A EX 600; PUBLISH H:A-05,H:A-06
  R-->>BK: {1}
  BK-->>A: 201 {expires_at, seat_ids}
  B->>BK: POST /v1/holds [A-06,A-07]
  BK->>R: EVALSHA hold_seats
  R->>R: GET A-06 = H:A ≠ H:B
  R-->>BK: {0, seat:{evt:E}:A-06}
  BK-->>B: 409 SEAT_UNAVAILABLE {seat_id: A-06}
  Note over R: A-07 không bị ghi gì
  Note over R: 600 s sau: key hết hạn → sweep_seats phát A:A-05, A:A-06
```

### Phòng chờ

```mermaid
flowchart LR
  J[POST /queue/join] -->|INCR seq; ZADD NX| Q[(queue ZSET<br/>score=seq)]
  W[AdmissionWorker 1 s<br/>quét các sự kiện đang mở bán] -->|queue.lua admit| L{SET tick NX<br/>PX tới hết giây?}
  L -- không --> X[replica khác đã cho vào trong giây này]
  L -- có --> C[count = min admit_rate, cap − ZCARD admitted]
  C --> G[ZRANGE 0..count-1<br/>HSET grant jti,iat,exp<br/>ZADD admitted exp<br/>ZREM queue]
  S[GET /queue/status SSE 1 s] -->|status| T{có grant?}
  T -- có --> TK[ký JWT HS256 từ grant → gửi token]
  T -- không --> P[position = ZRANK; wait = rank/admit_rate + 1]
```

**Định luật Little:** báo cáo (1.1), tr. 11 (PDF 29) lấy ví dụ L = 2.000, W = 300 s nên λ ≈ 6–7 người/giây. Trong code, λ chính là `admit_rate` trong đợt bán do BTC đặt (`queue/sale-phase.ts:3-8`), còn L được chặn cứng bằng `ADMISSION_MAX_ACTIVE=1000` (`config/env.schema.ts:72`). Test `queue.conc-spec.ts:60` dùng đúng 7 người/giây: "two live one-second workers admit exactly 7 per Redis tick, never 14".

## Liên hệ báo cáo

| Báo cáo viết                                                 | Vị trí                       | Code                                                                                            | Khớp?               |
| ------------------------------------------------------------ | ---------------------------- | ----------------------------------------------------------------------------------------------- | ------------------- |
| Giữ 10 phút, tất cả hoặc không                               | 1.4.2, tr. 20 (PDF 38); H1.7 | `HOLD_TTL_SECONDS=600`; `hold_seats.lua`                                                        | ✅                  |
| Mặc định giới hạn **4 ghế**                                  | 3.2.1, tr. 56 (PDF 74)       | `HOLD_MAX_SEATS` mặc định **6** (`config/env.schema.ts:65`)                                     | ❌ ghi 08           |
| Redis "Giới hạn số vé mỗi người được mua trong một sự kiện"  | Bảng 1.8, tr. 21 (PDF 39)    | Chỉ giới hạn số ghế **đang giữ**. Không có key giới hạn tổng số đã mua; vé GA không giới hạn    | ❌ ghi 08           |
| Admission token 5–10 phút                                    | 3.2.1                        | 300–600 s (`admission-token.ts:41-42`; env `ADMISSION_TOKEN_TTL_SECONDS` 300–600, mặc định 600) | ✅                  |
| Mỗi người chỉ một vị trí dù bấm nhiều lần                    | 3.2.1                        | `ZADD NX`                                                                                       | ✅                  |
| Dựng lại từ DB "trước khi cho phép mở bán tiếp"              | 3.2.1                        | Chỉ khi booking khởi động; `/health/ready` 503 cho tới khi xong                                 | ⚠️ một phần, ghi 08 |
| Gom lô 0,5–1 s, SSE                                          | 2.x / 3.2.1                  | 500 ms                                                                                          | ✅                  |
| H2.14: `SADD hold:{evt}:<holdId>`, trả `{holdId, expiresAt}` | H2.14                        | Hold theo **userId**; trả `{expires_at, seat_ids}`, không có holdId                             | ❌ hình khác code   |
| H2.14: "DB chỉ ghi khi checkout"                             | H2.14                        | Đúng                                                                                            | ✅                  |
| PG là chốt chặn cuối                                         | 1.4.2                        | `uq_seat_active` + bắt lỗi constraint (`checkout.service.ts:193-200`)                           | ✅                  |

## Kịch bản lỗi

| #   | Tình huống                                                                                          | Điều xảy ra                                                                                                                                                                                                                                     | Code                                                                                                |
| --- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| 1   | 100 người giữ cùng một ghế trong cùng một mili giây                                                 | Đúng 1 người được `{1}`, 99 người nhận `{0}`                                                                                                                                                                                                    | Test `test/concurrency/seat-hold.conc-spec.ts:12-40`                                                |
| 2   | Redis chậm hoặc mất kết nối khi giữ ghế                                                             | Trả 503 SEAT_HOLD_UNAVAILABLE, client thử lại; không ghi gì nửa chừng                                                                                                                                                                           | `seat-hold.service.ts:36-46`                                                                        |
| 3   | Redis mất dữ liệu (FLUSH, mất volume) trong khi booking chạy                                        | Ghế SOLD hiện là trống; người khác giữ được nhưng checkout bị chặn ở `uq_seat_active` → 409 và nhả hold. Không bán trùng, nhưng UX xấu                                                                                                          | `checkout.service.ts:193-200`; test `checkout.conc-spec.ts:31` ("across Redis loss: one DB winner") |
| 4   | Hai replica booking chạy AdmissionWorker cùng lúc                                                   | Lease `SET NX PX` nên chỉ một replica cho người vào trong mỗi giây Redis                                                                                                                                                                        | `queue.lua:27`; test `queue.conc-spec.ts:60`                                                        |
| 5   | Replica dừng lại (GC pause) sau khi đọc đợt bán từ DB, chạy tiếp sau khi đợt bán kết thúc           | Lua kiểm tra lại thời gian đợt bán bằng giờ Redis → `{-2}`                                                                                                                                                                                      | `queue.lua:17-18`; test `queue.conc-spec.ts:119`                                                    |
| 6   | Token admission bị lộ và dùng lại sau khi grant hết hạn                                             | Grant đã bị xóa khỏi HASH → 403 ADMISSION_REQUIRED                                                                                                                                                                                              | `queue.lua:19-23`, `queue.service.ts:119-127`                                                       |
| 7   | Lần thử lại muộn của bước RELEASE (từ đơn cũ) chạy sau khi user đã giữ lại chính ghế đó cho đơn mới | Marker có deadline khác → không nhả (fencing)                                                                                                                                                                                                   | `saga_seats.lua:42-48`                                                                              |
| 8   | Đang ở trang VNPay thì TTL 600 s hết                                                                | Không xảy ra: checkout đã PEXPIREAT ghế tới hạn đơn (900 s)                                                                                                                                                                                     | `checkout_hold.lua:21-28`                                                                           |
| 9   | User gọi `DELETE /v1/holds` sau khi đã checkout                                                     | `release_seats.lua` chỉ so `H:user` (không kiểm tra marker checkout) nên **nhả được ghế của đơn đang chờ thanh toán**. Ghế hiện trống trên sơ đồ; người khác giữ được nhưng checkout bị `uq_seat_active` chặn. Không bán trùng, nhưng gây nhiễu | `release_seats.lua:18-27`; ghi 08                                                                   |
| 10  | Redis đầy 512 MB                                                                                    | `noeviction` nên lệnh ghi trả lỗi OOM → 503. Không âm thầm xóa ghế đang giữ                                                                                                                                                                     | `infra/compose/docker-compose.yml:63-74`                                                            |

## Cấu hình và con số

| Tham số                      | Giá trị                                   | Nguồn                                            | Báo cáo      |
| ---------------------------- | ----------------------------------------- | ------------------------------------------------ | ------------ |
| HOLD_TTL_SECONDS             | 600                                       | `services/booking/src/config/env.schema.ts:64`   | 10 phút ✅   |
| HOLD_MAX_SEATS               | 6                                         | `env.schema.ts:65`                               | 4 ❌         |
| ORDER_PAYMENT_WINDOW_SECONDS | 900                                       | `env.schema.ts:30`                               | —            |
| ADMISSION_TOKEN_TTL_SECONDS  | 600 (min 300, max 600)                    | `env.schema.ts:71`                               | 5–10 phút ✅ |
| ADMISSION_MAX_ACTIVE         | 1000                                      | `env.schema.ts:72`                               | —            |
| QUEUE_TTL_SECONDS            | 86.400                                    | `env.schema.ts:73`                               | —            |
| QUEUE_MAX_STREAMS            | 1000 SSE/replica                          | `env.schema.ts:74`                               | —            |
| admit_rate                   | do BTC đặt theo đợt bán                   | `queue/sale-phase.ts:7`                          | Ví dụ 6–7/s  |
| SSE gom lô / heartbeat       | 500 ms / 15 s                             | `seat-status.service.ts:57-62`                   | 0,5–1 s ✅   |
| Sweep ghế hết hạn            | 1 s, tối đa 500 ghế/lần Lua               | `seat-status.service.ts:77`, `sweep_seats.lua:4` | —            |
| Rate limit Kong theo IP      | holds 60/phút, checkout 20, queue/join 30 | `infra/kong/kong.yml:104-125`                    | —            |
| Redis                        | 7.4, maxmemory 512 MB, noeviction, AOF    | `docker-compose.yml:63-74`                       | Redis 7 ✅   |

## Giới hạn (nói thẳng nếu bị hỏi)

1. **Không có giới hạn tổng theo người.** Chỉ giới hạn ghế đang giữ. Mua xong 6 ghế (chúng chuyển sang `S`, không còn tính `live`) thì giữ tiếp được 6 ghế khác. Vé GA không bị giới hạn ở tầng giữ chỗ (DTO cho phép tối đa 1.000). `per_user_limit` được lưu trong sale_window nhưng không nơi nào đọc. identity có KYC hash nhưng booking không dùng.
2. **Gia hạn vô hạn:** gọi lại POST /holds với cùng ghế sẽ làm mới TTL 600 s. Người dùng có thể "ôm" ghế mãi trong thời gian admission token còn hiệu lực (≤ 600 s). Sau đó không gọi được nữa vì không còn token. Thực tế ôm được tối đa khoảng 10 + 10 phút.
3. **Rehydrate chỉ chạy khi khởi động**, không tự phát hiện Redis bị mất dữ liệu.
4. **Phòng chờ không bền:** Redis mất dữ liệu thì mất hàng đợi.
5. **Rate limit theo IP và `policy: local`:** người dùng sau cùng một NAT (ví dụ wifi trường) chia chung quota. Có nhiều node Kong thì mỗi node đếm riêng.
6. **AdmissionWorker quét toàn bộ snapshot sự kiện mỗi giây** (`admission-worker.service.ts:44-49`, phân trang theo cursor). Ổn với vài trăm sự kiện; với rất nhiều sự kiện nên chỉ quét các sự kiện đang trong đợt bán.
7. **Hold không kiểm tra ghế có thuộc sự kiện không** (mọi UUID đều được). Checkout sẽ chặn qua `seat_pricing`, nhưng Redis có thể bị rác key.

## Câu hỏi

**Cơ bản**

1. ⭐ Vì sao dùng Redis để giữ ghế mà không giữ trong DB? → Bản chất + H2.14.
2. ⭐ Lua bảo đảm "tất cả hoặc không" thế nào? → Redis đơn luồng; script đọc hết trước rồi mới ghi.
3. Hết 10 phút thì ai nhả ghế? → TTL của Redis tự xóa key; `sweep_seats` mỗi giây dọn `hexp` và phát `A:` cho các trình duyệt.
4. Phòng chờ là gì, lấy số 6–7 người/giây ở đâu? → Little; `admit_rate`.
5. SSE khác WebSocket ở đâu, vì sao chọn SSE? → Một chiều server → client, chạy trên HTTP thường, tự kết nối lại, đi qua proxy dễ. Sơ đồ ghế chỉ cần đẩy xuống một chiều.

**Đào sâu** 6. ⭐ Redis chết thì sao? → Kịch bản 3 và 10; file 05 biến thể D. 7. ⭐ Lua có rollback không? → Không. Vì vậy code kiểm tra kiểu key trước mọi lệnh ghi (`hold_seats.lua:13-22`). 8. Script chạy lâu có chặn Redis không? → Có. Vì vậy sweep giới hạn 500 ghế mỗi lần (`seat-status.service.ts:223`), rehydrate theo trang 500 dòng. 9. Hai replica cùng cho người vào có bị gấp đôi không? → Không, nhờ lease theo giây (`queue.lua:27`) và test chứng minh "never 14". 10. Admission token bị chia sẻ cho người khác? → `sub` phải bằng user đang đăng nhập (`admission-token.ts:39`). 11. Vì sao hash tag? → Cluster slot; Lua yêu cầu mọi key cùng slot.

**Bẫy** 12. ⭐ "Vậy Redis là nguồn sự thật?" → **Không.** PostgreSQL là nguồn sự thật, Redis dựng lại được từ DB. Chính `uq_seat_active` mới bảo đảm không bán trùng. 13. "Báo cáo nói 4 ghế, demo cho giữ 6?" → Thừa nhận lệch: giá trị mặc định trong code là 6, cấu hình được qua env. Báo cáo cần sửa (08). 14. "Giữ ghế rồi tắt máy, ghế bị khóa mãi?" → Không. Tối đa 600 s, hoặc tới hạn đơn nếu đã checkout. 15. "Một người dùng script gọi API liên tục?" → Kong 60 yêu cầu/phút/IP cho holds; phải có admission token; tối đa 6 ghế giữ cùng lúc. Thừa nhận hạn chế khi dùng nhiều IP hoặc nhiều tài khoản.

## Tự kiểm tra

- [ ] Vẽ lại H1.7 dạng sequence, có đủ tên key và giá trị.
- [ ] Giải thích dòng 44 của `hold_seats.lua` (`live + added > limit`) và vì sao phải trừ ghế "stale".
- [ ] Nói được 3 lớp chống bán trùng: Lua → marker + fencing của Saga → `uq_seat_active`.
- [ ] Tính λ từ L, W và chỉ ra λ nằm ở đâu trong code.
- [ ] Kể 2 chỗ báo cáo khác code trong phần này (4 ghế; holdId).
