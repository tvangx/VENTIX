# 35. Đọc code từng file quan trọng (khi cô bảo "mở file này ra giải thích")

> Cách dùng: cô chỉ vào file nào thì mở mục tương ứng. Mỗi mục có: **file có những khối gì (số dòng)** → **chạy thế nào (ví dụ thật)** → **câu cô hay hỏi**.
> Số dòng kiểm ở commit `860bead`. Cách đọc `kong.yml` đã giải thích riêng trong chat (xem file 34 mục Kong).

Thứ tự theo đúng luồng mua vé: **Kong → phòng chờ → giữ ghế → checkout → máy trạng thái đơn → outbox/relay/inbox → payment/VNPay → saga xác nhận → finance → AI.**

---

## 1. `services/booking/src/queue/lua/queue.lua` — phòng chờ (60 dòng)

**Các khối**

| Dòng  | Làm gì                                                                                                                                                                                                                                 |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 4-10  | Kiểm kiểu các key (queue là ZSET, admitted là ZSET…). Sai kiểu thì `error` (không chạy tiếp trên dữ liệu hỏng).                                                                                                                        |
| 11-12 | Lấy giờ bằng `redis.call('TIME')`, **không** lấy giờ của app (nhiều pod lệch giờ nhau).                                                                                                                                                |
| 18    | Ngoài đợt mở bán → trả `{-2}`.                                                                                                                                                                                                         |
| 19-23 | Dọn các grant đã hết hạn khỏi tập admitted (người được vào nhưng không mua thì nhả suất).                                                                                                                                              |
| 24-45 | **Admit (cho vào)**: `SET lock NX PX` tới hết giây hiện tại (27) ⇒ mỗi giây chỉ một lần cấp. `count = min(rate, cap − ZCARD admitted)` (29). Với từng người đầu hàng: `HSET grant jti/iat/exp`, `ZADD admitted`, `ZREM queue` (34-39). |
| 46-49 | Người này đã được cấp rồi → trả `{-1, grant}` (để app ký admission token).                                                                                                                                                             |
| 50-58 | **Join**: `INCR sequence` lấy số thứ tự, `ZADD NX queue` (NX: vào lại không bị đẩy xuống cuối), gắn `EXPIRE`.                                                                                                                          |
| 59-60 | Trả `ZRANK` = vị trí trong hàng.                                                                                                                                                                                                       |

**Chạy thế nào (ví dụ):** rate = 50/giây, cap = 500. 10.000 người bấm "Mua" → ai cũng được `ZADD` với số thứ tự tăng dần. Mỗi giây, admission worker (`services/booking/src/queue/admission-worker.service.ts:41,55`, `setInterval` 1000 ms, gọi op `admit`) chạy script. Instance nào lấy được lock của giây đó thì đẩy tối đa 50 người đầu hàng sang `admitted`, miễn tổng admitted < cap (`ADMISSION_MAX_ACTIVE`, mặc định 1000; rate là `phase.admit_rate`, `queue.service.ts:59-60`). Người được cấp nhận admission token HS256, chỉ có token mới gọi được API giữ ghế.

**Câu hay hỏi**

- _Sao dùng Lua?_ Đọc vị trí + kiểm cap + chuyển người từ queue sang admitted phải là **một bước nguyên tử**. Redis chạy script Lua đơn luồng, không request nào chen giữa được.
- _Hai pod cùng admit trong một giây?_ Không, vì lock `SET NX PX` (27): pod thứ hai thấy lock đã có và bỏ qua.
- _Sao lấy giờ Redis?_ Một nguồn giờ duy nhất, tránh lệch giữa các pod.

---

## 2. `services/booking/src/seat-hold/lua/hold_seats.lua` (58 dòng) + `seat-hold.service.ts` (126 dòng)

**hold_seats.lua**

