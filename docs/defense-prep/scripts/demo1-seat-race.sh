#!/usr/bin/env bash
# Demo 1: 100 người tranh 1 ghế, đúng 1 người thắng.
# CHƯA CHẠY THỬ. Cần Docker (Testcontainers tự bật Redis/Postgres tạm, không đụng dữ liệu dev).
# Chạy từ gốc repo:  bash docs/defense-prep/scripts/demo1-seat-race.sh
set -euo pipefail

# Test concurrency của booking: services/booking/test/concurrency/seat-hold.conc-spec.ts:12
pnpm --filter @ticketing/booking test:conc -- seat-hold

# Nếu còn thời gian: chạy thêm test phòng chờ ("exactly 7 … never 14") và checkout mất Redis.
# pnpm --filter @ticketing/booking test:conc -- queue
# pnpm --filter @ticketing/booking test:conc -- checkout
