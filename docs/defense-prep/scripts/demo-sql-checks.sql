-- Truy vấn CHỈ ĐỌC dùng khi demo. CHƯA CHẠY THỬ: Tuấn kiểm trên máy trước buổi bảo vệ.
-- Cách dùng: make psql s=booking   rồi dán khối [BOOKING]; tương tự s=payment, s=finance.
-- Thay :order_id bằng id đơn vừa tạo (\set order_id '''<uuid>''').

-- [BOOKING] Trạng thái đơn và ghế
SELECT id, status, total_amount_vnd, expires_at, version FROM orders WHERE id = :order_id;
SELECT seat_id, state, version FROM seat_allocations WHERE order_id = :order_id;
-- Sự kiện đã phát cho đơn (outbox)
SELECT event_type, topic, message_key, created_at, published_at
FROM outbox_events WHERE message_key = :order_id::text ORDER BY created_at;
-- Inbox: message nào đã xử lý (chống trùng)
SELECT consumer, count(*) FROM processed_events GROUP BY consumer ORDER BY consumer;
-- Chốt chặn cuối: định nghĩa unique index chống bán trùng
SELECT indexdef FROM pg_indexes WHERE indexname = 'uq_seat_active';

-- [PAYMENT] Payment và giao dịch IPN của đơn
SELECT id, purpose, status, amount_vnd, provider FROM payments WHERE ref_id = :order_id;
SELECT provider_txn_id, kind, received_at FROM payment_transactions t
JOIN payments p ON p.id = t.payment_id WHERE p.ref_id = :order_id;

-- [FINANCE] Sổ cái kép: mọi giao dịch phải cân (kết quả mong đợi: 0 dòng)
SELECT txn_id, sum(debit_vnd) AS no, sum(credit_vnd) AS co
FROM ledger_entries GROUP BY txn_id HAVING sum(debit_vnd) <> sum(credit_vnd);
-- Bút toán của đơn
SELECT account, debit_vnd, credit_vnd, ref_type FROM ledger_entries
WHERE ref_id = :order_id ORDER BY created_at;
