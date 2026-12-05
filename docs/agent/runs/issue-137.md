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

| Quyết định | Lý do | Tác động |
| ---------- | ----- | -------- |
| Chưa sửa `docker-compose.apps.yml` (bản demo) | Lệnh giao chỉ nêu dev-apps | Phần demo của issue còn mở |

## 5. Kiểm chứng

| Lệnh | Kết quả |
| ---- | ------- |
| `docker compose -f infra/compose/docker-compose.yml -f infra/compose/docker-compose.dev-apps.yml config` | exit 0; các biến mới xuất hiện đúng trong output |
| `prettier --check` file đã sửa | xem báo cáo cuối |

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
