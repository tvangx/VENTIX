# Run report — P2: demo thêm finance/resale/S3 host, seed role, tài liệu dev

- **Ngày:** 2026-12-11 · **Agent/IDE:** Claude Code · **Nhánh:** `claude/fix-p2-demo-finance-seed-docs-3e85cb` · **PR:** xem mô tả PR
- **Trạng thái:** Hoàn thành một phần (xem mục 5 "chưa kiểm chứng")
- Không có ID task `T-xxx`; việc phát sinh từ đợt review end-to-end. Chủ dự án đã ủy quyền tự quyết các điểm trước đây cần Tuấn duyệt (ghi trong ADR-0032).

## 1. Kiểm tra điều kiện

- Không có phụ thuộc chưa Done. Hai session song song (P0: event/identity/ticket, compose dev, `.env.example`, check-prereqs; P1: apps/web) không bị chạm: không sửa file của họ.
- Giả định: `MINIO_PUBLIC_ENDPOINT` sẽ do P0 thêm vào env schema event/identity (merch đã có). Overlay demo chỉ truyền biến; schema hiện bỏ qua biến lạ nên không hỏng khi P0 chưa merge.

## 2. Kế hoạch

- Sửa: `docker-compose.apps.yml`, `kong.demo.yml`, `kong.yml` (dev), `app-entrypoint.cjs`, `demo.sh`, `package-demo.ps1`, `demo.env.example`, test `demo-config`/`demo-script`, README, `docs/ops/demo-deploy.md`, Makefile.
- Tạo: `scripts/seed-roles.mjs`, `docs/manual-test-by-role.md`, `docs/adr/0032-demo-finance-resale-s3-host.md`.
- Rủi ro: Makefile/README có thể conflict nhẹ với P0 nếu họ sửa cùng vùng; `docs/adr` số 0032 theo điều phối (0027 identity, 0030 finance, 0031 payment).

## 3. Đã làm

**A. Demo/prod**

- `resale` và `finance` (+ job migrate) trong `docker-compose.apps.yml`; finance `FINANCE_WORKERS_ENABLED=true`, `EVENT_SERVICE_URL`, `INTERNAL_API_KEY`, `FINANCE_BANK_*` bắt buộc (`:?`), `PAYOUT_HOLD_HOURS` (mặc định 0). `app-entrypoint.cjs`, `demo.sh` (services, jobs, validate, health), `package-demo.ps1` biết hai service mới. `demo.env.example` có mẫu và cách sinh khóa.
- `kong.demo.yml`: `/api/resale`, `/api/finance` (plugin công khai như service khác, vẫn chặn `/internal`, `/metrics`, CORS có `Idempotency-Key`).
- identity: thêm `MINIO_ENDPOINT/PUBLIC_ENDPOINT/BUCKET=organizer-docs/ACCESS/SECRET` và phụ thuộc minio.
- Bucket: demo không có `minio-init`; `demo.sh upgrade` giờ tạo `event-banners`, `merch-images`, `organizer-docs` idempotent bằng công cụ event có sẵn (không thêm image `mc`). `minio` vào danh sách preflight.
- Host S3 trên Kong (`minio-s3`): xem ADR-0032. Sửa comment sai ở route banner, sửa test "MinIO stays unpublished" thành kiểm tra thiết kế mới (không port, console không route, host S3 khớp `MINIO_PUBLIC_ENDPOINT`, PUT chỉ staging, đọc chỉ public/organizer-docs, mọi đường khác 404).
- `docker-compose.prod.yml`/`kong.prod.yml` **không đổi** có chủ đích (lớp hạ tầng T-207; service nghiệp vụ vào qua overlay). `ai-service` **chưa vào demo** (việc theo sau, mục 7).

**B. Seed role** (`make seed-roles`): xem `docs/manual-test-by-role.md` mục 1 để biết bước nào qua API, bước nào đi tắt (INSERT STAFF, Kafka cho sự kiện + đơn). Bước thủ công còn lại: tài khoản ngân hàng organizer, duyệt payout, banner.

**C. Docs/dev:** README (Node 20, `make up` build cả service+FE, ai 3010/postgres-ai 5433, biến bắt buộc, staff PWA ở `/staff/` cổng 5173, sự cố thường gặp), ghi chú Linux ở đầu `kong.yml`, rate-limit identity dev 120→600 (README Kong cập nhật; demo/prod giữ 120), hướng dẫn thử theo role.

## 4. Quyết định và lệch so với spec