| Dòng  | Làm gì                                                                                                                 |
| ----- | ---------------------------------------------------------------------------------------------------------------------- |
| 4-11  | Đọc tham số: holder `H:<userId>`, TTL, giới hạn ghế, giờ hiện tại.                                                     |
| 14-22 | `checkType`: kiểm kiểu key.                                                                                            |
| 24-29 | `GET` từng ghế: ghế đang thuộc **người khác** → `return {0, KEYS[i]}` (báo ghế nào bị trùng). Ghế mới thì đếm `added`. |
| 31-43 | Đếm số ghế người này đang giữ còn sống (`live`) và đã hết hạn (`stale`).                                               |
| 44    | `live + added > limit` → `{2}` (vượt số ghế tối đa).                                                                   |
| 46    | Xóa các ghế stale khỏi hold set.                                                                                       |
| 47-52 | Với mỗi ghế: `SET seat … EX ttl`, `SADD` vào hold set của user, `ZADD hexp` (hạn hết giữ).                             |
| 53    | `EXPIRE` hold set.                                                                                                     |
| 54    | `PUBLISH` báo thay đổi (sơ đồ ghế cập nhật realtime).                                                                  |
| 55-57 | `XADD holdlog` (nhật ký giữ ghế).                                                                                      |
| 58    | Trả `{1}` = thành công.                                                                                                |

**seat-hold.service.ts**

- `hold()` 48-101:
  - 49-63: đọc snapshot sự kiện; không ở trạng thái APPROVED/PUBLISHED hoặc không trong đợt bán → `EVENT_NOT_ON_SALE`.
  - 64: `requirePricingReady`.
  - 66-80: gọi Lua. **Lấy giờ sau khi kết nối Redis xong** (67-69) để `expires_at` không sớm hơn TTL thật.
  - 81-87: kết quả `0` → 409 `SEAT_UNAVAILABLE` kèm `seat_id`.
  - 88-94: kết quả `2` → 422 `HOLD_LIMIT_EXCEEDED`.
  - Metric `seatHoldOutcomes` (82, 89, 96) đếm conflict/limit/success.
- `current()` 103-112 (đọc hold hiện tại), `release()` 114-125 (nhả ghế, gọi `release_seats.lua`).
- `redisCall` 36-46: Redis lỗi → 503 `SEAT_HOLD_UNAVAILABLE` (không giả vờ thành công).

**Ví dụ:** An và Bình cùng bấm ghế A-06. Lua chạy tuần tự: An vào trước thì `SET seat:{evt:E}:A-06 = H:An`. Đến lượt Bình, dòng 24-29 thấy ghế thuộc `H:An` nên trả `{0, key}` → Bình nhận 409. Sau 10 phút An không thanh toán thì key tự hết TTL và ghế trống lại.

**Câu hay hỏi**

- _Hash tag `{evt:E}` để làm gì?_ Mọi key của một sự kiện nằm cùng slot ⇒ chạy được Lua nhiều key (kể cả khi dùng Redis Cluster).
- _Redis mất dữ liệu thì sao?_ Redis chỉ là lớp chặn nhanh. Chốt cuối là unique index `uq_seat_active` ở Postgres (mục 3).

---

## 3. `services/booking/src/checkout/checkout.service.ts` + `checkout/lua/checkout_hold.lua`

**checkout.service.ts — `checkout()` từ dòng 40**

| Dòng               | Bước                                                                                                                                                                                                        |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 46-51              | Thiếu `Idempotency-Key` → `IDEMPOTENCY_KEY_REQUIRED`.                                                                                                                                                       |
| 53-54              | Có voucher → 422 `VOUCHER_NOT_SUPPORTED`; giỏ rỗng → `EMPTY_CHECKOUT`.                                                                                                                                      |
| ~60-69             | Chuẩn hóa + sắp xếp items, băm sha256 thành `request_hash` (69).                                                                                                                                            |
| 70                 | Mở **một transaction** Postgres.                                                                                                                                                                            |
| 72                 | Advisory lock theo key idempotency.                                                                                                                                                                         |
| 73-80              | Key đã dùng: cùng user + cùng hash → **trả lại kết quả cũ**. Khác user/khác nội dung → 422 `IDEMPOTENCY_KEY_REUSED`.                                                                                        |
| 84                 | Advisory lock theo (user, event): một người không checkout song song hai lần cho một sự kiện.                                                                                                               |
| ~90-100            | Đọc snapshot + đợt bán; không đang bán → 409 `EVENT_NOT_ON_SALE` (98); chưa có giá → 503 `EVENT_NOT_READY`.                                                                                                 |
| 102                | Lấy giá từ DB (`tx.prices`), **không tin giá client gửi**.                                                                                                                                                  |
| 131                | Hỏi giá merch (quote).                                                                                                                                                                                      |
| ~150               | Kiểm `AMOUNT_OUT_OF_RANGE`.                                                                                                                                                                                 |
| 155-166            | Gọi `checkout_hold.lua`: ghế không còn đúng của mình → 409 `HOLD_NOT_FOUND`.                                                                                                                                |
| 174                | Trạng thái đầu: có merch → `PENDING` (chờ trừ kho merch), chỉ vé → `AWAITING_PAYMENT`.                                                                                                                      |
| 193-200            | Bắt lỗi unique `uq_seat_active` → nhả ghế + 409 `SEAT_UNAVAILABLE`.                                                                                                                                         |
| 204                | `tx.remember`: lưu kết quả vào bảng idempotency.                                                                                                                                                            |
| `createOrder` 213+ | `insertOrder` (226), `reserveGa` (228, hết vé GA → `TICKET_UNAVAILABLE`), outbox `OrderCreated` (235); nếu AWAITING thì `transition(PENDING→AWAITING_PAYMENT)` (242) + outbox `OrderAwaitingPayment` (246). |

