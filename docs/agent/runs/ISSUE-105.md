# Run report — Issue #105 bucket event-banners đọc công khai (prefix `public/`)

- **Ngày:** 2026-12-05 · **Agent/IDE:** Claude Code · **Nhánh:** `chore/infra-i105-banner-public-policy` · **PR:** chưa mở
- **Trạng thái:** Hoàn thành một phần (policy + CORS đã kiểm chứng với MinIO thật; còn mục sharp/prod ngoài phạm vi lượt này)

## 1. Kiểm tra điều kiện (Bước 0)

- Issue [#105](https://github.com/tvangx/VENTIX/issues/105) và comment: giữ phương án A + A, CONTRACT CHANGE (additive) đã được chấp thuận; phần policy/CORS/env thuộc task hạ tầng của Tuấn. Issue giữ mở đến khi có bằng chứng MinIO thật.
- Giả định: bản dev dùng URL trực tiếp MinIO (`PUBLIC_ASSET_BASE_URL=http://localhost:9000/event-banners`, phương án A).

## 2. Kế hoạch

- Sửa `infra/compose/docker-compose.yml` (`minio-init`): đặt policy đọc ẩn danh chỉ `event-banners/public/*`.
- Kiểm chứng bằng MinIO + mc thật; kiểm CORS preflight cho presigned PUT.
- Rủi ro: tag image `latest-dev` (Chainguard) đổi hành vi `mc anonymous`; đã pull và chạy thật.

## 3. Đã làm

- `minio-init`: sau `mc mb`, chạy `mc anonymous set-json` với policy giống `publicReadPolicy()` của `services/event/src/tools/setup-storage.ts` (chỉ `s3:GetObject`, Resource `arn:aws:s3:::event-banners/public/*`). Chọn `set-json` thay `mc anonymous set download .../public` vì lệnh sau sinh Resource `public*` (rộng hơn, khớp cả `publicity/...`). Idempotent (chạy lại 2 lần đều OK).
- Bản dev **cần** policy này: `make up` chỉ chạy `minio-init`; policy trước đây chỉ có khi chạy `make seed-real` (setup-storage-cli) hoặc qua Kong ở bản demo. Không đổi gì ở bản demo (Kong `/assets/event-banners/public` vẫn hoạt động, policy thêm vào không ảnh hưởng).

## 4. Quyết định

| Quyết định                                  | Lý do                                                   | Tác động                                                                              |
| ------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `set-json` thay `anonymous set download`    | Resource chính xác `public/*`, trùng policy app         | Hai nơi (compose và `setup-storage.ts`) cùng một policy; phải sửa cả hai nếu đổi      |
| Không thêm cấu hình CORS                    | MinIO dev mặc định phản hồi CORS cho mọi origin (đã đo) | Staging/prod: đặt `MINIO_API_CORS_ALLOW_ORIGIN` hoặc CORS ở CDN/proxy, ngoài repo này |
| Không đụng `docker-compose.prod.yml`/secret | Cần quyết định staging/prod (CDN hay MinIO công khai)   | Việc theo sau                                                                         |

## 5. Kiểm chứng (MinIO thật, `cgr.dev/chainguard/minio:latest` + `minio-client:latest-dev`, compose project riêng, đã `down -v`)

| Kiểm tra                                                        | Kết quả                                                                                  |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `docker pull` minio-client:latest-dev, minio:latest             | OK                                                                                       |
| `docker compose config`                                         | OK                                                                                       |
| `minio-init` log                                                | "Access permission for `local/event-banners` is set", chạy lại lần 2 cũng OK             |
| GET ẩn danh `event-banners/public/x.txt`                        | 200                                                                                      |
| GET ẩn danh `event-banners/staging/x.txt`                       | 403                                                                                      |
| GET ẩn danh `organizer-docs/public/x.txt`, `merch-images/x.txt` | 403, 403                                                                                 |
| List ẩn danh `event-banners/`                                   | 403                                                                                      |
| PUT ẩn danh `event-banners/public/y.txt`                        | 403                                                                                      |
| OPTIONS preflight (Origin localhost:3000, PUT, content-type)    | 204, `Allow-Methods: PUT`, `Allow-Headers: content-type`, `Allow-Origin` phản hồi origin |
| GET kèm Origin                                                  | 200 + `Access-Control-Allow-Origin`                                                      |

**Chưa kiểm chứng:** `make up && make verify` toàn stack; presigned PUT thật từ trình duyệt/service event; `sharp` trong image service; bản prod/staging; lint/test code (không đổi code TS). `pnpm format:check` chưa chạy (xem báo cáo).

## 6. Tự review

- [x] Bảo mật: chỉ GetObject trên `public/*`; staging, organizer-docs, merch-images, list, ghi đều 403. [x] Idempotent. [x] Không secret. Các mục khác không áp dụng (không đổi code/env).

## 7. Tài liệu

Run report này. Không đổi OpenAPI/ADR/STATUS (issue hạ tầng, không có dòng T- trong STATUS).

## 8. Thay đổi hợp đồng / thư viện mới

- Hợp đồng: không (CONTRACT CHANGE S-605 đã được chấp thuận ở issue/PR #103, không đổi thêm). Thư viện/image mới: không (vẫn `MINIO_MC_IMAGE` hiện có).

## 9. Việc cần Tuấn làm / rủi ro

- Chạy `make up && make verify` trên máy dev; staging/prod: chọn MinIO công khai hay CDN/Kong, đặt `PUBLIC_ASSET_BASE_URL`, CORS, `docker-compose.prod.yml` truyền `MINIO_*`/`UPLOAD_*`.
- Kiểm `sharp` trên CI + image `services/event`; quyết định A (giữ) hay B (Kong). `merch-images` cũng dùng URL MinIO trực tiếp nhưng đang private: cần task riêng nếu muốn công khai.

## 10. Lần chạy 2 — kiểm chứng MinIO thật và chốt các mục còn lại (2026-12-05)

Kiểm chứng (dockerd trong container, `docker compose -f infra/compose/docker-compose.yml up minio minio-init`, image theo `.env.example`):

| Kiểm tra                                                                                                                                                        | Kết quả                                                                                                                         |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Log `minio-init`                                                                                                                                                | 3 bucket tạo xong; `Access permission for local/event-banners is set`                                                           |
| GET ẩn danh `event-banners/public/a.txt`                                                                                                                        | 200                                                                                                                             |
| GET ẩn danh `event-banners/staging/a.txt`, list `event-banners/`                                                                                                | 403, 403                                                                                                                        |
| GET ẩn danh `merch-images/public/a.txt`, `organizer-docs/a.txt`                                                                                                 | 403, 403 (merch xử lý ở #137)                                                                                                   |
| PUT ẩn danh `event-banners/public/x.txt`                                                                                                                        | 403                                                                                                                             |
| Preflight `OPTIONS` PUT từ `Origin: http://localhost:5173`, header `content-type`                                                                               | 204, `Access-Control-Allow-Origin/Methods/Headers` đúng → CORS mặc định của MinIO đủ cho presigned PUT, không cần cấu hình thêm |
| `sharp` trong image runtime: `pnpm --filter @ticketing/event deploy --prod` chạy trong `node:20.19.5-bookworm-slim` (cùng digest với `infra/deploy/Dockerfile`) | `sharp 0.34.5`, libvips 8.17.3, mã hoá WebP OK                                                                                  |

Không `docker build` trọn `infra/deploy/Dockerfile` được vì build container không ra mạng qua proxy của môi trường; phần kiểm trên dùng đúng base image và layout `deploy --prod` của Dockerfile.

Quyết định (vùng của Tuấn, theo đề xuất):

- **A/B:** dev giữ **A** (URL MinIO trực tiếp, `PUBLIC_ASSET_BASE_URL=http://localhost:9000/event-banners`); demo dùng **B** (Kong `/assets/event-banners`, đã có từ T-209 cùng `setup-storage-cli`). Prod theo B khi làm T-601. Backend chỉ lưu `banner_key` nên không phải migrate.
- **`docker-compose.prod.yml`:** file hiện chỉ có hạ tầng, chưa có service app. Biến `MINIO_*`, `UPLOAD_*`, `PUBLIC_ASSET_BASE_URL` của `event` sẽ vào cùng lúc thêm service app ở T-505/T-601 (theo mẫu `docker-compose.apps.yml`).
- **CORS:** không cần cấu hình (xem bảng). Prod đi qua Kong nên CORS của Kong áp dụng cho GET; presigned PUT vẫn tới MinIO.
