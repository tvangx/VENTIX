# App Android soát vé (bản dữ liệu mock)

- **Phạm vi:** `apps/staff-pwa` (cách chạy: `apps/staff-pwa/README.md`); thêm 1 dòng vào `.prettierignore` ở gốc
- **Trạng thái:** chạy được với dữ liệu mock, chưa nối backend thật
- **Thay đổi hợp đồng:** không

## Cách làm

- Gói giao diện sẵn có vào app Android bằng Capacitor 7. Bản 8 cần Node 22 nên không dùng; repo chạy Node 20.
- Backend giả nằm trong app (`src/mocks/backend.ts`), mã hóa gói vé và khóa máy đúng định dạng của ticket-service nên code thật của app chạy nguyên vẹn. Bản PWA không chứa mã này.
- `allowBackup="false"` vì máy giữ mã bí mật của vé. Quyền: camera, Internet, trạng thái mạng.
- Nút Quay lại của Android đóng kết quả quét hoặc màn Đồng bộ; ở màn chính thì thu app xuống nền.

**Thư viện mới:** `@capacitor/core`, `@capacitor/android`, `@capacitor/app` (nút Quay lại), `@capacitor/cli` (dev), `qrcode.react` (dev, `apps/web` đã dùng).

**Sửa kèm cho cả bản PWA:** nút đổi giao diện sáng/tối bị méo do thiếu CSS; chữ ô "Chờ đồng bộ" khó đọc ở giao diện sáng; câu báo vé đã dùng không còn nói "máy này" khi vé vào bằng máy khác.

## Kiểm chứng

- `lint` 0 lỗi (1 cảnh báo `react-refresh` ở trang QR mẫu), `typecheck`, `build` đạt; 17 test đạt, trong đó 3 test chạy code thật của app qua backend giả.
- Máy ảo Android 16 (API 36): đăng nhập, đặt PIN, xin quyền camera, **quét QR bằng camera**, vé đã dùng, sai cổng, mã cũ, soát khi bật chế độ máy bay, mở lại app khi mất mạng, đồng bộ và báo "Một vé vào hai lần".
- **Chưa thử** trên điện thoại thật và Android cũ hơn.

## Cần quyết định trước khi nối backend thật

1. **Tuấn:** duyệt Capacitor (kiến trúc đang chốt là PWA); nếu đồng ý thì viết ADR.
2. **Sơn:** identity chỉ nhận đăng nhập từ `WEB_ORIGIN` và giữ refresh token trong cookie. App gửi từ `https://localhost`, nên cần cho phép origin này và chọn cách giữ phiên cho app.
3. Địa chỉ API công khai có HTTPS, và khóa ký để phát hành APK (không đưa vào git).

## Lần chạy 2 (2026-12-13)

- **Web không còn phục vụ `/staff/`** (Vũ chốt: nhân viên chỉ dùng app): gỡ proxy, phần đóng gói trong `apps/web/Dockerfile`, nhánh `/staff/` của `server.mjs` và nút ở trang Tài khoản.
  **Không triển khai lên môi trường thật trước khi app nối backend**, vì khi đó không còn giao diện nào soát được vé thật.
- **Bỏ ô "Soát trực tuyến"**, còn hai trạng thái Có mạng / Mất mạng. Có mạng thì luôn hỏi máy chủ; quá 3 giây không trả lời thì soát bằng gói vé và ghi rõ trên màn kết quả.
- Lượt chưa nhận được trả lời giữ lại `Idempotency-Key`; khi đồng bộ, app hỏi lại bằng đúng khóa đó trước nên không báo nhầm "một vé vào hai lần". Không đổi hợp đồng của ticket-service.
- Tài khoản mock đổi thành `cong1@demo.vn` vì bàn phím Telex đổi "test" thành "tét".
- Còn lại cho Tuấn: service `staff-pwa` trong `infra/compose/docker-compose.dev-apps.yml`; mục 5 của `docs/manual-test-by-role.md` vẫn hướng dẫn mở `/staff/`.
