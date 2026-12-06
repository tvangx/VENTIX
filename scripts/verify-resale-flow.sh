#!/usr/bin/env bash
# Kiểm tra luồng resale end-to-end trên hạ tầng docker compose THẬT (S-405/S-501):
#   niêm yết → mua → thanh toán MOCK → escrow → chuyển quyền → QR mới → giải ngân escrow → payout người bán (duyệt/tạm giữ/chuyển khoản),
#   thanh toán muộn → hoàn tiền, chuyển quyền thất bại → hoàn tiền.
# Chạy ticket + resale + payment + finance (bản build) trên máy, trỏ vào Postgres/Kafka của compose, mỗi service đúng role DB riêng.
#
# Cần trước: `make up-infra && make verify` và `pnpm build`.  Chạy: `make verify-resale`
# Không dùng cổng/DB của `make up` đầy đủ: nếu 3004–3006 đang bận (make up), tắt các service đó hoặc đặt TICKET_PORT/RESALE_PORT/PAYMENT_PORT.
# USE_RUNNING=1: dùng ticket/resale/payment/identity đang chạy trong `make up` (không tự dựng, token lấy thật từ identity qua IDENTITY_URL, mặc định http://localhost:3001);
#   cần TICKET_WORKERS_ENABLED=true + khóa TICKET_* trong .env, resale/payment bật workers (mặc định của compose dev).
# Biến: SKIP_MIGRATE=1 bỏ qua prisma migrate deploy; KEEP_LOGS=1 giữ thư mục log khi thành công.
set -uo pipefail
export MSYS_NO_PATHCONV=1
cd "$(dirname "${BASH_SOURCE[0]}")/.."
[ -f .env ] && set -a && . ./.env && set +a

TICKET_PORT="${TICKET_PORT:-3005}"
RESALE_PORT="${RESALE_PORT:-3006}"
PAYMENT_PORT="${PAYMENT_PORT:-3004}"
FINANCE_PORT="${FINANCE_PORT:-3009}"
PGHOST_="${PGHOST_:-localhost}"
KAFKA_BROKERS="${KAFKA_BROKERS_HOST:-localhost:9092}"
pw_ticket="${DB_PASSWORD_TICKET:-ticket_dev}"
pw_resale="${DB_PASSWORD_RESALE:-resale_dev}"
pw_payment="${DB_PASSWORD_PAYMENT:-payment_dev}"
pw_finance="${DB_PASSWORD_FINANCE:-finance_dev}"

die() { echo "  [LỖI] $*" >&2; exit 2; }

command -v node >/dev/null || die "thiếu node"
for s in ticket resale payment finance; do
  [ -f "services/$s/dist/main.js" ] || die "chưa build services/$s (chạy: pnpm build)"
done
if [ -n "${USE_RUNNING:-}" ]; then
  IDENTITY_URL="${IDENTITY_URL:-http://localhost:3001}"
  for pair in "identity:3001" "ticket:$TICKET_PORT" "resale:$RESALE_PORT" "payment:$PAYMENT_PORT"; do
    curl -fs "http://localhost:${pair##*:}/health/ready" >/dev/null 2>&1 || die "${pair%%:*} :${pair##*:} chưa ready (cần: make up, chờ vài chục giây)"
  done
  echo "== Dùng service đang chạy trong compose (identity thật) =="
  # Bước finance (giải ngân người bán) cần finance ready + tài khoản ADMIN (ADMIN_EMAIL/ADMIN_PASSWORD) + khóa FINANCE_BANK_*; thiếu thì script tự bỏ qua bước đó.
  curl -fs "http://localhost:$FINANCE_PORT/health/ready" >/dev/null 2>&1 || export FINANCE_PORT=""
  IDENTITY_URL="$IDENTITY_URL" TICKET_PORT="$TICKET_PORT" RESALE_PORT="$RESALE_PORT" PAYMENT_PORT="$PAYMENT_PORT" FINANCE_PORT="${FINANCE_PORT:-}" \
    ADMIN_EMAIL="${ADMIN_EMAIL:-}" ADMIN_PASSWORD="${ADMIN_PASSWORD:-}" PW_FINANCE="$pw_finance" \
    KAFKA_BROKERS="$KAFKA_BROKERS" PGHOST_="$PGHOST_" PW_TICKET="$pw_ticket" PW_RESALE="$pw_resale" PW_PAYMENT="$pw_payment" \
    node scripts/verify-resale-flow.mjs
  RESULT=$?
  if [ "$RESULT" -eq 0 ]; then echo "TẤT CẢ OK"; else echo "CÓ MỤC LỖI (mã $RESULT)"; fi
  exit "$RESULT"