**checkout_hold.lua (29 dòng)**: "khóa" hold lại để thanh toán.

- 9-17: kiểm mọi ghế vẫn là của mình (`GET == holder` và nằm trong hold set), nếu không thì `return 0`. Nếu đã checkout trước đó thì lấy deadline cũ (`math.min`, 15) ⇒ **TTL chỉ được gia hạn tối đa một lần**, bấm checkout liên tục không giữ ghế mãi được.
- 18-20: lấy giờ Redis; deadline đã qua → 0.
- 21-26: ghi `checkout:<slot>:<seat>`, `PEXPIREAT` ghế tới deadline, `ZADD hexp`.
- 28: không rút ngắn hold set nếu user còn ghế khác.

**Ví dụ:** An checkout ghế A-06 (450.000đ) với key `k1`, mạng chập chờn nên app gửi lại `k1` lần nữa. Lần 2 tới dòng 73-80 thấy `k1` + cùng hash nên trả **đúng đơn cũ**, không tạo đơn thứ hai.

**Câu hay hỏi**

- _Redis báo ghế trống mà DB đã có người?_ INSERT `seat_allocations` vi phạm `uq_seat_active` (`services/booking/prisma/migrations/20261028152531_booking_schema/migration.sql:151`: `UNIQUE (event_id, seat_id) WHERE state IN ('HELD','SOLD')`), dòng 193-200 bắt lỗi và trả 409. **Postgres là chốt cuối.**
- _Ghi đơn + phát sự kiện có thể lệch nhau?_ Không, outbox INSERT nằm cùng transaction (235, 246).

---

## 4. `services/booking/src/orders/order-state.ts` — máy trạng thái đơn

- 4-13: **bảng chuyển hợp lệ**, ví dụ `PENDING → AWAITING_PAYMENT | FAILED…`, `AWAITING_PAYMENT → CONFIRMED | EXPIRED | CANCELLED…`.
- `transition()` 16-36:
  1. Cặp (from, to) không có trong bảng → 409 `INVALID_ORDER_TRANSITION`.
  2. `UPDATE orders SET status=$3, version=version+1 WHERE id=$1 AND status=$2 AND version=$4`.
  3. Không dòng nào được cập nhật → 409 `ORDER_VERSION_CONFLICT`.

**Ví dụ:** cùng lúc job quét hết hạn muốn `AWAITING→EXPIRED` và IPN muốn `AWAITING→CONFIRMED`, cả hai đều đọc `version=3`. Ai UPDATE trước thì thắng (version thành 4). Bên sau có `WHERE version=3` khớp 0 dòng nên nhận lỗi, không ghi đè. Đây là **khóa lạc quan**.

**Câu hay hỏi:** _Sao không `SELECT … FOR UPDATE`?_ Khóa lạc quan không giữ khóa lâu, tranh chấp hiếm, và điều kiện `status` trong WHERE đã chặn chuyển sai.

---

## 5. `services/booking/src/orders/order-saga.ts` — saga (booking là người điều phối)

