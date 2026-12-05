# Bí mật và xoay khóa (T-503)

## Nạp bí mật bằng `*_FILE`

`loadEnv` (`packages/common/src/env.ts`) đọc `X_FILE=/đường/dẫn` thành `X`, nên container prod có thể dùng
Docker secret (`/run/secrets/<tên>`) thay vì biến môi trường lộ qua `docker inspect`.

- Đặt cả `X` và `X_FILE` là lỗi cấu hình (từ chối khởi động); thông báo chỉ nêu tên biến.
- Cắt đúng một dấu xuống dòng ở cuối file.
- Khóa mà schema tự khai báo kết thúc bằng `_FILE` (ví dụ `SEED_SEATS_FILE`) vẫn là đường dẫn bình thường.
- Test: `packages/common/test/common.spec.ts` (nhóm "loadEnv \*\_FILE secrets").

Mẫu cho một service trong `docker-compose.prod.yml` (khi kích hoạt service, xem khối comment ở cuối file đó):

```yaml
services:
  booking:
    environment:
      DATABASE_URL_FILE: /run/secrets/booking_database_url
      INTERNAL_API_KEY_FILE: /run/secrets/internal_api_key
    secrets: [booking_database_url, internal_api_key]
secrets:
  booking_database_url: { file: /etc/ticketing/secrets/booking_database_url }
  internal_api_key: { file: /etc/ticketing/secrets/internal_api_key }
```

File secret trên VPS: `chmod 600`, chủ sở hữu root (hoặc user chạy compose), không nằm trong repo.
**Chưa áp dụng cho các container hạ tầng hiện có** (xem hardening-checklist, mục Bí mật).

## Xoay `INTERNAL_API_KEY` không gián đoạn

Chỉ làm được nếu service chấp nhận đồng thời khóa cũ và mới. Hiện chưa có hỗ trợ hai khóa (xem checklist),
nên quy trình dưới đây là **đề xuất**:

1. Sinh khóa mới. Cho các service **nhận** chấp nhận cả hai khóa (`INTERNAL_API_KEY` và khóa mới).
2. Triển khai các service nhận trước, sau đó đổi khóa ở các service **gọi**.
3. Khi không còn request dùng khóa cũ (kiểm tra log 401 nội bộ bằng 0), bỏ khóa cũ khỏi service nhận.

## Xoay khóa JWT không gián đoạn

Service xác thực qua `AUTH_JWKS_URI` (cache và làm mới khi gặp `kid` lạ, xem ADR-0004), nên xoay được không gián đoạn:

1. Identity publish JWKS có **cả khóa cũ và khóa mới** (khóa mới có `kid` mới).
2. Chờ qua thời gian cache JWKS của các service.
3. Identity chuyển sang ký bằng khóa mới.
4. Sau khi token cuối cùng ký bằng khóa cũ hết hạn (TTL access token + dung sai), gỡ khóa cũ khỏi JWKS.

`AUTH_PUBLIC_KEY_PEM` chỉ dùng cho dev/test, không dùng cho prod nên không cần quy trình này.
Chưa diễn tập quy trình này trên môi trường thật.
