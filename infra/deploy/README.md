# Hướng dẫn triển khai VENTIX lên EC2 & xem Observability

Tài liệu tóm tắt quy trình đóng gói, triển khai, nạp dữ liệu từ máy local và xem hệ thống giám sát (Observability) cho bản deploy đầy đủ hiện tại trên EC2 (`ticketing-prod`).

> **Nguyên tắc an toàn:** Không lưu secret trong Git hoặc artifact; không mở port DB/Redis/Kafka/MinIO/Observability ra internet; không dùng `down -v` hay `--remove-orphans` trên EC2.
> Tài liệu chi tiết hơn: [docs/ops/vps-setup.md](../../docs/ops/vps-setup.md), [docs/ops/demo-deploy.md](../../docs/ops/demo-deploy.md), [docs/ops/observability.md](../../docs/ops/observability.md).

---

## 1. Kiến trúc bản deploy

| Nhóm                         | Thành phần                                                                                                           | Ghi chú                                                                                                                                                                            |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Gateway & Public**         | `cloudflared` → `kong` → `web`, `staff-pwa` + 10 backend                                                             | Origin duy nhất `https://ventixxx.dpdns.org` (và `/staff/` cho nhân viên soát vé/phát merch — mở cửa sổ ẩn danh khi dùng song song với `/`), chặn `/internal` và `/metrics` (404). |
| **10 Backend Services**      | `identity`, `event`, `booking`, `payment`, `ticket`, `merch`, `notification`, `resale`, `finance`, `ai`              | `payment`, `notification`, `ai` có thêm mạng `edge` để gọi VNPay / SMTP / Gemini API.                                                                                              |
| **5 Cluster PostgreSQL**     | `postgres` (6 DB dùng chung), `postgres-booking`, `postgres-payment`, `postgres-ticket`, `postgres-ai` (`pgvector`)  | Mỗi service một DB và một role riêng.                                                                                                                                              |
| **Hạ tầng khác**             | `redis` (AOF + `noeviction`), `kafka` (KRaft), `minio` (3 bucket: `event-banners`, `merch-images`, `organizer-docs`) | Chỉ nằm trong mạng nội bộ `backend`.                                                                                                                                               |
| **Observability (loopback)** | `prometheus`, `grafana`, `loki`, `jaeger`, `alloy`, `kafka-exporter`, `redis-exporter`, 4 `postgres-exporter`        | Chỉ bind `127.0.0.1` trên EC2; xem qua SSH Tunnel.                                                                                                                                 |

---

## 2. Đóng gói trên Windows local

Yêu cầu: nhánh làm việc sạch (`git status` trống), Docker Desktop Linux amd64 đang chạy.

```powershell
# Tắt attestation để bước build/unpacking trên Docker Desktop nhanh hơn
$env:BUILDX_NO_DEFAULT_ATTESTATIONS = "1"

# 1. Đóng gói 12 image app (identity..ai + web + staff-pwa) -> dist/demo/<RELEASE>.tar (+ .sha256)
powershell -NoProfile -File infra/deploy/package-demo.ps1 -Release demo-YYYYMMDD-<commit>

# 2. Đóng gói 8 image observability + 5 dashboard (gồm ai.json) -> dist/obs/<OBS_RELEASE>.tar (+ .sha256)
powershell -NoProfile -File infra/obs/package-obs.ps1 -Release obs-YYYYMMDD-<commit>

# 3. (Tùy chọn) Xuất snapshot dữ liệu local: 10 DB PostgreSQL + 3 bucket MinIO -> dist/data/<SNAPSHOT>.tar (+ .sha256)
powershell -NoProfile -File infra/deploy/export-local-data.ps1 -Snapshot local-data-YYYYMMDD -StopDataAfterExport
```

_(Nếu ổ `C:` gần đầy khi build, chạy `docker builder prune -af` — **tuyệt đối không chạy** `docker volume prune`.)_

