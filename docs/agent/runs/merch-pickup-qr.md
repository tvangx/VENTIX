# Nhận merch bằng QR, biên nhận qua email, quầy merch trong app nhân viên

- **Ngày:** 2026-12-13 · **Nhánh:** `feat/merch-pickup-qr` (tách từ `fix/web-ui-feedback-round2`, PR #267)
- **Trạng thái:** Hoàn thành
- **Thay đổi hợp đồng:** Kafka không đổi. OpenAPI của merch thêm 3 đường dẫn và khai báo đúng kiểu số cho `limit`
- **Thư viện mới:** không (`jsqr` 1.4.0 chuyển từ `staff-pwa` sang `web` vì camera dùng chung)

## Đã làm

- **merch:** mã nhận hàng theo đơn (ADR-0038), `GET /v1/pickups`, `POST /v1/pickup-desk/lookup` và `/hand-over`.
- **notification:** email "Thanh toán thành công" kèm các món, tiền vé, tiền merch, tổng tiền.
- **web, khách:** mục "Merch cần nhận" trong "Vé của tôi"; cùng mã đó ở trang đơn hàng sau khi thanh toán.
- **web, ban tổ chức:** mục "Phát hàng" ở trang Merch, quét camera hoặc gõ mã.
- **staff-pwa:** đăng nhập xong chọn "Soát vé" hoặc "Phát merch". App vẫn chỉ chạy dữ liệu mock.

## Kiểm chứng

| Phần         | Kết quả                                             |
| ------------ | --------------------------------------------------- |
| merch        | unit 15/15, integration 46/46, concurrency 5/5      |
| notification | unit 4/4, integration 20/20                         |
| web          | 484/484                                             |
| staff-pwa    | 22/22                                               |
| Toàn repo    | `pnpm build` 17/17; lint và typecheck 0 lỗi ở 4 gói |

Chạy thật trên Docker local: mua 1 vé + 3 món merch qua Kong với cổng MOCK, mã nhận hàng có sau khoảng 0,6 giây, email nhận được trong Mailpit, nhân viên chưa được phân công bị trả `EVENT_NOT_ASSIGNED`. Hai migration chạy được trên DB dev, schema không lệch.

**Chưa kiểm chứng:**

- Phát hàng thành công trên Docker thật (không có tài khoản ban tổ chức của sự kiện đó); phần này mới chạy bằng integration test và bản mock.
- Quét bằng camera thật và app trên máy Android.

## Việc cần Tuấn làm

Thêm biến môi trường vào `docker-compose.dev-apps.yml` và `docker-compose.apps.yml` (thuộc `infra/`, chưa sửa):

```yaml
merch:
  TICKET_INTERNAL_URL: http://ticket:3005
notification:
  EVENT_INTERNAL_URL: http://event:3002
  MERCH_INTERNAL_URL: http://merch:3007
```

Thiếu các biến này thì trong Docker nhân viên phát merch bị lỗi 503, và email ghi tên chung "Vé", "Merch". Ban tổ chức phát hàng không bị ảnh hưởng.

Nhờ xem ADR-0038.
