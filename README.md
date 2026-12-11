# Ticketing Platform — Đồ án tốt nghiệp

Nền tảng Web SaaS phân phối vé sự kiện, merchandise và sàn resale. Kiến trúc microservices, database-per-service, xử lý đồng thời cao (Waiting Room + Redis Lua + PostgreSQL unique index), Kafka + Outbox/Inbox.

Nhóm: **Tuấn** (lead, platform & concurrency) · **Sơn** (backend domain) · **Vũ** (frontend, merch, notification)

> **Tuấn:** làm theo `START_HERE.md`. Prompt cho agent: `docs/agent/PROMPTS.md`.

## Bắt đầu trong 10 phút

```bash
git clone <repo-url> && cd ticketing-platform
bash scripts/check-prereqs.sh      # kiểm tra Node 20 (không dùng Node 22+/26), pnpm 9, Docker, make
cp .env.example .env               # hoặc: make env; sau đó điền các biến bắt buộc bên dưới
pnpm install
pnpm build                         # cần cho script seed/verify (dist của @ticketing/event-contracts)
make up                            # BUILD và bật toàn bộ: Postgres (+postgres-ai 5433), Redis, Kafka, MinIO, Mailpit, Kong,
                                   # 10 service (gồm ai 3010) và 2 frontend (web 5173, staff-pwa) — lần đầu mất vài phút
make verify                        # chờ ~30-60 giây rồi chạy: phải ra "TẤT CẢ OK"
make seed                          # roles, tài khoản ADMIN, sự kiện mẫu
make verify-resale                 # luồng resale trên hạ tầng thật; sau `make up` dùng: USE_RUNNING=1 make verify-resale
```

`make up-infra` chỉ bật hạ tầng (không service, không frontend), dùng khi chạy service bằng `pnpm dev`.

### Biến bắt buộc trong `.env`

Thiếu các biến này thì một số service không chạy hoặc tính năng bị tắt. Giá trị dưới đây chỉ là cách sinh cho **dev**, không dùng cho môi trường thật; không commit `.env`.

| Biến                                                                            | Dùng cho                                                                                           | Cách đặt (dev)                                                                |
| ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` (>= 12 ký tự)                                   | `make seed` tạo tài khoản ADMIN                                                                    | tự chọn, ví dụ `admin@ventix.local`                                           |
| `TICKET_WORKERS_ENABLED=true`, `TICKET_ACTIVE_KEY_ID`, `TICKET_ENCRYPTION_KEYS` | phát vé từ đơn đã thanh toán, mã TOTP                                                              | `TICKET_ACTIVE_KEY_ID=k1`, `TICKET_ENCRYPTION_KEYS={"k1":"<base64 32 byte>"}` |
| `FINANCE_BANK_ACTIVE_KEY_ID`, `FINANCE_BANK_ENCRYPTION_KEYS`                    | finance mã hóa tài khoản ngân hàng organizer (production bắt buộc; dev cần để dùng payout account) | cùng dạng JSON key ring                                                       |
| `SEED_ROLES_PASSWORD` (>= 12 ký tự)                                             | `make seed-roles` đặt mật khẩu cho các tài khoản thử                                               | tự chọn, đừng dùng mật khẩu thật                                              |

Sinh base64 32 byte: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`. Nếu `.env.example` đã có sẵn các dòng này (đang để comment) thì chỉ cần bỏ comment và điền giá trị.

Tài khoản thử cho từng role, ví dụ BUYER/ORGANIZER/STAFF/ADMIN và thứ tự thao tác đối soát, quyết toán, banner: `make seed-roles` rồi xem [docs/manual-test-by-role.md](docs/manual-test-by-role.md).

Windows: khuyến nghị **WSL2** (Docker Desktop bật WSL integration). Git Bash cũng chạy được vì `Makefile` và `verify-infra.sh` đã tắt tự đổi đường dẫn (`MSYS_NO_PATHCONV=1`); nếu tự gõ `docker exec ... /opt/...` trong Git Bash, hãy đặt `MSYS_NO_PATHCONV=1` trước lệnh.

## Cổng và địa chỉ (dev)

