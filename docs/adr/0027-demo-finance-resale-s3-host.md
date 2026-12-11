# ADR-0027: Stack demo thêm finance/resale và host S3 riêng cho upload trình duyệt

- **Trạng thái:** Đã chấp nhận (chủ dự án ủy quyền tự quyết các điểm trước đây cần duyệt)
- **Ngày:** 2026-12-11
- **Liên quan:** ADR-0003 (Kong), ADR-0008 (deploy), ADR-0018 (Cloudflare Tunnel), ADR-0019, ADR-0022 (finance payout), `docs/ops/demo-deploy.md`.

## Bối cảnh

- Overlay demo (`docker-compose.apps.yml` + `kong.demo.yml`) chỉ có 7 service nghiệp vụ; thiếu `resale` và `finance`, nên web gọi `/api/resale`, `/api/finance` nhận 502/404 và không thể thử đối soát, quyết toán, tài khoản nhận tiền.
- `finance` ở `NODE_ENV=production` thoát khi khởi động nếu thiếu `FINANCE_BANK_ENCRYPTION_KEYS`/`FINANCE_BANK_ACTIVE_KEY_ID`.
- `identity` thiếu `MINIO_*` nên organizer nộp giấy phép bị 503 `STORAGE_NOT_CONFIGURED`.
- Presigned URL do event/merch ký theo `MINIO_ENDPOINT` (`http://minio:9000`); trình duyệt không PUT được vì MinIO không mở ra ngoài.

## Quyết định

1. Thêm `resale`, `finance` và job `*-migrate` vào overlay; thêm hai service vào `app-entrypoint.cjs`, `demo.sh`, `package-demo.ps1`. Kong demo thêm `/api/resale`, `/api/finance` (cùng plugin công khai: giới hạn body 2 MB, rate-limit, chặn `/internal` và `/metrics`). Khóa finance là biến **bắt buộc** (`:?`) trong env demo, có mẫu ở `demo.env.example`.
2. Thêm host S3 riêng (`s3.ventixxx.dpdns.org`) trên Kong, service `minio-s3`, các route chỉ có host + method + prefix cần thiết, `preserve_host: true`, `strip_path: false` (SigV4 ký cả Host và path nên không dùng prefix `/assets/...` cho PUT). Mở: `PUT` vào `event-banners|merch-images/staging/` (giới hạn body 10 MB); `GET/HEAD` `.../public/`; `GET` `organizer-docs/` (bucket private, chỉ presigned GET 60 giây của admin). Mọi đường còn lại trên host này trả 404, console 9001 không có route.
3. Event, identity, merch nhận `MINIO_PUBLIC_ENDPOINT` (mặc định host S3 trên, ghi đè qua env); phần đọc/ghi phía server vẫn dùng `MINIO_ENDPOINT` nội bộ.
4. `demo.sh upgrade` tạo ba bucket idempotent bằng công cụ `setup-storage-cli` của event (không thêm image `mc`). `organizer-docs` vẫn private vì policy chỉ mở `public/*`.
5. `docker-compose.prod.yml`/`kong.prod.yml` giữ nguyên: chúng là lớp hạ tầng T-207 (Kong chỉ trả health); service nghiệp vụ, kể cả finance, vào qua overlay demo như các service khác.
6. `ai-service` chưa vào overlay: cần image, `postgres-ai` có pgvector và khóa LLM; ghi là việc theo sau.

## Đã kiểm chứng

Chạy Kong 3.8 + MinIO cục bộ (mạng Docker tách biệt, đã dọn): presigned PUT ký cho host S3 đi qua Kong thành công (200) và chỉ khi giữ Host; PUT vào `public/`, GET bucket khác, list bucket, DELETE, console đều 404; GET `organizer-docs` có chữ ký 200, không chữ ký 403; body 20 MB trả 413; không bị trùng header CORS.

## Hệ quả

- Người triển khai phải thêm public hostname S3 vào tunnel Cloudflare (không có DNS/cert ở local). Nếu đổi host phải đổi đồng thời `MINIO_PUBLIC_ENDPOINT` và `hosts` trong `kong.demo.yml`; `demo-config.test.cjs` kiểm hai bên khớp.
- Presigned URL là bearer: chữ ký giới hạn từng object và thời gian (TTL do event/identity đặt). Mở host S3 không thêm quyền ngoài chữ ký; Kong chỉ là lớp thu hẹp thêm.
- Mất khóa `FINANCE_BANK_ENCRYPTION_KEYS` là mất khả năng giải mã tài khoản ngân hàng đã lưu: phải giữ ổn định và sao lưu như khóa vé.