---

## 3. Biến môi trường ngoài Git trên EC2 (`/etc/ticketing/`, quyền `0600`)

Sửa trực tiếp bằng editor (`nano`) trên EC2; không dán secret vào shell history, log hay Git:

- **`/etc/ticketing/.env.prod`** (theo `.env.prod.example`): mật khẩu 10 DB, admin, Redis, MinIO, digest image (đảm bảo có dòng `POSTGRES_AI_IMAGE=pgvector/pgvector@sha256:...`).
- **`/etc/ticketing/.env.demo`** (theo [demo.env.example](./demo.env.example)):
  - `DEMO_ORIGIN`, `INTERNAL_API_KEY`, `ADMISSION_TOKEN_SECRET`, `JWT_PRIVATE_KEY_PEM`
  - `VNPAY_TMN_CODE`, `VNPAY_HASH_SECRET` (VNPay Sandbox)
  - `TICKET_ACTIVE_KEY_ID`, `TICKET_ENCRYPTION_KEYS` — **khi nạp data từ local, phải gộp cặp `key_id → key` của local vào JSON key ring** để giải mã TOTP vé đã seed.
  - `FINANCE_BANK_ACTIVE_KEY_ID`, `FINANCE_BANK_ENCRYPTION_KEYS` — **khớp key từ local** để giải mã số tài khoản ngân hàng đã seed.
  - `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` (bắt buộc TLS ở production, cổng `587` hoặc `465`).
  - `AI_ENABLED=true`, `LLM_PROVIDER=gemini`, `GEMINI_API_KEY=...`, `LLM_DAILY_TOKEN_BUDGET=200000`.
- **`/etc/ticketing/.env.obs`** (theo [../obs/obs.env.example](../obs/obs.env.example)): `GRAFANA_ADMIN_USER`, `GRAFANA_ADMIN_PASSWORD`, 4 `POSTGRES_MONITOR_PASSWORD_*`, `APP_LOG_DIR=/var/log/ticketing/apps`.
- **`/etc/ticketing/cloudflared-token`**: quyền `0440`, owner `deploy:65532`.

---

## 4. Triển khai & nạp dữ liệu lên EC2

### 4.1. Upload các gói từ Windows PowerShell

```powershell
scp -o IdentitiesOnly=yes -i "$HOME/.ssh/ventix-demo-ec2" `
  dist/demo/<RELEASE>.tar dist/demo/<RELEASE>.tar.sha256 `
  dist/obs/<OBS_RELEASE>.tar dist/obs/<OBS_RELEASE>.tar.sha256 `
  dist/data/<SNAPSHOT>.tar dist/data/<SNAPSHOT>.tar.sha256 `
  deploy@<EC2_IP>:/opt/ticketing/
```

### 4.2. Giải nén, kiểm checksum & nâng cấp ứng dụng (trên EC2, user `deploy`)

```bash
cd /opt/ticketing
sha256sum --check <RELEASE>.tar.sha256 <OBS_RELEASE>.tar.sha256 <SNAPSHOT>.tar.sha256
tar -xf <RELEASE>.tar
tar -xf <OBS_RELEASE>.tar
tar -xf <SNAPSHOT>.tar

cd /opt/ticketing/<RELEASE>
export CLOUDFLARED_TOKEN_FILE=/etc/ticketing/cloudflared-token

# Đảm bảo container postgres-ai đang chạy (không ảnh hưởng 4 Postgres cũ)
docker compose -p ticketing-prod --env-file /etc/ticketing/.env.prod \
  -f infra/compose/docker-compose.prod.yml up -d --no-deps --wait postgres-ai

# 1. Kiểm tra image + env trước (chưa đụng DB/app)
bash infra/deploy/demo.sh check /etc/ticketing/.env.prod /etc/ticketing/.env.demo /etc/ticketing/cloudflared-token

# 2. Nâng cấp migration + 12 container app + Kong
bash infra/deploy/demo.sh upgrade /etc/ticketing/.env.prod /etc/ticketing/.env.demo /etc/ticketing/cloudflared-token
```

