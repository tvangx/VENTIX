#!/usr/bin/env bash
# postgres-ai (ADR-0026 quyết định 4): chạy SAU 01-create-databases.sh (prod-init, SERVICE_DATABASES=ai).
# pgvector không phải extension "trusted", nên superuser phải tạo sẵn trong ai_db; migration của
# ai-service (chạy bằng ai_user) chỉ còn `CREATE EXTENSION IF NOT EXISTS vector` = no-op.
set -euo pipefail

: "${POSTGRES_USER:?Set POSTGRES_USER}"

psql -X --set=ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname ai_db \
  -c 'CREATE EXTENSION IF NOT EXISTS vector'
printf 'Enabled extension vector in ai_db\n'