| Dòng                         | Làm gì                                                                                                                                                                                |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 19-30 `enqueueSagaWork`      | `INSERT order_saga_work … ON CONFLICT(id) DO NOTHING`: hàng việc saga, chèn lại không bị trùng.                                                                                       |
| 32+ `confirmPayment`         | Gọi khi nhận `PaymentSucceeded`.                                                                                                                                                      |
| 37-38                        | Số tiền lệch → `PermanentError` (đẩy vào DLQ, không retry vô hạn).                                                                                                                    |
| 39-43                        | Đơn còn `PENDING` (merch chưa xong) → enqueue bước PAYMENT, xử lý sau.                                                                                                                |
| 46-61                        | Đơn đã `EXPIRED/FAILED/CANCELLED` mà tiền mới về → đánh dấu `REFUND_REQUIRED` + outbox `OrderCancelled` với reason `LATE_PAYMENT` (để payment hoàn tiền).                             |
| 63-100                       | Đơn `AWAITING_PAYMENT`: `seat_allocations` HELD→SOLD (đếm số dòng phải khớp), `transition → CONFIRMED`, enqueue SELL (kho), outbox `OrderConfirmed` (ticket phát vé, finance ghi sổ). |
| 102-119 `releaseOrderStock`  | **Bù trừ**: nhả ghế/kho khi đơn hủy; không bù được thì ném lỗi (116).                                                                                                                 |
| 121-145 `sweepExpiredOrders` | Job quét đơn quá hạn: chuyển EXPIRED + nhả tồn.                                                                                                                                       |

**Luồng saga một câu:** booking tạo đơn → payment thu tiền → booking xác nhận → ticket phát vé + finance ghi sổ. Lỗi giữa chừng thì booking chạy **bù trừ** (nhả ghế, hoàn tiền). Mọi bước giao tiếp qua Kafka, phát qua outbox.

**Câu hay hỏi:** _Thanh toán tới sau khi đơn hết hạn?_ Dòng 46-61: không bán vé, đánh dấu hoàn tiền.

---

## 6. `packages/outbox-inbox/` — outbox, relay, inbox

**`outbox-service.ts:18-38`**: chỉ một câu `INSERT outbox_events(id, topic, message_key, event_type, payload, trace_context)`, chạy **bằng transaction của nghiệp vụ** (cùng `tx` với UPDATE đơn).

**`outbox-relay.ts`**

- 55-64 constructor: producer Kafka **idempotent**, `maxInFlight 1` (giữ thứ tự), poll 200 ms, batch 100.
- 67-72 `start`; 169-183 `run`: vòng lặp gọi `tick`.
- 89-162 `tick`: `SELECT … WHERE published_at IS NULL … FOR UPDATE SKIP LOCKED` (nhiều relay không lấy trùng dòng) → mở span + `propagation.inject` để mang trace sang consumer (117-129) → gửi Kafka → `UPDATE published_at` (~154).
- Relay chạy trong từng service, ví dụ booking `messaging/event-lifecycle.service.ts:109-110`, payment-worker:72, finance-worker:99.

**`inbox-consumer.ts`**

- 89: span `ticketing.inbox` nối tiếp trace của producer.
- 128-136: mở transaction → `INSERT processed_events(event_id) ON CONFLICT DO NOTHING`. Chèn được 0 dòng nghĩa là message đã xử lý → bỏ qua. Chèn được thì gọi handler **trong cùng transaction**.
- 140-147: lỗi vĩnh viễn hoặc quá số lần thử → đẩy sang DLQ.

**Ví dụ:** relay gửi `OrderConfirmed` xong nhưng crash trước khi UPDATE `published_at`. Lần sau nó gửi lại (at-least-once). Ticket nhận lần 2, `processed_events` đã có id nên bỏ qua ⇒ **không phát vé đôi**.

---

## 7. `services/payment/src/modules/payments/payment.service.ts` + `vnpay-adapter.ts`

**vnpay-adapter.ts**

- 15-21 `canonicalQuery`: sắp xếp tham số theo tên, `encodeURIComponent`, `%20 → +` (đúng cách VNPay ký).
- 22-24 `gmt7`: VNPay dùng giờ GMT+7.
- 72-76 `sign`: HMAC-SHA512 với secret.
- 77-101 `createPayment`: `vnp_Amount = số tiền × 100`, `vnp_TxnRef = paymentId bỏ dấu "-"`, ra URL sandbox.
- 104-114 `verifySigned`: bỏ `vnp_SecureHash` và `vnp_SecureHashType`, ký lại, kiểm định dạng 128 hex, so bằng `timingSafeEqual` (111) để chống dò chữ ký theo thời gian.
- 115+ `verifyIpn`: thành công khi `ResponseCode` và `TransactionStatus` đều "00"; kiểm `TmnCode` và định dạng các trường; amount chia hết 100.

**payment.service.ts**

