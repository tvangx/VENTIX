# Run report — fix(infra): MinIO public endpoint, Kong/Redis local, blank env

Không thuộc task `T-xxx` (sửa lỗi theo review end-to-end, chủ dự án cho phép). Không có thay đổi hợp đồng API/event.

## Kế hoạch

- Sửa stack local: recreate Kong, sửa AOF của Redis (không xóa volume).
- Áp dụng `MINIO_PUBLIC_ENDPOINT` cho event + identity (như merch, commit 2cedce6).
- `blankAsUndefined` cho identity (`ADMIN_*`) và ticket (`TICKET_ACTIVE_KEY_ID`, `TICKET_ENCRYPTION_KEYS`).
- Mặc định compose/env dễ hỏng: `MOCK_OUTCOME`, `VNPAY_REFUND_ENABLED`, chú thích `FINANCE_BANK_*`, cảnh báo `check-prereqs`.

## Đã làm

### Hạ tầng local (không nằm trong diff)

- **Redis** (`ticketing_redisdata`, lỗi `Bad file format reading appendonly.aof.1.incr.aof`):
  - Sao lưu toàn bộ `/data` (gồm `appendonlydir/` và `dump.rdb`) ra
    `C:\Users\ADMIN\ClaudeProfiles\Account2\side-session-notes\local_1a45d9e4-766a-40a1-9d15-c2cf395ec0a7\redis-aof-backup-20261211\` (ngoài repo).
  - `redis-check-aof --fix appendonly.aof.manifest` (container tạm, image `redis:7.4-alpine`): file incr hỏng ở cuối, **cắt 77 byte** (12 580 911 → 12 580 834 byte, giữ 681 454 dòng hợp lệ). Base RDB và manifest nguyên vẹn. Kiểm lại: "All AOF files and manifest are valid".
  - Recreate bằng `docker compose -p ticketing ... up -d --no-deps --force-recreate redis kong`: Redis `healthy`, `dbsize` = 1.
- **Kong**: recreate (stateless, DB-less) xóa socket cũ; `healthy`; `http://localhost:8000/` trả 404 (không có route gốc, bình thường), `/api/identity/.well-known/jwks.json` trả 200.
- Không dùng `make reset`, `docker volume rm`; không đụng `exam-tool-*`, `devcloudpass-*`.

### Mã nguồn

- event + identity: `MINIO_PUBLIC_ENDPOINT` (tùy chọn) trong env schema và `.env.example`; client `signer` riêng chỉ để ký URL (event: presign PUT; identity: download GET). `docker-compose.dev-apps.yml` đặt `MINIO_PUBLIC_ENDPOINT: http://localhost:9000` cho identity và event.
  Áp dụng từ bản chưa commit ở worktree `minio-event-banner-upload-44eeac`, **bỏ** hunk `mc anonymous set download` vì main đã có policy I-105.
- identity/ticket: `blankAsUndefined` cho biến rỗng do compose truyền.
- compose dev: payment `MOCK_OUTCOME: ${MOCK_OUTCOME:-SUCCESS}`, `VNPAY_REFUND_ENABLED: ${VNPAY_REFUND_ENABLED:-false}`.
- `.env.example`: sửa chú thích `FINANCE_BANK_*` (cần cho organizer, sàn và seller), thêm cách sinh khóa; `scripts/check-prereqs.sh` cảnh báo thiếu `FINANCE_BANK_ENCRYPTION_KEYS`/`FINANCE_BANK_ACTIVE_KEY_ID` trong `.env` (chỉ cảnh báo, không đổi mã thoát).

### Không đổi (có chủ đích)

- `TICKET_WORKERS_ENABLED` vẫn mặc định `false` trong dev-apps: schema bắt buộc có khóa mã hóa khi bật worker, đặt `true` cứng sẽ làm ticket crash khi `.env` chưa có khóa. Compose không điều kiện hóa được theo biến khác, nên giữ mặc định an toàn; bật qua `.env` (đã có hướng dẫn).

## Kiểm chứng (đã chạy thật, Node v26.4.0 + `NODE_OPTIONS=--no-experimental-webstorage`)

| Lệnh                                                                                                                                                       | Kết quả                                                                                                                                   |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm --filter @ticketing/event lint` / `typecheck`                                                                                                        | sạch                                                                                                                                      |
| `pnpm --filter @ticketing/event test`                                                                                                                      | 14 suite, 122 test pass                                                                                                                   |
| `... event exec jest --config jest.int.config.js test/integration/banner-storage`                                                                          | 7/7 pass (gồm ca URL presigned dùng host công khai và PUT thành công vào fake S3)                                                         |
| `pnpm --filter @ticketing/identity lint` / `typecheck`                                                                                                     | sạch                                                                                                                                      |
| `pnpm --filter @ticketing/identity test`                                                                                                                   | 4 suite, 26 test pass                                                                                                                     |
| `pnpm --filter @ticketing/ticket lint` / `typecheck`                                                                                                       | sạch                                                                                                                                      |
| `pnpm --filter @ticketing/ticket test`                                                                                                                     | 8 suite, 36 test pass                                                                                                                     |
| `pnpm format:check`                                                                                                                                        | pass                                                                                                                                      |
| Live: `BannerStorage` (build từ nhánh này) với `MINIO_ENDPOINT=http://minio:9000`, `MINIO_PUBLIC_ENDPOINT=http://localhost:9000` trên MinIO thật của stack | URL ký có origin `http://localhost:9000`; PUT bằng `fetch` → **200**, object xuất hiện trong `event-banners/staging/` (đã xóa object thử) |

## Chưa kiểm chứng

- Chưa chạy `test:int` của identity/ticket (cần Testcontainers/Docker pull) và chưa chạy `pnpm build` toàn repo.
- Chưa recreate container event/identity đang chạy của stack local: chúng mount mã từ checkout chính `D:\project\VENTIX`, nên chỉ có hiệu lực sau khi PR này merge và checkout đó cập nhật.
- Chưa chạy lại `make verify`.

## Tự review

- Concurrency/idempotency: không đổi logic ghi. Outbox/Inbox: không chạm.
- Bảo mật: không log secret; `MINIO_PUBLIC_ENDPOINT` chỉ dùng để ký URL, không đổi quyền bucket.
- Cấu hình: biến mới đã vào `.env.example` + env schema.

## Giả định

- Chủ dự án đã cho phép sửa các điểm trước đây cần Tuấn quyết (theo mô tả giao việc).
