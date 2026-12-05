# Run report — Issue #106 phần 3, event-service: ảnh sơ đồ địa điểm làm nền

- **Ngày:** 2026-12-05 · **Agent/IDE:** Claude Code · **Nhánh:** `feat/event-i106-seat-map-background` · **PR:** [#171](https://github.com/tvangx/VENTIX/pull/171)
- **Trạng thái:** Hoàn thành một phần (event-service xong; thiếu bảng `image_uploads` và job dọn vì chúng chưa tồn tại, xem mục 4; web thuộc Vũ)

## 1. Kiểm tra điều kiện (Bước 0)

- Issue [#106](https://github.com/tvangx/VENTIX/issues/106), comment cuối của Tuấn ngày 2026-12-05 duyệt `background` và endpoint upload, chốt chính sách lưu trữ (cùng bucket `event-banners`, `staging/` → `public/seat-maps/{eventId}/…`, `UPLOAD_MAX_BYTES`, cạnh dài 4096 px, không thumbnail, xóa object cũ sau commit). Giai đoạn 2 (AI, #116) **không làm**.
- Phụ thuộc: #113 (placement) đã merge, S-605 (#103) đã merge. Vùng `services/event` là của Sơn (người giao việc).
- **Lệch giữa yêu cầu và mã thật:** yêu cầu nói "tái dùng bảng `image_uploads` và job dọn staging/EXPIRED của S-605". Mã S-605 đã merge **không có** bảng đó và không có job: run report S-201b mục 4 ghi rõ upload là stateless (`upload_id` ↔ object staging), "cần bảng + job để đúng spec" là việc theo sau chưa làm. Đã dùng đúng cơ chế đang chạy (xem mục 4).
- Giả định: (a) seat map là phiên bản bất biến nên "ghi layout mới" là `POST …/seat-maps`; confirm ảnh không ghi dữ liệu nghiệp vụ; (b) `background_url` đặt trong đối tượng seat map (`seat_map.background_url` ở catalog detail).

## 2. Kế hoạch (viết trước khi code)

- Tạo: `modules/seat-map-image/*` (controller, service, dto, key helpers, xử lý sharp), `banners/staged-image.ts` (tách kiểm tra staging dùng chung), test unit/int/conc.
- Sửa: `seat-map.layout.ts` (trường `background`), `organizer.service/repository/responses/dto`, `event-lifecycle.service`, `public-catalog.service`, `banner.storage` (`exists`, `tryRemove`), OpenAPI, README, `event.d.ts`.
- Rủi ro: không đổi schema DB (layout là JSON) nên không có migration; không đổi `event-contracts`; chạm `apps/web` chỉ ở file sinh.

## 3. Đã làm

- `POST /v1/organizer/events/{eventId}/seat-map-image/presign|confirm`: presign → PUT → confirm, magic bytes, sharp → một ảnh WebP (cạnh dài ≤ 4096, không thumbnail), staging → `public/seat-maps/{eventId}/{uuid}.webp`. Tenant + `checkEditable` như banner; `Idempotency-Key`; dùng chung `UPLOAD_MAX_BYTES`.
- Confirm song song cho cùng `upload_id` với Idempotency-Key khác nhau được nối tiếp bằng `pg_advisory_xact_lock`: đúng 1 lượt thắng, còn lại `404 UPLOAD_NOT_FOUND`, không object mồ côi. Bỏ khóa thì test conc đỏ (đã thử).
- Layout thêm `background { image_key, x, y, width, height, opacity }` theo `canvas` (cần canvas, nằm trong canvas, width/height > 0, opacity 0–1, `strict`); lỗi `400 INVALID_BACKGROUND`. `image_key` phải là khóa của **đúng sự kiện** (chặn trỏ/xóa ảnh của sự kiện hay tenant khác) và object phải còn tồn tại. Layout cũ không đổi.
- Thay/xóa nền: sau khi transaction ghi seat map mới commit, xóa object `public/` của nền ở phiên bản ngay trước nếu khác khóa mới; xóa lỗi chỉ `warn`; replay Idempotency-Key không xóa lại; tạo layout lỗi thì không xóa.
- `background_url` (dựng từ `PUBLIC_ASSET_BASE_URL` như `banner_url`) trong phản hồi seat map của Organizer, admin review và catalog detail (tính sau cache).
- OpenAPI (`openapi:export`), `event.d.ts` (`gen:api`), README event cập nhật. Không có `docs/api/event.yaml`.

## 4. Quyết định và lệch so với spec

| Quyết định                                                                                       | Lý do                                                                                                               | Tác động                                                                                                                                                               |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Không** tạo bảng `image_uploads` và job dọn; dùng cơ chế stateless như banner S-605 (đã merge) | Bảng/job không tồn tại trong main; thêm cho cả banner là mở rộng ngoài phạm vi và đổi hành vi S-605. Cần Tuấn quyết | Ảnh đã confirm mà không gắn vào layout và object staging không được confirm vẫn nằm lại kho (giống banner). Không có `UPLOAD_EXPIRED` (hết hạn trả `UPLOAD_NOT_FOUND`) |
| `background_url` khai báo **tùy chọn** (nullable) trong OpenAPI dù server luôn trả               | Khai báo bắt buộc làm hỏng typecheck mock/test của web (4 file của Vũ)                                              | Additive thật sự; Vũ có thể siết lại sau                                                                                                                               |
| Confirm không ghi DB nghiệp vụ, không phát Outbox                                                | Không có thay đổi hợp đồng Kafka; ảnh chỉ gắn vào sơ đồ khi `POST seat-maps` (đã transaction)                       | Chỉ ghi `idempotency_keys` (cùng transaction với khóa advisory)                                                                                                        |
| Xóa nền cũ chỉ ở phiên bản ngay trước                                                            | Theo yêu cầu "xóa object cũ sau khi layout mới commit"                                                              | Các phiên bản seat map cũ vẫn giữ `image_key` đã xóa → GET phiên bản cũ có `background_url` trỏ tới ảnh không còn                                                      |
| Tách `verifyStagedImage` khỏi `BannerService`                                                    | Dùng chung, không nhân đôi logic bảo mật                                                                            | Hành vi banner giữ nguyên (test banner cũ vẫn xanh)                                                                                                                    |

## 5. Kiểm chứng (kết quả THẬT)

| Lệnh                                                        | Kết quả                                                                          |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `pnpm --filter @ticketing/event lint`                       | pass (0 lỗi)                                                                     |
| `pnpm --filter @ticketing/event typecheck`                  | pass                                                                             |
| `pnpm --filter @ticketing/event test`                       | pass: 14 suite, 122 test                                                         |
| `pnpm --filter @ticketing/event test:int`                   | pass: 15 suite, 109 test (Testcontainers Postgres thật; S3 giả trong tiến trình) |
| `pnpm --filter @ticketing/event test:conc`                  | pass: 3 suite, 6 test                                                            |
| `pnpm --filter @ticketing/web gen:api:check` và `typecheck` | pass                                                                             |
| `pnpm format:check`                                         | pass                                                                             |
| `pnpm build`                                                | pass (16 task)                                                                   |

**Chưa kiểm chứng:** MinIO thật (test dùng S3 giả như banner; chưa chạy `make up`/`make verify`); `docker build` (môi trường không ra mạng); test web (`apps/web` không đổi ngoài file sinh); lint/test các package khác.

## 6. Tự review (Bước 5)

- [x] Concurrency/atomic: khóa advisory theo upload; test conc 50 song song xác định
- [x] Idempotency: replay cùng key trả bản ghi cũ, không ghi/xóa lại
- [x] Outbox/Inbox: không áp dụng (không có sự kiện mới)
- [x] Bảo mật/PII: tenant kiểm trước khi hỏi kho; khóa buộc theo eventId; magic bytes + sharp; không log token
- [x] Env: không biến mới
- [x] Log: `warn` có `event_id`, `image_key` khi xóa lỗi (không PII)
- [x] Không còn `any`/`console.log`/TODO thiếu ID

## 7. Tài liệu đã cập nhật

OpenAPI (`services/event/openapi.json`) · README event · `apps/web/src/lib/api/generated/event.d.ts` (file sinh) · run report này. Không có ERD/ADR/`docs/api/event.yaml`; không đổi `STATUS.md` (issue không có dòng task).

## 8. Thay đổi hợp đồng / thư viện mới

- **CONTRACT CHANGE (additive, Tuấn đã duyệt 2026-12-05):** `layout.background`; 2 endpoint `seat-map-image/presign|confirm`; `background_url` (tùy chọn) trong `SeatMapResponse`; mã lỗi mới `INVALID_BACKGROUND`. Không đổi sự kiện Kafka, mã ghế, DB.
- Thư viện mới: không.

## 9. Việc cần người khác làm / rủi ro / việc theo sau

- **Tuấn:** quyết định có làm bảng `image_uploads` + job dọn (đúng spec S-605 mục 5) cho cả banner và sơ đồ hay chấp nhận hiện trạng; chạy `make verify` với MinIO thật.
- **Vũ (web):** lưu nền thay vì chỉ giữ trong trình duyệt: gọi presign → PUT → confirm, gắn `layout.background` (cùng `canvas`) khi tạo seat map, hiển thị bằng `seat_map.background_url`, xử lý `INVALID_BACKGROUND`, `UPLOAD_NOT_FOUND`, `IMAGE_TOO_LARGE`, `INVALID_IMAGE_*`; siết `background_url` thành bắt buộc nếu muốn.
- Việc theo sau: ảnh nền của phiên bản seat map cũ bị xóa khi thay nền (xem mục 4).