- 18-25 `IPN_CODES`: mã trả về cho VNPay (00 ok, 01 không thấy đơn, 02 đã xử lý, 04 sai tiền, 97 sai chữ ký, 99 lỗi khác).
- 108-120 `handleIpn`: `verifyIpn`; null → "97"; ngoại lệ → "99".
- 122-136 `handleReturn`: trang return chỉ hiển thị; **chỉ ghi nhận** khi bật `confirmOnReturnEnabled`. Nguồn sự thật là IPN (server gọi server).
- 224+ `receive`:
  - 230: khóa payment;
  - 233: không thấy → "01";
  - 235: `lateSuccess` (payment đã EXPIRED mà VNPay báo thành công);
  - 236-239: lệch tiền → "04";
  - 241: đã xử lý → "02";
  - 244: `tx.record` (unique `provider:txn`) trả false → "99";
  - 245: chuyển trạng thái; outbox `PaymentSucceeded/PaymentFailed` (key = `ref_id`, 264);
  - 266: thanh toán của đơn đã hủy → hoàn tiền;
  - trả "00".

**Ví dụ:** VNPay gửi IPN 2 lần cho đơn 450.000đ. Lần 1 trả "00" và phát `PaymentSucceeded`. Lần 2 tới dòng 241 trả "02" và không phát lại. Kẻ gian sửa `vnp_Amount` → chữ ký sai → "97".

---

## 8. Finance: migration ledger + `ledger.helper.ts` + `vat.ts` + `finance.handler.ts`

**Migration `services/finance/prisma/migrations/20261110120315_finance_ledger_audit/migration.sql:260-316`**

- CHECK: tài khoản chỉ thuộc danh sách cố định. Bản gốc có 5 tài khoản (PROVIDER_RECEIVABLE, REVENUE__, VAT_PAYABLE__). Migration `20261211100000_gateway_fee_provider_receivable_discrepancies/migration.sql:4-20` mở rộng lên 13 tài khoản (thêm PLATFORM_CASH, PAYMENT_GATEWAY_FEE_EXPENSE, ORGANIZER_PAYABLE, SELLER_PAYABLE…) và thêm cột `provider` cho PROVIDER_RECEIVABLE (22-27); debit/credit ≥ 0 và **chỉ một bên khác 0**; `gross = net + vat`.
- `finance_append_only` + trigger: **chặn UPDATE/DELETE/TRUNCATE** trên `ledger_entries`, `audit_logs`, `ledger_transactions`. Sai thì ghi bút toán đảo, không sửa.
- `finance_guard_entry`: chỉ transaction đã tạo header (`created_xid`) mới được chèn entry vào header đó.
- `finance_balance`: `CONSTRAINT TRIGGER DEFERRABLE INITIALLY DEFERRED`, kiểm **lúc COMMIT**: không có entry hoặc `sum(debit − credit) ≠ 0` → lỗi, rollback cả giao dịch.
- `REVOKE UPDATE/DELETE/TRUNCATE` khỏi `finance_user`; trigger `ledger_stamp` ghi `created_xid`.

**`ledger.helper.ts:67-119` `postLedgerTransaction`**: bỏ dòng 0 đồng → kiểm âm và kiểm cân đối ngay trong code (báo lỗi sớm) → INSERT `ledger_transactions` → INSERT `ledger_entries`. DB kiểm thêm một lớp nữa lúc COMMIT.

**`vat.ts:3-17` `splitVat`**: thuế suất theo basis point (10% = 1000). `d = 10000 + bp`, `net = (gross·10000 + d/2) / d` (chia nguyên, làm tròn half-up), `vat = gross − net`. Toàn số nguyên VND, không dùng float.

**`finance.handler.ts`**

- 230 `confirm()` xử lý `OrderConfirmed`.
- 269-272: lấy cổng thanh toán; `PaymentSucceeded` chưa tới thì ném lỗi để **thử lại**, không ghi sai cổng.
- ~278: tạo header `ledger_transactions` kind `SALE`.
- 280-310: Nợ `PROVIDER_RECEIVABLE` tổng tiền; với từng nhóm TICKET/MERCH: INSERT `revenue_records`, Có `REVENUE_<nhóm>` phần net, Có `VAT_PAYABLE_<nhóm>` phần VAT.

