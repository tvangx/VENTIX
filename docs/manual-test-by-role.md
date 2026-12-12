# Hướng dẫn thử tay theo role (dev/demo local)

> Tên màn hình bên dưới là mô tả theo chức năng và có thể lệch nhãn thực tế trên UI; đường API (`/api/...`) là chuẩn.

Mục đích: có đủ tài khoản và dữ liệu để thử từng role trên stack local (`make up`). **Chỉ dùng cho dev/demo local**, không chạy trên môi trường thật. Tài liệu không chứa mật khẩu: mật khẩu các tài khoản thử là giá trị `SEED_ROLES_PASSWORD` bạn tự đặt trong `.env` (không commit).

## 1. Chuẩn bị

1. Làm theo "Bắt đầu trong 10 phút" ở `README.md` (Node 20, `.env` có `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `TICKET_*`, `FINANCE_BANK_*`).
2. Thêm vào `.env`: `SEED_ROLES_PASSWORD=<tối thiểu 12 ký tự>`.
3. `pnpm build`, `make up`, `make verify`, `make seed` (tạo roles, ADMIN, sự kiện mẫu).
4. `make seed-roles`.

`make seed-roles` (script `scripts/seed-roles.mjs`) làm, theo thứ tự:

| Bước                                                                                                                             | Cách thực hiện                                                                                                                                                                                                                                                                        |
| -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Tạo 4 tài khoản `buyer@`, `organizer@`, `organizer-pending@`, `staff@` (miền `ventix.local`, đổi bằng `SEED_ROLES_EMAIL_DOMAIN`) | API identity thật (register/login)                                                                                                                                                                                                                                                    |
| Hồ sơ organizer: `organizer@` được ADMIN duyệt, `organizer-pending@` để PENDING                                                  | API identity thật (`/v1/organizer-applications`, tải giấy phép PNG mẫu rồi duyệt bằng tài khoản ADMIN từ `.env`; identity từ chối duyệt khi thiếu giấy phép)                                                                                                                          |
| Gán role STAFF cho `staff@` thuộc organizer đã duyệt                                                                             | **Đi tắt có chủ đích:** `INSERT INTO user_roles` trong `identity_db` qua `docker compose exec postgres psql` (identity không có API cấp STAFF). Nếu dùng project compose/override riêng, đặt `SEED_COMPOSE_ARGS`                                                                      |
| 2 sự kiện: một đang diễn ra, một đã kết thúc 24 giờ trước; buyer có đơn đã thanh toán ở cả hai (3 vé + 2 vé)                     | Phát `EventApproved` (envelope v2), `PaymentSucceeded` (`MOMO`, xem dưới) rồi `OrderConfirmed` lên Kafka đúng hợp đồng (như `verify-resale-flow`). Hai sự kiện này **chỉ có ở ticket/finance**, không có trong catalog của event-service nên không mua được và không hiện ở trang chủ |
| Cổng "Cổng chính" cho sự kiện đang diễn ra, gán staff, gán 3 vé của buyer vào cổng                                               | API ticket thật bằng token tenant của organizer                                                                                                                                                                                                                                       |

Script idempotent (ID cố định, chạy lại không tạo trùng), từ chối chạy khi `NODE_ENV=production` hoặc khi URL không phải localhost, không in mật khẩu. **Chưa tự động hóa:** banner thật (cần ảnh), tài khoản ngân hàng organizer (nhập bằng giao diện/API ở mục 4) và duyệt payout (thao tác của ADMIN).

Sau khi seed, `/admin/dlq` (Tin lỗi) có thể hiện 2 mục `booking-payment-saga` "Payment order not visible yet": đó là `PaymentSucceeded` của đơn seed (đơn không có trong `booking_db`), bỏ qua được; finance vẫn ghi doanh thu từ `OrderConfirmed`.

**Tiền của đơn seed nằm ở `PROVIDER_RECEIVABLE(MOMO)`** (1.400.000đ: 3 × 100.000 + 2 × 200.000). Đơn seed không đi qua cổng nào và hệ thống chưa tích hợp MoMo, nên trên dev `MOMO` là ngăn riêng cho tiền seed: báo cáo đối soát ở `/admin/money-flow` (chỉ xét `MOCK`) không bị lệch vì nó. Muốn có `PLATFORM_CASH` để chuyển khoản payout của sự kiện `[SEED]`, ADMIN ghi nhận đối soát với cổng `MOMO` (mục 6).

DB đã seed bằng bản script cũ giữ nguyên 1.400.000đ ở `MOCK`: ID đơn seed cố định, finance chỉ nhận cổng của mỗi payment một lần và sổ cái không sửa được, nên chạy lại script không đổi gì. Chỉ DB mới mới có số liệu sạch.

Nếu `make seed-roles` báo hết thời gian chờ vé: kiểm tra `TICKET_WORKERS_ENABLED=true`, `make logs s=ticket`, và Kafka (`make verify`).

## 2. BUYER (`buyer@…`)

1. Đăng nhập http://localhost:5173, vào "Vé của tôi": thấy 3 vé sự kiện đang diễn ra và 2 vé sự kiện đã kết thúc, mỗi vé có mã TOTP đổi mỗi 30 giây.
2. Mua vé thật trên sự kiện mẫu của `make seed` (catalog): chọn ghế → giữ ghế → thanh toán. Dev dùng provider MOCK (`MOCK_PAYMENT_ENABLED=true`).
3. Resale: niêm yết một vé ACTIVE, dùng tài khoản khác mua (xem `make verify-resale` để thấy luồng chuẩn).

## 3. ORGANIZER chờ duyệt (`organizer-pending@…`)

1. Đăng nhập, mở trang hồ sơ organizer: trạng thái PENDING, chưa có quyền tạo sự kiện hay cổng.
2. Tải giấy phép (PDF/PNG/JPEG, tối đa 1 MiB). Trên dev MinIO cục bộ đủ dùng; trên demo cần `MINIO_*` của identity (ADR-0032).
3. Đăng nhập ADMIN (mục 6), duyệt hoặc từ chối hồ sơ này; đăng nhập lại để nhận role.

## 4. ORGANIZER đã duyệt (`organizer@…`): đối soát, quyết toán, banner

Đối soát và quyết toán dùng sự kiện đã kết thúc `[SEED] Sự kiện đã kết thúc` (2 vé × 200.000 VND). `PAYOUT_HOLD_HOURS` mặc định 0 nên sự kiện đủ điều kiện ngay (điều kiện: `end_at + PAYOUT_HOLD_HOURS` đã qua).

1. Cấu hình tài khoản ngân hàng nhận tiền mặc định: `PUT /api/finance/v1/organizer/payout-accounts/default` (hoặc màn "Tài khoản nhận tiền"). Cần `FINANCE_BANK_*` trong `.env`, nếu không finance trả lỗi cấu hình.
2. Xem số liệu: `GET /api/finance/v1/organizer/events/<eventId>/payout-summary`. Phải thấy doanh thu, phí sàn, VAT và điều kiện đủ.
3. Gửi yêu cầu payout: `POST /api/finance/v1/organizer/events/<eventId>/payouts` (cần `Idempotency-Key`). Đợt payout vào trạng thái PENDING_APPROVAL.
4. Theo dõi: `GET /api/finance/v1/organizer/payouts`.
5. Để thử trường hợp **chưa đến hạn giữ tiền**: đặt `PAYOUT_HOLD_HOURS=48` cho service finance (override compose local), khởi động lại finance; ADMIN lập payout bằng `POST /api/finance/v1/admin/payouts` với `force_before_hold_end: true` (đường ngoại lệ, có audit).
6. Cổng/vé: tạo thêm cổng cho sự kiện đang diễn ra bằng giao diện organizer hoặc `POST /api/ticket/v1/gates`.
7. Banner: chọn một sự kiện của organizer, tải ảnh lên. Trên dev presigned URL trỏ vào MinIO local `http://localhost:9000` (đã mở sẵn). Trên demo dùng host S3 riêng (ADR-0032).

Sự kiện `[SEED]` không nằm trong catalog nên không sửa banner được ở đó; thử banner trên sự kiện tạo mới bằng chính tài khoản organizer này.

## 5. STAFF (`staff@…`)

1. Mở **http://localhost:5173/staff/** (có dấu `/` cuối), đăng nhập `staff@…`.
2. Chọn cổng "Cổng chính" của sự kiện đang diễn ra.
3. Tải gói xác minh ngoại tuyến và quét vé của buyer (mã TOTP lấy từ "Vé của tôi" của buyer). Quét lần hai phải bị từ chối (đã check-in).
4. Vé chưa gán vào cổng, hoặc sự kiện khác, phải bị từ chối.

## 6. ADMIN (`ADMIN_EMAIL` trong `.env`)

1. Duyệt/từ chối hồ sơ organizer (`organizer-pending@…`): `GET /api/identity/v1/admin/organizer-applications?status=PENDING`, `PATCH .../<organizerId>` với `{ "decision": "APPROVED", "version": <n> }`.
2. Tải giấy phép của hồ sơ: link presigned 60 giây.
3. Tài chính: cấu hình tài khoản sàn (`PUT /api/finance/v1/admin/finance/platform-account`), xem `admin/finance/overview`, `admin/finance/events`, duyệt payout đang PENDING_APPROVAL (`POST admin/payouts/<id>/approve`) rồi ghi nhận đối soát với cổng thanh toán (`admin/finance/settlements`; tiền của đơn seed dùng `provider: "MOMO"`).
4. Thử `hold`/`release-hold`/`reject`/`cancel` trên một payout khác để xem trạng thái.

## 7. Dọn dẹp / chạy lại

- Chạy lại `make seed-roles` an toàn. Để xóa sạch dữ liệu: `make reset` (**phá hủy**, mất mọi dữ liệu dev), sau đó lặp mục 1.
- Tài khoản thử không có dữ liệu thật; đổi `SEED_ROLES_PASSWORD` không đổi mật khẩu tài khoản đã tạo (script chỉ đăng nhập bằng mật khẩu hiện tại). Muốn đổi, xóa dữ liệu hoặc dùng domain email khác (`SEED_ROLES_EMAIL_DOMAIN`).