| Thành phần                           | Địa chỉ                                                                                  |
| ------------------------------------ | ---------------------------------------------------------------------------------------- |
| Kong (cổng vào API)                  | http://localhost:8000 — route dạng `/api/<service>/...`                                  |
| Kong admin (chỉ đọc)                 | http://localhost:8001                                                                    |
| PostgreSQL                           | localhost:5432 — mỗi service: DB `<name>_db`, user `<name>_user` (mật khẩu trong `.env`) |
| Redis                                | localhost:6379                                                                           |
| Kafka (từ máy host) / (từ container) | localhost:9092 / kafka:29092                                                             |
| MinIO API / Console                  | http://localhost:9000 / http://localhost:9001                                            |
| Mailpit (email dev)                  | http://localhost:8025 (SMTP 1025)                                                        |
| Kafka UI, Adminer (`make tools`)     | http://localhost:8089, http://localhost:8088                                             |

Cổng ứng dụng: identity **3001**, event **3002**, booking **3003**, payment **3004**, ticket **3005**, resale **3006**, merch **3007**, notification **3008**, finance **3009**, ai **3010**; PostgreSQL riêng cho ai (pgvector) **5433**; web **5173**.

**Staff PWA:** đăng nhập chỉ hoạt động ở **http://localhost:5173/staff/** (có dấu `/` cuối). Identity chỉ nhận đăng nhập từ origin của web nên staff PWA chạy cùng origin; cổng 5174 là cổng nội bộ Vite mà web chuyển tiếp tới. `http://localhost:5173/staff` (thiếu `/`) rơi vào trang NotFound.

**Giới hạn tốc độ dev:** Kong dev cho identity 600 lần/phút/IP (demo/prod 120). Nếu vẫn gặp 429 khi seed hàng loạt, gọi trực tiếp cổng service (`localhost:3001`) thay vì qua Kong.

Chuỗi kết nối mẫu: `postgresql://booking_user:booking_dev@localhost:5432/booking_db`

## Cấu trúc

```
apps/        web (Vũ), staff-pwa (Vũ)
services/    identity, event, booking, payment, ticket, resale, merch, notification, finance
packages/    event-contracts (hợp đồng Kafka), outbox-inbox (T-103), + auth-guard/logger/otel (T-102)
infra/       compose, postgres/init, kafka, kong
docs/        adr, architecture (kiến trúc + plan 6 tuần), sequence, erd, test-reports
scripts/     check-prereqs, verify-infra, verify-resale-flow, gh-bootstrap, create-issues, gen-issues
```

## Sự cố thường gặp

- `make up` báo thiếu biến hoặc service thoát ngay: kiểm tra mục "Biến bắt buộc"; `make logs s=<service>`.
- Node sai phiên bản: repo cần Node 20 (`nvm use 20`); chạy `bash scripts/check-prereqs.sh` để kiểm tra.
- Linux: Kong dev gọi service qua `host.docker.internal`; cổng bind `127.0.0.1` có thể khiến Kong trả 502. Xem ghi chú đầu `infra/kong/kong.yml` (đổi `ports` sang `0.0.0.0` bằng file override cục bộ). Docker Desktop (Windows/macOS) không bị.
- Cổng 6379/1025/8025 bị chiếm bởi container khác: đổi cổng host bằng file override compose cục bộ, không sửa file trong repo.

## Lệnh hay dùng

`make help` · `make up` · `make seed` · `make seed-roles` · `make down` · `make reset` (xóa sạch dữ liệu) · `make logs s=kafka` · `make psql s=booking` · `make redis-cli` · `make tools` · `make kong-reload`

`pnpm build | lint | typecheck | test | format`

## Tài liệu

- Kiến trúc & thiết kế: `docs/architecture/architecture-v2.md`
- Kế hoạch 6 tuần chi tiết từng người: `docs/architecture/plan-6-weeks.md`
- Quyết định kiến trúc: `docs/adr/`
- Quy tắc làm việc: `CONTRIBUTING.md`
- Thử tay theo role: `docs/manual-test-by-role.md`
- Triển khai demo/prod (Cloudflare Tunnel, finance, resale, host S3): `docs/ops/demo-deploy.md`