### 4.3. (Tùy chọn) Nạp snapshot dữ liệu từ local lên EC2

Script tự động **backup 10 DB cũ của EC2** vào `/opt/ticketing/backups/pre-restore-<UTC>/` trước khi ghi đè, nạp đúng 10 DB vào 5 container Postgres, đồng bộ 3 bucket MinIO, và xóa cache Redis để `booking` tự rehydrate trạng thái ghế:

```bash
cd /opt/ticketing/<RELEASE>
bash infra/deploy/restore-local-data.sh \
  /opt/ticketing/<SNAPSHOT> \
  /etc/ticketing/.env.prod \
  /etc/ticketing/.env.demo \
  /etc/ticketing/cloudflared-token \
  --yes-replace-ec2-data
```

### 4.4. Gắn overlay Observability cho app & khởi động stack Observability

```bash
export CLOUDFLARED_TOKEN_FILE=/etc/ticketing/cloudflared-token
RELEASE_DIR=/opt/ticketing/<RELEASE>
app_obs=(docker compose -p ticketing-prod \
  --env-file /etc/ticketing/.env.prod --env-file /etc/ticketing/.env.demo \
  --env-file /etc/ticketing/.env.obs --env-file "$RELEASE_DIR/release.env" \
  -f "$RELEASE_DIR/infra/compose/docker-compose.prod.yml" \
  -f "$RELEASE_DIR/infra/compose/docker-compose.tunnel.yml" \
  -f "$RELEASE_DIR/infra/compose/docker-compose.apps.yml" \
  -f "$RELEASE_DIR/infra/compose/docker-compose.apps-observability.yml")

"${app_obs[@]}" config --quiet
"${app_obs[@]}" run -T --rm --no-deps app-log-init
"${app_obs[@]}" up -d --no-deps --pull never --wait --wait-timeout 240 identity event booking payment ticket ai
"${app_obs[@]}" up -d --no-deps --pull never --force-recreate --wait --wait-timeout 120 kong

cd /opt/ticketing/<OBS_RELEASE>
bash infra/obs/obs.sh check /etc/ticketing/.env.obs
bash infra/obs/obs.sh start /etc/ticketing/.env.obs
```

---

## 5. Hướng dẫn xem Observability trên trình duyệt

Toàn bộ giao diện giám sát chỉ mở trên **`127.0.0.1` của EC2** (không public qua Security Group hay Cloudflare). Để xem trực tiếp trên trình duyệt máy Windows, mở một cửa sổ PowerShell mới và chạy **SSH Tunnel**:

```powershell
ssh -o IdentitiesOnly=yes -i "$HOME/.ssh/ventix-demo-ec2" -N `
  -L 3030:127.0.0.1:3030 `
  -L 9090:127.0.0.1:9090 `
  -L 16686:127.0.0.1:16686 `
  deploy@<EC2_IP>
```

> Cửa sổ PowerShell sẽ đứng yên (không in log) là tunnel đang hoạt động. Giữ nguyên cửa sổ đó khi xem; xong việc bấm `Ctrl + C`.
>
> **Nếu máy local đang bật song song `make up`** (trùng cổng `3030`/`9090`/`16686`), đổi cổng bên trái:
>
> ```powershell
> ssh -o IdentitiesOnly=yes -i "$HOME/.ssh/ventix-demo-ec2" -N `
>   -L 13030:127.0.0.1:3030 `
>   -L 19090:127.0.0.1:9090 `
>   -L 11686:127.0.0.1:16686 `
>   deploy@<EC2_IP>
> ```
>
> rồi truy cập bằng các cổng `13030`, `19090`, `11686`.

### Bảng truy cập nhanh trên trình duyệt

