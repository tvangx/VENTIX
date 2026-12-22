#!/usr/bin/env bash
set -Eeuo pipefail
# Restore a local data snapshot (10 Postgres dumps + 3 MinIO buckets) onto ticketing-prod EC2.
# Usage:
#   bash infra/deploy/restore-local-data.sh <DATA_DIR> <INFRA_ENV> <APP_ENV> <TOKEN_FILE> --yes-replace-ec2-data
# Run from an extracted release directory (with release.env). Always backs up existing EC2 DBs first.
data_dir=${1:?absolute path to extracted snapshot dir}
infra_env=${2:?absolute infra env path}
app_env=${3:?absolute demo env path}
token_file=${4:?absolute connector token path}
confirm=${5:-}

if [[ "$confirm" != "--yes-replace-ec2-data" ]]; then
  echo "Refusing to replace EC2 databases without explicit --yes-replace-ec2-data flag." >&2
  exit 1
fi

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
cd "$root"
for file in "$infra_env" "$app_env" "$token_file"; do
  [[ "$file" = /* && -f "$file" ]] || { echo "Expected existing absolute env/token file: $file" >&2; exit 1; }
done
[[ "$data_dir" = /* && -d "$data_dir" && -f "$data_dir/SHA256SUMS" ]] || { echo "Expected extracted snapshot directory with SHA256SUMS: $data_dir" >&2; exit 1; }
[[ -f release.env ]] || { echo "Run from an extracted release artifact directory" >&2; exit 1; }

echo "==> Verifying snapshot checksums..."
(cd "$data_dir" && sha256sum --check --quiet SHA256SUMS)

export CLOUDFLARED_TOKEN_FILE="$token_file"
base=(docker compose -p ticketing-prod --env-file "$infra_env" --env-file "$app_env" --env-file "$root/release.env" -f "$root/infra/compose/docker-compose.prod.yml" -f "$root/infra/compose/docker-compose.tunnel.yml")
app=("${base[@]}" -f "$root/infra/compose/docker-compose.apps.yml")
app_services=(identity event booking payment ticket merch notification resale finance ai)

# Map each service to its PostgreSQL container in ticketing-prod.
declare -A pg_host=(
  [identity]=postgres
  [event]=postgres
  [resale]=postgres
  [merch]=postgres
  [notification]=postgres
  [finance]=postgres
  [booking]=postgres-booking
  [payment]=postgres-payment
  [ticket]=postgres-ticket
  [ai]=postgres-ai
)

for infra_svc in postgres postgres-booking postgres-payment postgres-ticket postgres-ai redis minio; do
  id=$("${base[@]}" ps -q "$infra_svc")
  [[ -n "$id" ]] || { echo "Required infra container missing: $infra_svc" >&2; exit 1; }
  [[ "$(docker inspect "$id" --format '{{.State.Status}}')" = running ]] || { echo "Infra container not running: $infra_svc" >&2; exit 1; }
done

for svc in "${app_services[@]}"; do
  [[ -f "$data_dir/pg/${svc}_db.dump" ]] || { echo "Missing dump file: $data_dir/pg/${svc}_db.dump" >&2; exit 1; }
done

backup_dir="/opt/ticketing/backups/pre-restore-$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$backup_dir"
echo "==> Backing up existing EC2 databases to $backup_dir..."
for svc in "${app_services[@]}"; do
  host=${pg_host[$svc]}
  "${base[@]}" exec -T "$host" sh -ec 'pg_dump -Fc --no-owner --no-privileges -U "$POSTGRES_USER" -d "'"${svc}_db"'"' > "$backup_dir/${svc}_db.dump"
done
echo "Backup complete."

echo "==> Stopping backend app services to release DB connections..."
"${app[@]}" stop "${app_services[@]}"

for svc in "${app_services[@]}"; do
  host=${pg_host[$svc]}
  db="${svc}_db"
  role="${svc}_user"
  dump="$data_dir/pg/${db}.dump"
  echo "==> Restoring $db into $host (owner: $role)..."
  "${base[@]}" exec -T -e TARGET_DB="$db" -e TARGET_ROLE="$role" "$host" sh -ec '
    psql -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres -v db="$TARGET_DB" \
      -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = :'\''db'\'' AND pid <> pg_backend_pid();"
    psql -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$TARGET_DB" -v role="$TARGET_ROLE" \
      -c "DROP SCHEMA IF EXISTS public CASCADE;" \
      -c "CREATE SCHEMA public AUTHORIZATION :\"role\";" \
      -c "GRANT ALL ON SCHEMA public TO :\"role\";"
  '
  if [[ "$svc" = "ai" ]]; then
    "${base[@]}" exec -T "$host" sh -ec 'psql -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d ai_db -c "CREATE EXTENSION IF NOT EXISTS vector;"'
  fi
  # Restore as cluster admin so extensions (e.g. pgvector) succeed, then transfer ownership to service role.
  "${base[@]}" exec -T -e TARGET_DB="$db" "$host" sh -ec 'pg_restore --no-owner --no-privileges --exit-on-error -U "$POSTGRES_USER" -d "$TARGET_DB"' < "$dump"
  "${base[@]}" exec -T -e TARGET_DB="$db" -e TARGET_ROLE="$role" "$host" sh -ec '
    psql -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$TARGET_DB" <<SQL
DO \$\$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT tablename FROM pg_tables WHERE schemaname = '\''public'\'' LOOP
    EXECUTE format('\''ALTER TABLE public.%I OWNER TO %I'\'', r.tablename, '\''$TARGET_ROLE'\'');
  END LOOP;
  FOR r IN SELECT sequencename FROM pg_sequences WHERE schemaname = '\''public'\'' LOOP
    EXECUTE format('\''ALTER SEQUENCE public.%I OWNER TO %I'\'', r.sequencename, '\''$TARGET_ROLE'\'');
  END LOOP;
  FOR r IN SELECT viewname FROM pg_views WHERE schemaname = '\''public'\'' LOOP
    EXECUTE format('\''ALTER VIEW public.%I OWNER TO %I'\'', r.viewname, '\''$TARGET_ROLE'\'');
  END LOOP;
  FOR r IN SELECT t.typname FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
           WHERE n.nspname = '\''public'\'' AND t.typtype = '\''e'\'' LOOP
    EXECUTE format('\''ALTER TYPE public.%I OWNER TO %I'\'', r.typname, '\''$TARGET_ROLE'\'');
  END LOOP;
END
\$\$;
SQL
  '
done

echo "==> Running idempotent Prisma migrations to verify schema & role access..."
for svc in "${app_services[@]}"; do
  "${app[@]}" run -T --interactive=false --rm --no-deps "${svc}-migrate" < /dev/null
done

echo "==> Syncing MinIO buckets (event-banners, merch-images, organizer-docs)..."
chmod -R a+rX "$data_dir/minio"
for bucket in event-banners merch-images organizer-docs; do
  "${app[@]}" run -T --interactive=false --rm --no-deps -e MINIO_BUCKET="$bucket" event node dist/tools/setup-storage-cli.js < /dev/null
done
"${app[@]}" run -T --interactive=false --rm --no-deps \
  -v "$data_dir/minio:/tmp/import-minio:ro" \
  event node -e '
const fs = require("node:fs");
const path = require("node:path");
const { S3Client, PutObjectCommand } = require("@aws-sdk/client-s3");
const mime = {
  ".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml", ".gif": "image/gif", ".pdf": "application/pdf", ".json": "application/json"
};
const client = new S3Client({
  region: "us-east-1",
  endpoint: process.env.MINIO_ENDPOINT,
  forcePathStyle: true,
  credentials: { accessKeyId: process.env.MINIO_ACCESS_KEY, secretAccessKey: process.env.MINIO_SECRET_KEY },
});
function walk(dir, base = dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walk(full, base));
    else if (ent.isFile()) out.push({ full, key: path.relative(base, full).split(path.sep).join("/") });
  }
  return out;
}
(async () => {
  let total = 0;
  for (const bucket of ["event-banners", "merch-images", "organizer-docs"]) {
    const files = walk(path.join("/tmp/import-minio", bucket));
    for (const f of files) {
      const ct = mime[path.extname(f.key).toLowerCase()] || "application/octet-stream";
      await client.send(new PutObjectCommand({ Bucket: bucket, Key: f.key, Body: fs.readFileSync(f.full), ContentType: ct }));
      total++;
    }
    console.log(`Uploaded ${files.length} files to ${bucket}`);
  }
  console.log(`Total MinIO files synced: ${total}`);
})().catch((e) => { console.error(e.message || e); process.exit(1); });
' < /dev/null

echo "==> Flushing stale Redis cache so booking rehydrates from restored booking_db..."
"${base[@]}" exec -T redis sh -ec 'REDISCLI_AUTH="$REDIS_PASSWORD" redis-cli FLUSHDB'

echo "==> Starting backend app services..."
"${app[@]}" up -d --no-deps --pull never --wait --wait-timeout 240 "${app_services[@]}"

echo "==> Checking /health/ready via loopback Kong..."
for svc in "${app_services[@]}"; do
  curl --fail --silent --show-error --max-time 15 "http://127.0.0.1:8000/api/$svc/health/ready"
  echo "  OK: $svc"
done
echo "Restore complete. Pre-restore EC2 DB backups saved at: $backup_dir"