fi
node -e "
const net=require('net');
const probe=(h,p)=>new Promise(r=>{const s=net.connect(p,h);s.setTimeout(1500);s.on('connect',()=>{s.destroy();r(true)});s.on('error',()=>r(false));s.on('timeout',()=>{s.destroy();r(false)})});
(async()=>{const bad=[];
 if(!await probe('$PGHOST_',5432)) bad.push('Postgres :5432');
 if(!await probe('${KAFKA_BROKERS%%:*}',${KAFKA_BROKERS##*:})) bad.push('Kafka $KAFKA_BROKERS');
 for(const p of [$TICKET_PORT,$RESALE_PORT,$PAYMENT_PORT]) if(await probe('127.0.0.1',p)) bad.push('cổng '+p+' đang bận');
 if(bad.length){console.error('  [LỖI] '+bad.join('; ')+' (cần: make up-infra && make verify; tắt service đang chiếm cổng)');process.exit(2)}})()" || exit 2

WORK="$(mktemp -d)"
PIDS=()
cleanup() {
  for p in "${PIDS[@]:-}"; do [ -n "$p" ] && kill "$p" 2>/dev/null; done
  wait 2>/dev/null
  if [ "${RESULT:-1}" -eq 0 ] && [ -z "${KEEP_LOGS:-}" ]; then rm -rf "$WORK"; else echo "  Log service: $WORK/*.log"; fi
}
trap cleanup EXIT

if [ -z "${SKIP_MIGRATE:-}" ]; then
  echo "== prisma migrate deploy (role riêng của từng service) =="
  for pair in "ticket:$pw_ticket" "resale:$pw_resale" "payment:$pw_payment" "finance:$pw_finance"; do
    s="${pair%%:*}"; p="${pair##*:}"
    out=$(DATABASE_URL="postgresql://${s}_user:${p}@${PGHOST_}:5432/${s}_db" pnpm --filter "@ticketing/$s" exec prisma migrate deploy 2>&1) \
      || { echo "$out" | tail -15; die "migrate deploy $s thất bại"; }
    echo "  [OK]   $s: $(echo "$out" | grep -E 'No pending|have been applied|successfully' | head -1)"
  done
fi

node -e "
const {generateKeyPairSync}=require('crypto');const fs=require('fs');
const k=generateKeyPairSync('rsa',{modulusLength:2048});
fs.writeFileSync('$WORK/pub.pem',k.publicKey.export({type:'spki',format:'pem'}));
fs.writeFileSync('$WORK/priv.pem',k.privateKey.export({type:'pkcs8',format:'pem'}));"

export AUTH_ISSUER=verify-resale AUTH_AUDIENCE=api AUTH_PUBLIC_KEY_PEM="$(cat "$WORK/pub.pem")"
export KAFKA_BROKERS NODE_ENV=development LOG_LEVEL=warn INTERNAL_API_KEY="verify_internal_key_$(date +%s)_0000"

start() { # tên, thư mục, biến môi trường riêng...
  local name="$1"; shift
  (cd "services/$name" && exec env "$@" node dist/main.js > "$WORK/$name.log" 2>&1) &
  PIDS+=("$!")
}
echo "== Khởi động ticket/resale/payment/finance =="
start ticket PORT="$TICKET_PORT" DATABASE_URL="postgresql://ticket_user:${pw_ticket}@${PGHOST_}:5432/ticket_db" TICKET_WORKERS_ENABLED=true \
  TICKET_ENCRYPTION_KEYS="{\"k1\":\"$(head -c32 /dev/urandom | base64)\"}" TICKET_ACTIVE_KEY_ID=k1
start resale PORT="$RESALE_PORT" DATABASE_URL="postgresql://resale_user:${pw_resale}@${PGHOST_}:5432/resale_db" RESALE_WORKERS_ENABLED=true \
  RESALE_RECOVERY_ENABLED=true TICKET_SERVICE_URL="http://localhost:$TICKET_PORT" RESALE_ORDER_SWEEP_POLL_MS=300 RESALE_ESCROW_RELEASE_POLL_MS=300
start payment PORT="$PAYMENT_PORT" DATABASE_URL="postgresql://payment_user:${pw_payment}@${PGHOST_}:5432/payment_db" PAYMENT_WORKERS_ENABLED=true \
  MOCK_PAYMENT_ENABLED=true MOCK_DELAY_MS=0 MOCK_MAX_DELAY_MS=0 MOCK_OUTCOME=SUCCESS MOCK_DUPLICATE_IPN=true REFUND_RATE_PER_SEC=1000

start finance PORT="$FINANCE_PORT" DATABASE_URL="postgresql://finance_user:${pw_finance}@${PGHOST_}:5432/finance_db" FINANCE_WORKERS_ENABLED=true \
  EVENT_SERVICE_URL="http://localhost:1" FINANCE_POLL_MS=300 \
  FINANCE_BANK_ENCRYPTION_KEYS="{\"k1\":\"$(head -c32 /dev/urandom | base64)\"}" FINANCE_BANK_ACTIVE_KEY_ID=k1

for pair in "ticket:$TICKET_PORT" "resale:$RESALE_PORT" "payment:$PAYMENT_PORT" "finance:$FINANCE_PORT"; do
  name="${pair%%:*}"; port="${pair##*:}"; ready=0
  for _ in $(seq 1 60); do
    curl -fs "http://localhost:$port/health/ready" >/dev/null 2>&1 && { ready=1; break; }
    sleep 1
  done
  [ "$ready" = 1 ] && echo "  [OK]   $name :$port ready" || { tail -20 "$WORK/$name.log"; RESULT=2; die "$name không ready"; }
done

echo "== Luồng resale qua API + Kafka thật =="
PRIV_PEM="$WORK/priv.pem" TICKET_PORT="$TICKET_PORT" RESALE_PORT="$RESALE_PORT" PAYMENT_PORT="$PAYMENT_PORT" FINANCE_PORT="$FINANCE_PORT" \
  KAFKA_BROKERS="$KAFKA_BROKERS" PGHOST_="$PGHOST_" PW_TICKET="$pw_ticket" PW_RESALE="$pw_resale" PW_PAYMENT="$pw_payment" PW_FINANCE="$pw_finance" \
  AUTH_ISSUER="$AUTH_ISSUER" AUTH_AUDIENCE="$AUTH_AUDIENCE" node scripts/verify-resale-flow.mjs
RESULT=$?
if [ "$RESULT" -eq 0 ]; then echo "TẤT CẢ OK"; else echo "CÓ MỤC LỖI (mã $RESULT)"; fi
exit "$RESULT"
