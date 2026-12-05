# Run report — merch: presigned URL dùng địa chỉ MinIO công khai

- **Ngày:** 2026-12-04 · **Agent/IDE:** Claude Code · **Nhánh:** `fix/merch-minio-public-endpoint` · **PR:** xem mô tả PR
- **Trạng thái:** Hoàn thành
- Việc phát sinh từ lỗi presigned URL trỏ `minio:9000` đã sửa cho event/identity ở nhánh `claude/minio-event-banner-upload-44eeac` (chưa merge lúc làm). Không có ID task riêng; thuộc nhóm S-605 (upload ảnh).

## 1. Kiểm tra điều kiện

- Không có phụ thuộc. `services/merch` thuộc `@RaynNg` theo CODEOWNERS; việc sửa theo yêu cầu trực tiếp của người giao, **cần RaynNg review**.
- Không đổi hợp đồng, OpenAPI, schema DB.

## 2. Kế hoạch

- Sửa: `env.schema.ts`, `.env.example`, `image.storage.ts`, README merch, `docker-compose.dev-apps.yml`, `docker-compose.yml` (minio-init).
- Test: thêm ca "split endpoint" vào `product-image.int-spec.ts`.
- Rủi ro: `docker-compose.yml` và `dev-apps.yml` cũng bị nhánh minio-event-banner-upload sửa (cùng dòng `mc mb ...`, các service khác) → có thể conflict nhẹ khi merge, cách giải quyết là giữ cả hai.

## 3. Đã làm

- `MINIO_PUBLIC_ENDPOINT` (URL, tùy chọn) trong env schema và `.env.example`; đặt tên giống event/identity.
- `ImageStorage` có thêm client `signer` (endpoint `MINIO_PUBLIC_ENDPOINT ?? MINIO_ENDPOINT`), chỉ dùng cho `presignUpload`. Mọi lời gọi phía server (inspect/read/putPublic/remove) vẫn qua `MINIO_ENDPOINT`.
- Compose dev-apps: merch có `MINIO_ENDPOINT=http://minio:9000`, `MINIO_PUBLIC_ENDPOINT=http://localhost:9000`, `MINIO_BUCKET=merch-images`, khóa như event, `PUBLIC_ASSET_BASE_URL=http://localhost:9000/merch-images`, và `depends_on minio-init` (bucket phải có trước khi presign).
- Prefix công khai của merch là `public/` (`public/products/<id>/<uuid>.webp` + `_thumb.webp`; `staging/` không công khai). `minio-init` thêm `mc anonymous set download local/merch-images/public`.

## 4. Quyết định

| Quyết định                                   | Lý do                                            | Tác động                                    |
| -------------------------------------------- | ------------------------------------------------ | ------------------------------------------- |
| Policy chỉ cho prefix `public/`              | `staging/` chưa kiểm định không được đọc ẩn danh | Khớp `publicAssetUrl` (chỉ khóa `public/`)  |
| Thêm `minio-init` vào `depends_on` của merch | Bucket `merch-images` do minio-init tạo          | merch khởi động sau minio-init như identity |

## 5. Kiểm chứng (đã chạy thật)

| Lệnh                                                    | Kết quả                                  |
| ------------------------------------------------------- | ---------------------------------------- |
| `turbo run build lint typecheck test --filter=merch...` | 20/20 task thành công; merch unit 7 pass |
| `pnpm --filter @ticketing/merch test:int`               | 7 suite, 36 test pass (gồm ca mới)       |
| `pnpm --filter @ticketing/merch test:conc`              | 2 suite, 3 test pass                     |
| `pnpm format:check`                                     | pass                                     |
| `docker compose ... config` (base + dev-apps)           | hợp lệ                                   |

**Chưa kiểm chứng:** chưa chạy `make up` để thử PUT thật từ trình duyệt vào MinIO và tải ảnh ẩn danh (policy `mc anonymous`); cần Tuấn chạy lại `minio-init` (`docker compose up minio-init`) trên stack đang chạy, vì bucket đã tồn tại thì policy mới chưa được áp.

## 6. Tự review

- [x] Concurrency/idempotency không đổi · [x] Bảo mật: chỉ `public/` ẩn danh, khóa không log · [x] Env + `.env.example` · [x] Không `any`/`console.log` mới (một `!` non-null trên `signer` sau `configured()`, cùng mẫu với nhánh event)

## 7. Tài liệu

README merch, `.env.example`. OpenAPI không đổi.

## 8. Hợp đồng / thư viện

Không / không.

## 9. Việc cần Tuấn làm

- Review của RaynNg (chủ `services/merch`); chạy lại `minio-init` để áp policy; thử upload ảnh sản phẩm từ web.

## 10. Lần chạy 2 — merge `main` (conflict)

- Merge `main` (3dc334e). `dev-apps.yml`: giữ cả `MERCH_WORKERS_ENABLED` (#137) và biến MinIO của PR này. `docker-compose.yml`: giữ policy event-banners (#105) và đổi policy merch từ `mc anonymous set download` sang `set-json` chỉ `s3:GetObject` trên `merch-images/public/*`, cùng mức quyền với #105 (thay cho mô tả ở mục 3).
- Sau đó merge tiếp `main` (2c960b4), không conflict.
- Kiểm chứng sau merge (chạy thật): turbo build/lint/typecheck/test merch 20/20; merch `test:int` 36/36; `format:check` pass; `docker compose config` hợp lệ. MinIO thật (stack tạm riêng): đọc ẩn danh `merch-images/public/x` → 200, `staging/x` → 403, list bucket → 403.
- `node --test infra/deploy/demo-config.test.cjs infra/deploy/deploy.test.cjs infra/obs/config.test.cjs`: 17 pass, 1 fail (`infra/obs/config.test.cjs`, "prod+tunnel+apps base config valid without observability"); lỗi tương tự trên bản sạch của `origin/main`, ngoài phạm vi PR.
- Chưa chạy lại `test:conc` sau merge.
