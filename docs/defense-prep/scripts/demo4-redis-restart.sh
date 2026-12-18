#!/usr/bin/env bash
# Demo 4: Redis khởi động lại nhưng KHÔNG bán trùng; booking rehydrate khi khởi động.
# CHƯA CHẠY THỬ. CẢNH BÁO: khởi động lại Redis và booking trên máy dev; lượt giữ ghế đang có CÓ THỂ mất
# (Redis bật AOF nên dữ liệu có thể còn; để chắc chắn mô phỏng mất dữ liệu cần FLUSHALL, KHÔNG làm khi đang có dữ liệu demo quan trọng).
# Chỉ chạy trên máy dev, sau khi đã chụp màn hình các demo khác.
set -euo pipefail
COMPOSE="docker compose --env-file .env -f infra/compose/docker-compose.yml -f infra/compose/docker-compose.dev-apps.yml"

echo "1) Số key ghế trước khi khởi động lại:"
$COMPOSE exec redis redis-cli --scan --pattern 'seat:*' | wc -l

echo "2) Khởi động lại Redis (giữ AOF):"
$COMPOSE restart redis

echo "3) Khởi động lại booking để rehydrate từ DB (services/booking/src/rehydrate/booking-startup.service.ts:33-37):"
$COMPOSE restart booking
sleep 10

echo "4) Số key ghế sau rehydrate (ghế SOLD → 'S', ghế đơn đang chờ thanh toán → H:<user> có PXAT):"
$COMPOSE exec redis redis-cli --scan --pattern 'seat:*' | wc -l

echo "5) Dù Redis có sai, uq_seat_active trong booking_db vẫn chặn bán trùng: xem demo-sql-checks.sql"