**Ví dụ đơn 450.000đ chỉ có vé, VAT mặc định 10%** (`services/finance/src/config/env.schema.ts:33-34`, `VAT_RATE_TICKET`/`VAT_RATE_MERCH` default 0.1 ⇒ bp = 1000): d = 11.000, net = (450.000·10.000 + 5.500) / 11.000 = 409.091, vat = 40.909.

| Tài khoản           | Nợ          | Có          |
| ------------------- | ----------- | ----------- |
| PROVIDER_RECEIVABLE | 450.000     |             |
| REVENUE_TICKET      |             | 409.091     |
| VAT_PAYABLE_TICKET  |             | 40.909      |
| **Tổng**            | **450.000** | **450.000** |

Lệch dù 1 đồng thì trigger chặn lúc COMMIT.

---

## 9. AI: `services/ai/src/modules/recommend/scoring.ts` + `chat.service.ts`

**scoring.ts**

- 16: trọng số mặc định α=0,6 (nội dung), β=0,3 (đồng mua), γ=0,1 (phổ biến).
- 30 `hybridScore` = α·content + β·cooccur + γ·popularity.
- 43 `contentScore`: trung bình cosine TF-IDF và cosine embedding; thiếu embedding thì chỉ dùng TF-IDF.
- 51 `cooccurrenceScores`: đếm số người mua cả a lẫn b (`nab`) rồi chia `√(n_a·n_b)` (**hệ số Ochiai**).
- 89 `trendingScores`: Σ trọng số loại tương tác × `2^(−tuổi/72h)` (bán rã 72 giờ), bỏ tương tác ngoài cửa sổ hoặc ở tương lai.
- 107 `normalizeByMax`: chia cho max để về [0,1].
- 147 `computeNeighbors`: với mỗi item, so với mọi item khác (O(n²)), **chỉ giữ cặp có tín hiệu nội dung hoặc đồng mua**, sắp xếp theo điểm, lấy top-K.
- 193 `pickWithFallback` (thiếu dữ liệu thì rơi về thịnh hành), 212 `rankMerch`.

**Ví dụ Ochiai:** 10 người mua vé concert A, 5 người mua áo B, 4 người mua cả hai: 4/√(10·5) ≈ 0,57.

**chat.service.ts (RAG)**

- 240-247 `ask`: **che PII** (số điện thoại, email…) trước khi gửi LLM.
- 320 `dispatch`: phân loại câu hỏi.
- 553-628 `answer`: lấy đoạn tài liệu (từ khóa `ts_rank_cd` trên `tsvector` + vector pgvector, gộp bằng RRF k=60; `modules/kb/kb.repository.ts:214`) → gọi Gemini `temperature 0,1` (578) → mô hình trả `KHONG_CO_THONG_TIN` nếu tài liệu không có câu trả lời → gắn citations → `ungroundedNumbers` (209) kiểm con số trong câu trả lời có nằm trong tài liệu không.
- 708 `retrievalOnly`: Gemini lỗi hoặc hết quota → trả nguyên đoạn tài liệu tìm được, không bịa.

**Câu hay hỏi:** _Có train mô hình không?_ Không. Chỉ **tính toán** (TF-IDF, đồng mua, thịnh hành) bằng `reco:rebuild` và **lập chỉ mục** tài liệu (`kb:seed`, embedding Gemini). Đánh giá bằng `eval:reco` (HR@K, MRR, leave-last-out).

---

## Thứ tự mở khi demo (gợi ý)

1. Demo phòng chờ → `queue.lua` 24-45.
2. Hai người tranh ghế → `hold_seats.lua` 24-29 → `checkout.service.ts` 193-200 (`uq_seat_active`).
3. Bấm thanh toán 2 lần → `checkout.service.ts` 73-80.
4. VNPay IPN → `vnpay-adapter.ts` 104-114 → `payment.service.ts` 224+.
5. Đơn xác nhận → `order-saga.ts` 63-100 → `outbox-relay.ts` 89-162 → `inbox-consumer.ts` 128-136.
6. Trang `/admin/money-flow` → migration finance (trigger cân đối) + `vat.ts`.
7. AI gợi ý / chatbot → `scoring.ts` 30, 51, 89 → `chat.service.ts` 553-628.

---

## 10. Đối soát (reconciliation): 2 tầng

### Tầng 1: payment ↔ cổng VNPay (tự động, có định kỳ)

File: `services/payment/src/modules/reconciliation/`