| Công cụ        | URL (qua SSH Tunnel)            | Cách xem & nghiệm thu                                                                                                                                                                                                                                                                                          |
| -------------- | ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Grafana**    | `http://localhost:3030`         | Đăng nhập bằng `GRAFANA_ADMIN_USER` / `GRAFANA_ADMIN_PASSWORD` trong `/etc/ticketing/.env.obs`. Vào **Dashboards → VENTIX** để xem đủ 5 dashboard: **HTTP RED** (rate/error/p95), **System** (4 cluster Postgres, Redis, Kafka), **Business**, **Logs** (log JSON từ Alloy → Loki), và **AI** (LLM/RAG/gợi ý). |
| **Prometheus** | `http://localhost:9090/targets` | Kiểm tra tất cả target trạng thái **`UP`**: 6 app (`identity`, `event`, `booking`, `payment`, `ticket`, `ai`), 4 Postgres exporter (`shared`, `booking`, `payment`, `ticket`), `kafka-exporter`, `redis-exporter`.                                                                                             |
| **Jaeger**     | `http://localhost:16686`        | Chọn **Service** (vd `event`, `booking`, `ai`, `identity`...) → bấm **Find Traces** để xem distributed traces gửi qua Alloy OTLP (`:4318`).                                                                                                                                                                    |
| **Loki (log)** | Xem trong Grafana               | Mở **Dashboards → VENTIX — Logs** hoặc **Explore → chọn datasource `Loki`** rồi lọc theo nhãn `service`.                                                                                                                                                                                                       |

---

## 6. Kiểm tra nhanh trên EC2 (CLI)

```bash
# Kiểm tra đủ 10/10 app ready (200) và /metrics bị chặn (404)
for svc in identity event booking payment ticket merch notification resale finance ai; do
  r=$(curl -s -o /dev/null -w "%{http_code}" --max-time 5 "http://127.0.0.1:8000/api/$svc/health/ready")
  m=$(curl -s -o /dev/null -w "%{http_code}" --max-time 5 "http://127.0.0.1:8000/api/$svc/metrics")
  echo "$svc: ready=$r metrics_blocked=$m"
done

# Kiểm tra tài nguyên và xác nhận không có port 0.0.0.0 bị mở
free -h; df -h /
docker ps --format "{{.Names}}: {{.Ports}}" | grep -E "0\.0\.0\.0|:::" || echo "OK: loopback only"

# Kiểm tra Prometheus, Loki, Jaeger, Grafana
curl -sG 'http://127.0.0.1:9090/api/v1/query' --data-urlencode 'query=up' | grep -oE '"job":"[^"]+","(service|cluster|exporter)":"[^"]+"[^]]+\[[^]]+\]' | sort
curl -s 'http://127.0.0.1:3100/loki/api/v1/label/service/values'; echo
curl -s 'http://127.0.0.1:16686/api/services'; echo
curl -s 'http://127.0.0.1:3030/api/health'; echo
```

---

## 7. Xử lý nhanh sự cố & Rollback

- **Gặp `502` từ Kong ngay sau khi restart app:** Docker vừa cấp IP nội bộ mới cho container app còn Kong vẫn giữ DNS cũ → chạy lại bước recreate `kong` ở mục 4.4.
- **Dừng riêng Observability (giữ nguyên app và volume):**
  ```bash
  cd /opt/ticketing/<OBS_RELEASE>
  bash infra/obs/obs.sh stop /etc/ticketing/.env.obs
  ```
- **Rollback ứng dụng về bản trước (khi schema tương thích):**
  ```bash
  cd /opt/ticketing/<PREVIOUS_RELEASE>
  bash infra/deploy/demo.sh rollback /etc/ticketing/.env.prod /etc/ticketing/.env.demo /etc/ticketing/cloudflared-token
  ```
- **Khôi phục DB cũ của EC2:** lấy các file `.dump` tại `/opt/ticketing/backups/pre-restore-<UTC>/`.
