# Ticketing Platform — Đồ án tốt nghiệp

Nền tảng Web SaaS phân phối vé sự kiện, merchandise và sàn resale. Kiến trúc microservices, database-per-service, xử lý đồng thời cao (Waiting Room + Redis Lua + PostgreSQL unique index), Kafka + Outbox/Inbox.

Nhóm: **Tuấn** (lead, platform & concurrency) · **Sơn** (backend domain) · **Vũ** (frontend, merch, notification)

> **Tuấn:** làm theo `START_HERE.md`. Prompt cho agent: `docs/agent/PROMPTS.md`.

## Chạy dự án từ đầu

Cần: Node 20 (không dùng Node 22+), pnpm 9, Docker Desktop (Windows bật WSL2 integration), `make`.

### Bước 1: Lấy code và cài thư viện

```bash
git clone <repo-url> && cd ticketing-platform
bash scripts/check-prereqs.sh      # kiểm tra Node 20, pnpm 9, Docker, make
pnpm install
pnpm build                         # bắt buộc: script seed/verify dùng bản build của các package
```

### Bước 2: Tạo `.env`

```bash
make env                           # tạo .env từ .env.example (không ghi đè nếu đã có)
```

Mở `.env`, **bỏ comment và điền** các biến trong bảng [Biến bắt buộc](#biến-bắt-buộc-trong-env). Tối thiểu để chạy demo:

```bash
ADMIN_EMAIL=admin@ventix.local
ADMIN_PASSWORD=<từ 12 ký tự>
SEED_DEMO_PASSWORD=<từ 12 ký tự>    # mật khẩu chung cho mọi tài khoản demo
TICKET_WORKERS_ENABLED=true
TICKET_ACTIVE_KEY_ID=k1
TICKET_ENCRYPTION_KEYS={"k1":"<base64 32 byte>"}
FINANCE_BANK_ACTIVE_KEY_ID=k1
FINANCE_BANK_ENCRYPTION_KEYS={"k1":"<base64 32 byte>"}
```

Sinh base64 32 byte: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`. `GEMINI_API_KEY` để trống vẫn chạy được; khi đó trợ lý AI chỉ trả lời bằng tìm kiếm trong kho tri thức.

### Bước 3: Bật hệ thống

```bash
make up                            # build và bật hạ tầng + 10 service + web; lần đầu mất vài phút
make verify                        # chờ 30-60 giây sau make up; phải ra "TẤT CẢ OK"
```

### Bước 4: Nạp dữ liệu

```bash
make seed                          # BẮT BUỘC lần đầu: vai trò (roles), tài khoản ADMIN, kho tri thức AI
make seed-demo                     # bộ dữ liệu demo đầy đủ, khoảng 5 phút, cần mạng ra images.unsplash.com
```

`make seed-demo` **xóa dữ liệu nghiệp vụ cũ** (giữ kho tri thức và lịch sử chat AI) rồi nạp: khoảng 930 tài khoản, 11 ban tổ chức, 38 sự kiện ở mọi trạng thái, ảnh thật, khoảng 3.900 đơn đã thanh toán, vé và check-in, merch, resale, quyết toán, đối soát, thông báo và dữ liệu gợi ý AI. Chạy lại lệnh này bất cứ lúc nào để đưa dữ liệu về trạng thái demo; không cần chạy lại `make seed`. Chi tiết: [scripts/seed-demo/README.md](scripts/seed-demo/README.md).

### Bước 5: Đăng nhập thử

Mở **http://localhost:5173**. Mật khẩu: tài khoản ADMIN dùng `ADMIN_PASSWORD`, các tài khoản còn lại dùng `SEED_DEMO_PASSWORD`.

| Vai trò             | Email                            | Có gì để thử                                                                                       |
| ------------------- | -------------------------------- | -------------------------------------------------------------------------------------------------- |
| ADMIN               | giá trị `ADMIN_EMAIL`            | duyệt sự kiện và ban tổ chức, người dùng, tài chính, quyết toán, đối soát, resale, kho tri thức AI |
| ORGANIZER           | `organizer@ventix.local`         | 9 sự kiện (đã kết thúc, sắp diễn ra, nháp, bị từ chối), merch, doanh thu, quyết toán               |
| STAFF               | `staff@ventix.local`             | chưa đăng nhập được vào app soát vé (xem ghi chú **Staff PWA** bên dưới)                           |
| USER                | `buyer@ventix.local`             | đơn hàng, vé đã dùng và sắp tới, vé được hoàn tiền, resale, thông báo, gợi ý AI                    |
| ORGANIZER chờ duyệt | `organizer-pending@ventix.local` | hồ sơ đang chờ ADMIN duyệt                                                                         |

Sự kiện đang diễn ra có sẵn dữ liệu soát vé cho hai tài khoản STAFF `thanhhuong.tran.bienxanh@ventix.local` và `quanghuy.nguyen.techhub@ventix.local`, dùng qua API ticket (app soát vé chưa nối backend thật). Email nhận được trong quá trình thử xem ở Mailpit: http://localhost:8025.

### Tắt, bật lại, làm sạch

```bash
make down                          # tắt, giữ dữ liệu; bật lại bằng make up
make seed-demo                     # đưa dữ liệu về trạng thái demo
make reset                         # XÓA SẠCH volume rồi dựng lại; sau đó chạy lại Bước 4
```

`make up-infra` chỉ bật hạ tầng (không service, không frontend), dùng khi chạy service bằng `pnpm dev`. Kiểm tra luồng resale trên hạ tầng thật: `USE_RUNNING=1 make verify-resale`.

### Biến bắt buộc trong `.env`

Thiếu các biến này thì một số service không chạy hoặc tính năng bị tắt. Giá trị dưới đây chỉ là cách sinh cho **dev**, không dùng cho môi trường thật; không commit `.env`.

| Biến                                                                            | Dùng cho                                                                                           | Cách đặt (dev)                                                                |
| ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` (>= 12 ký tự)                                   | `make seed` và `make seed-demo` tạo tài khoản ADMIN                                                | tự chọn, ví dụ `admin@ventix.local`                                           |
| `SEED_DEMO_PASSWORD` (>= 12 ký tự)                                              | `make seed-demo` đặt mật khẩu chung cho các tài khoản demo                                         | tự chọn, đừng dùng mật khẩu thật                                              |
| `TICKET_WORKERS_ENABLED=true`, `TICKET_ACTIVE_KEY_ID`, `TICKET_ENCRYPTION_KEYS` | phát vé từ đơn đã thanh toán, mã TOTP                                                              | `TICKET_ACTIVE_KEY_ID=k1`, `TICKET_ENCRYPTION_KEYS={"k1":"<base64 32 byte>"}` |
| `FINANCE_BANK_ACTIVE_KEY_ID`, `FINANCE_BANK_ENCRYPTION_KEYS`                    | finance mã hóa tài khoản ngân hàng organizer (production bắt buộc; dev cần để dùng payout account) | cùng dạng JSON key ring                                                       |
| `SEED_ROLES_PASSWORD` (>= 12 ký tự)                                             | `make seed-roles` (bộ tài khoản thử nhỏ, cũ hơn `seed-demo`)                                       | tự chọn, đừng dùng mật khẩu thật                                              |

Bộ tài khoản thử nhỏ theo từng role và thứ tự thao tác đối soát, quyết toán, banner: `make seed-roles` rồi xem [docs/manual-test-by-role.md](docs/manual-test-by-role.md). Với demo và bảo vệ, dùng `make seed-demo`.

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

**Staff PWA:** app soát vé hiện chỉ có bản **dữ liệu mock**, chưa nối backend thật (xem `apps/staff-pwa/README.md`). Web (5173) không còn phục vụ `/staff/`. Mở **http://localhost:5174/staff/** (có dấu `/` cuối) và đăng nhập `cong1@demo.vn` / `ventix-demo-2026`; các tài khoản STAFF thật như `staff@ventix.local` chưa dùng được ở app này. Container `staff-pwa` bật mock bằng `VITE_API_MOCKING=true` trong `docker-compose.dev-apps.yml`.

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
- `make seed-demo` báo thiếu `SEED_DEMO_PASSWORD`/`ADMIN_PASSWORD`: đặt trong `.env` (Bước 2). Báo lỗi khóa ngoại ở bước người dùng: chưa chạy `make seed` lần nào.
- `make seed-demo` báo service chưa sẵn sàng: chờ thêm rồi chạy `make verify` cho tới khi "TẤT CẢ OK".
- Node sai phiên bản: repo cần Node 20 (`nvm use 20`); chạy `bash scripts/check-prereqs.sh` để kiểm tra.
- Linux: Kong dev gọi service qua `host.docker.internal`; cổng bind `127.0.0.1` có thể khiến Kong trả 502. Xem ghi chú đầu `infra/kong/kong.yml` (đổi `ports` sang `0.0.0.0` bằng file override cục bộ). Docker Desktop (Windows/macOS) không bị.
- Cổng 6379/1025/8025 bị chiếm bởi container khác: đổi cổng host bằng file override compose cục bộ, không sửa file trong repo.

## Lệnh hay dùng

`make help` · `make up` · `make seed` · `make seed-demo` · `make seed-roles` · `make down` · `make reset` (xóa sạch dữ liệu) · `make logs s=kafka` · `make psql s=booking` · `make redis-cli` · `make tools` · `make kong-reload`

`pnpm build | lint | typecheck | test | format`

## Tài liệu

- Kiến trúc & thiết kế: `docs/architecture/architecture-v2.md`
- Kế hoạch 6 tuần chi tiết từng người: `docs/architecture/plan-6-weeks.md`
- Quyết định kiến trúc: `docs/adr/`
- Quy tắc làm việc: `CONTRIBUTING.md`
- Thử tay theo role: `docs/manual-test-by-role.md`
- Triển khai demo/prod (Cloudflare Tunnel, finance, resale, host S3): `docs/ops/demo-deploy.md`
