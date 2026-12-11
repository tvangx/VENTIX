# Run report — event: banner_url/thumbnail_url cho admin/organizer, validate banner_key, timeout confirm

- **Nhánh:** `feat/event-banner-urls-validation` · **PR:** xem mô tả PR · **Trạng thái:** Hoàn thành
- Việc phát sinh từ review end-to-end (không có ID task). Chủ dự án cho phép CONTRACT CHANGE additive. `services/event` không thuộc vùng Tuấn nhưng được giao trực tiếp.

## Kế hoạch

- `organizer.responses.ts`: `EventResponse` thêm `banner_url`, `thumbnail_url`; `eventResponse(row, assetBaseUrl)` dùng `publicAssetUrl`/`thumbnailKeyFor` sẵn có. Catalog công khai truyền `undefined` (URL vẫn tính sau cache như cũ).
- `banner-file.ts`: thêm `isBannerKeyOf(eventId, key)`; `organizer.service.ts`: PATCH chỉ nhận `null`, khóa hiện tại (echo) hoặc khóa của chính sự kiện; POST không nhận `banner_key` khác null; lỗi 422 `INVALID_BANNER_KEY`.
- `banner.service.ts`: confirm dùng timeout 60000 ms.
- `import-banners(-cli).ts`: in nguyên nhân, URL ảnh lỗi, che bí mật.
- Rủi ro: URL nằm trong bản ghi idempotency (replay trả URL lúc ghi), chấp nhận được.

## Đã làm

1. `banner_url`/`thumbnail_url` (nullable, bắt buộc có trong schema) cho mọi endpoint trả sự kiện: organizer list/get/create/update, admin pending/review/decide, submit/publish/cancel. Hai DTO catalog dùng trường kế thừa (không khai báo trùng).
2. Validate `banner_key` như trên. Kiểm tra trong transaction của `writes.run`.
3. Timeout confirm 60 s (hằng `CONFIRM_TRANSACTION_TIMEOUT_MS`), giữ xử lý ảnh trong transaction để không phá bảo đảm idempotency/đồng thời (xem `banner-confirm.conc-spec.ts`).
4. CLI: in `Name: message` (che mật khẩu URL kết nối và khóa MinIO), lỗi từng ảnh kèm URL, mã thoát 1 (lỗi chung) / 2 (có ảnh lỗi).
5. `max_bytes` = `UPLOAD_MAX_BYTES`: unit test đã có (`banner.service.spec.ts`), bổ sung int test.

## Kiểm chứng (đã chạy thật, Node v26, `NODE_OPTIONS=--no-experimental-webstorage`)

- `lint` → sạch; `typecheck` → sạch
- `test` → 15 suite, 126 test pass
- `test:int` → 15 suite; 14 pass ngay, `import-venues` timeout 120 s trong lần chạy đầy đủ (máy treo, cảnh báo đồng hồ âm) nhưng pass khi chạy riêng (1/1). File này không bị đổi.
- `test:conc` → 3 suite, 6 test pass
- `openapi:export` + `gen:api` (web) → đã cập nhật `openapi.json`, `event.d.ts`. `ai.d.ts` tự đổi do lệch nguồn khác, đã hoàn tác (ngoài phạm vi).

## Tự review

- [x] Concurrency/idempotency giữ nguyên (cùng transaction + khóa advisory).
- [x] Không log bí mật; [x] không đổi env; [x] không thư viện mới.

## Giả định

- POST tạo sự kiện với `banner_key` khác null bị 422 (chưa có event id nên không thể hợp lệ).
- Khóa seed hiện có vẫn được gửi lại nguyên văn qua PATCH (echo), nhưng không gán mới được.