- `reconciliation-worker.ts:23-47`: chỉ chạy khi `PAYMENT_WORKERS_ENABLED` và `PAYMENT_RECONCILIATION_ENABLED` (mặc định false, `env.schema.ts:77-80`). Chạy mỗi `INTERVAL_SEC` (mặc định 300 s), lệch ngẫu nhiên ±10%.
- `reconciliation.service.ts`:
  - `start` 71-109: `pg_try_advisory_lock` chọn **một instance duy nhất** chạy; các run còn `RUNNING` sót lại thì đánh `ABORTED` (89-91); ghi dòng `reconciliation_runs`.
  - `claim` 199-226: lấy payment `PENDING` đã tạo hơn 300 s (IPN lẽ ra đã tới), chưa quá 72 h, chưa hỏi lại trong 900 s. Dùng `FOR UPDATE SKIP LOCKED` và cập nhật `last_reconciled_at` trong cùng một câu lệnh.
  - `execute` 117-196: hỏi cổng với tốc độ giới hạn (mặc định 2 lần/giây, 138-144); một payment lỗi không làm dừng cả lượt; cuối lượt ghi tổng kết và metric.
  - `query` 228-242 → `vnpay-adapter.ts:253-296` `queryPayment` (API `querydr`): mã 91 → NOT_FOUND; trạng thái 01 → PENDING; 04/07 → ATTENTION; 00 → PAID; 02 → FAILED; sai chữ ký hoặc sai tham chiếu → UNKNOWN.
  - `reconcile` 292-388, quyết định theo câu trả lời của cổng:
    - PENDING/NOT_FOUND: còn trong hạn thì chờ. Quá hạn + ân hạn 1800 s thì `expire()` (248-286): payment → EXPIRED; nếu cổng báo NOT_FOUND thì ghi thêm chênh lệch `NOT_FOUND_AT_GATEWAY` đã xử lý (APPLIED).
    - ATTENTION: ghi `GATEWAY_ATTENTION` dạng OPEN, chờ người xử lý.
    - UNKNOWN: chỉ log, **không đổi gì**.
    - PAID/FAILED: lệch tiền → `AMOUNT_MISMATCH` OPEN, không tự sửa. Khớp tiền thì gọi **đúng `payments.receive()` như đường IPN** (359-370), nên có cùng khóa, cùng điều kiện, cùng outbox. Kết quả "02" (IPN vừa tới) tính là khớp; "00" → `STATUS_MISMATCH` APPLIED.
  - Bảng chênh lệch có `ON CONFLICT(payment_id, kind)`: phát hiện lại thì chỉ tăng `seen_count` (48-50).
  - Admin API (`reconciliation.controller.ts:100-124`): `GET runs`, `GET runs/:id/discrepancies`, `POST run`. Chỉ ADMIN toàn nền tảng được dùng (391-399). `trigger` 438-507 cần Idempotency-Key, có cooldown (429), đang chạy thì 409, ghi audit qua outbox.
- Lưu ý trung thực: comment `vnpay-adapter.ts:250-251` ghi querydr **chưa kiểm chứng với sandbox thật** (thuật toán băm, vnp_Amount có ×100 hay không).

### Tầng 2: tiền cổng chuyển về ngân hàng ↔ sổ cái (finance, admin nhập tay)

- `treasury.service.ts:516-665` `recordProviderSettlement` (`POST admin/finance/settlements`, `payout-treasury.controller.ts:401`): admin nhập sao kê, gồm số tiền về, phí cổng, mã tham chiếu ngân hàng, kỳ.
  - Có idempotency; advisory lock; phải có tài khoản quyết toán của sàn; trùng `bank_reference` → 409.
  - Số tiền + phí vượt số dư PROVIDER_RECEIVABLE của cổng → 409 `EXCEEDS_PROVIDER_RECEIVABLE`.
  - Bút toán: Nợ PLATFORM_CASH (tiền về) + Nợ PAYMENT_GATEWAY_FEE_EXPENSE (phí) / Có PROVIDER_RECEIVABLE.
- `GET admin/finance/ledger/trial-balance` (`treasury.service.ts:373`): bảng cân đối thử theo tài khoản và theo cổng.
- `finance_discrepancies` (`finance.handler.ts:338-344`): số tiền hoàn lệch → ghi `REFUND_AMOUNT_MISMATCH`, không tự đảo bút toán; xem tại `GET admin/finance/discrepancies`.