| Quyết định                                      | Lý do                                                                                                       | Tác động                                                             |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Host S3 cũng mở `GET organizer-docs/`           | Admin tải giấy phép bằng presigned GET ký theo host công khai; thiếu thì tải lỗi                            | Bucket private, không policy công khai: không chữ ký → 403 (đã thử)  |
| Không thêm `minio-init`/image `mc` vào demo     | Tránh image mới; công cụ event đã tạo bucket                                                                | `organizer-docs` có policy chỉ mở `public/*` (không object nào ở đó) |
| Giữ plugin cors toàn cục cho host S3            | Thử thật: không trùng `Access-Control-Allow-Origin`; `enabled:false` ở route không tắt được plugin toàn cục | Preflight PUT trả đúng origin web                                    |
| Rate-limit identity dev 600                     | Test dồn nhiều tài khoản                                                                                    | Chỉ `kong.yml` dev                                                   |
| Sự kiện seed qua Kafka, không qua event-service | Không có API tạo sự kiện đã kết thúc                                                                        | Sự kiện `[SEED]` chỉ có ở ticket/finance                             |

## 5. Kiểm chứng (đã chạy thật)

| Lệnh                                                                                                                                                    | Kết quả                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `node infra/deploy/demo-config.test.cjs` (chạy `docker compose config` cho prod+tunnel+apps, kiểm thiếu từng env phải fail)                             | PASS 122 kiểm tra                                                                                                                                                        |
| `node --test infra/deploy/demo-script.test.cjs infra/deploy/deploy.test.cjs`                                                                            | 22 pass, 0 fail                                                                                                                                                          |
| `kong config parse` (kong:3.8, `KONG_ROUTER_FLAVOR=traditional`) cho `kong.yml` và `kong.demo.yml`                                                      | parse successful                                                                                                                                                         |
| Thử thật: Kong 3.8 + MinIO (mạng Docker tạm, đã xóa), presigned PUT ký cho `s3.ventixxx.dpdns.org`                                                      | PUT staging 200; PUT `public/` 404; bucket khác 404; list bucket/DELETE/console 404; GET organizer-docs có chữ ký 200, không chữ ký 403; body 20 MB 413; một header ACAO |
| `prettier --check` các file đổi                                                                                                                         | pass                                                                                                                                                                     |
| `docker compose ... config --quiet` (dev: docker-compose.yml + dev-apps)                                                                                | xem ghi chú bên dưới                                                                                                                                                     |
| `bash -n infra/deploy/demo.sh`; `node --check scripts/seed-roles.mjs`; `seed-roles` với NODE_ENV=production / URL không phải localhost / thiếu mật khẩu | cú pháp ok; cả 3 trường hợp từ chối, exit 1                                                                                                                              |

**Chưa kiểm chứng / không chạy được:**

- `make seed-roles` **chưa chạy thật** trên stack dev: máy đang chạy một stack `ticketing` của người dùng, không muốn ghi tài khoản vào dữ liệu của họ khi chưa được phép. Các giả định chưa xác nhận bằng chạy: `topicOf[...]` và schema `EventApproved`/`OrderConfirmed` (đã `parseMessage` fail-fast trong script), field `id` trong danh sách vé, đường `/v1/auth/tenants/:id/token`, và thực thi psql qua compose.
- Không dựng stack demo thật (không có Cloudflare/DNS/cert, image demo chưa build). `docker compose up` của overlay chưa chạy; `finance`/`resale` chưa khởi động thật trong `NODE_ENV=production`.
- `pnpm build/lint/typecheck`: không đổi code service/package; worktree chưa `pnpm install` nên không chạy. Máy dùng Node v26 (repo cần Node 20).
- Linux `host.docker.internal` (m4): chỉ ghi chú, chưa thử trên Linux.

## 6. Tự review

- [x] Không đổi hợp đồng Kafka/OpenAPI/schema DB. **Không có CONTRACT CHANGE.**
- [x] Không secret/`.env` được commit; khóa mới là biến bắt buộc và mẫu không có giá trị thật.
- [x] Không lệnh phá hủy; container thử `p2s3-*` và mạng tạm đã xóa; không đụng `exam-tool-*`/`devcloudpass-*`.
- [x] Seed chỉ dev: từ chối production/URL không phải localhost; không in mật khẩu.
- [ ] Presigned URL là bearer (đã nêu ở ADR): chỉ giới hạn theo chữ ký của service.

## 7. Việc người triển khai / theo sau

- **Cloudflare:** thêm public hostname `s3.ventixxx.dpdns.org` vào tunnel hiện có, service `http://kong:8000`, giữ Host; kiểm tra chứng chỉ phủ subdomain cấp hai (nếu không, đổi host đồng thời ở `MINIO_PUBLIC_ENDPOINT` và `hosts` trong `kong.demo.yml`). Không bật cache/challenge cho host này.
- Nhập `FINANCE_BANK_ACTIVE_KEY_ID`/`FINANCE_BANK_ENCRYPTION_KEYS` vào `/etc/ticketing/.env.demo` trước `demo.sh upgrade` (thiếu thì `compose config` dừng).
- ai-service vào demo: cần image + `postgres-ai` + khóa LLM, entrypoint host `postgres-ai`; route Kong đã có (đang 502).
- Chạy `make seed-roles` lần đầu trên stack thật của chủ dự án và báo lại nếu lệch giả định.
- PR chạm `infra/` (Tuấn), `services`: không. Cần Tuấn review phần `infra/`/ADR-0032.
