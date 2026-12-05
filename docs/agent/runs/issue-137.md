# Run report — Issue #137 chạy merch và notification trong Docker Compose

- **Ngày:** 2026-12-05 · **Agent/IDE:** Claude Code · **Nhánh:** `chore/infra-i137-compose-merch-notification` · **PR:** chưa mở
- **Trạng thái:** Hoàn thành một phần (chưa chạy thử thực tế vì không có Docker daemon)

## 1. Kiểm tra điều kiện (Bước 0)

- Issue #137, vùng `infra/` thuộc Tuấn. Không chạm hợp đồng, không thêm image/thư viện.
- Phạm vi theo lệnh giao: chỉ `docker-compose.dev-apps.yml`.
- Giả định: DB `merch_db`/`notification_db` và user đã có trong `infra/postgres/init/01-create-databases.sh`; `.env.example` đã có `DB_PASSWORD_MERCH/NOTIFICATION`; `mailpit` có trong compose gốc.

## 2. Kế hoạch

- Sửa `infra/compose/docker-compose.dev-apps.yml`: thêm 2 dòng migrate, các biến môi trường cho merch và notification.
- Rủi ro: thấp, chỉ cấu hình dev.

## 3. Đã làm

- `dev-migrate`: thêm `prisma migrate deploy` cho merch, notification.
- `merch`: `MERCH_WORKERS_ENABLED: "true"`.
- `notification`: `NOTIFICATION_WORKERS_ENABLED: "true"`, `SMTP_HOST: mailpit`, `IDENTITY_INTERNAL_URL: http://identity:3001`.

## 4. Quyết định và lệch so với spec

| Quyết định                                    | Lý do                      | Tác động                   |
| --------------------------------------------- | -------------------------- | -------------------------- |
| Chưa sửa `docker-compose.apps.yml` (bản demo) | Lệnh giao chỉ nêu dev-apps | Phần demo của issue còn mở |

## 5. Kiểm chứng

| Lệnh                                                                                                     | Kết quả                                          |
| -------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `docker compose -f infra/compose/docker-compose.yml -f infra/compose/docker-compose.dev-apps.yml config` | exit 0; các biến mới xuất hiện đúng trong output |
| `prettier --check` file đã sửa                                                                           | xem báo cáo cuối                                 |

**Chưa kiểm chứng:** `make up` và kịch bản đơn PENDING → AWAITING_PAYMENT, email trong Mailpit — Docker daemon không chạy trong môi trường này.

## 6. Tự review

- [x] Env: biến chỉ nằm trong compose, đã có trong schema env của hai service; không có secret mới.

## 7. Tài liệu đã cập nhật

Run report này. Không cập nhật STATUS.md (task là issue, không có ID T-xxx).

## 8. Thay đổi hợp đồng / thư viện mới

- Hợp đồng: không · Thư viện mới: không

## 9. Việc cần Tuấn làm

- Chạy `make up`, đặt đơn có vé + merch, kiểm tra Mailpit.
- Quyết định có làm tiếp phần `docker-compose.apps.yml` không.

## Lần chạy 2 — phần demo (2026-12-05)

Tuấn ủy quyền chốt theo đề xuất trong vùng của mình: chọn **A** (làm đủ phần demo), SMTP là secret bắt buộc, thêm route Kong cho merch/notification vì web đang gọi `/api/merch` và `/api/notification`.

Đã làm:

- Nhánh đã merge nhánh của #105 (`minio-init` policy `event-banners/public`) để tránh xung đột; PR này xếp sau PR #168.
- `infra/compose/docker-compose.apps.yml`: service `merch`, `merch-migrate`, `notification`, `notification-migrate` (DB trên `postgres`, migrate bằng `prisma migrate deploy`, không seed). Merch: `MERCH_WORKERS_ENABLED=true`, `EVENT_INTERNAL_URL`, MinIO bucket `merch-images`, `PUBLIC_ASSET_BASE_URL=$DEMO_ORIGIN/assets/merch-images`, `INTERNAL_API_KEY` chung anchor với booking. Notification: `NOTIFICATION_WORKERS_ENABLED=true`, `IDENTITY_INTERNAL_URL`, `WEB_BASE_URL=$DEMO_ORIGIN`, `SMTP_*` bắt buộc (`:?`).
- `infra/deploy/app-entrypoint.cjs`: nhận `merch`, `notification` (host `postgres`).
- `infra/deploy/demo.sh`, `package-demo.ps1`: thêm 2 service vào build image, validate, migrate, up, health check.
- `infra/kong/kong.demo.yml`: route `/api/merch`, `/api/notification` (cùng `*public-plugins`), route chỉ-đọc `GET/HEAD /assets/merch-images/public`.
- `infra/deploy/demo.env.example`, `docs/ops/demo-deploy.md`: SMTP và bước tạo bucket `merch-images` bằng `setup-storage-cli` của Event (`-e MINIO_BUCKET=merch-images`).
- Test: `demo-config.test.cjs` thêm check merch/notification (migration gate, env, Kong route, thiếu từng biến SMTP phải fail); `demo-script.test.cjs` cập nhật danh sách service.

Không làm (đã có ở PR khác): `mc anonymous` cho `merch-images/public` và `MINIO_*` của merch ở compose dev nằm trong PR #162 (Sơn).

Kiểm chứng (đã chạy thật, dockerd trong container):

| Lệnh                                                                                                           | Kết quả                   |
| -------------------------------------------------------------------------------------------------------------- | ------------------------- |
| `node infra/deploy/demo-config.test.cjs`                                                                       | PASS 85 check (trước: 58) |
| `node infra/deploy/demo-script.test.cjs`                                                                       | 6 pass, 0 fail            |
| `node infra/deploy/check-config.cjs`                                                                           | PASS 104 assertion        |
| `kong config parse kong.demo.yml` (kong:3.8.0, router traditional)                                             | parse successful          |
| `app-entrypoint.cjs validate` với env lấy từ `compose config` demo, chạy trên `dist` của merch và notification | cả hai exit 0             |
| `prettier --check` các file đã sửa                                                                             | đạt                       |

Chưa kiểm chứng: `demo-config.test.cjs --up` (cần build image, build container không ra mạng ở môi trường này); gửi email thật qua SMTP; chạy trên EC2.

Giới hạn đã biết: MinIO demo không publish port nên presigned PUT từ trình duyệt chưa dùng được trên demo (giống banner T-209).

Việc cần Tuấn làm: nhập `SMTP_*` vào `/etc/ticketing/.env.demo` trước lần upgrade đầu tiên có bản này; sau upgrade chạy lệnh tạo bucket `merch-images`; đặt đơn có vé + merch để xác nhận `PENDING → AWAITING_PAYMENT` và email đến.
