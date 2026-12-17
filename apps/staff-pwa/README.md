# App nhân viên (`@ticketing/staff-pwa`)

App Android cho nhân viên cổng và quầy merch (Capacitor 7, thư mục `android/`). Web không còn phục vụ bản `/staff/`.
App Android hiện chỉ có bản **dữ liệu mock**; chưa nối backend thật.

## Chạy app Android với dữ liệu mock

Cần JDK 21 trở lên và Android SDK (cài Android Studio là có). Đặt `ANDROID_HOME` nếu SDK không nằm ở
chỗ mặc định.

```bash
pnpm install
# Mở máy ảo trong Android Studio (Device Manager) hoặc cắm điện thoại đã bật gỡ lỗi USB, rồi:
pnpm --filter @ticketing/staff-pwa android:run   # build, cài và mở app
pnpm --filter @ticketing/staff-pwa android:apk   # chỉ tạo file APK
```

File APK: `apps/staff-pwa/android/app/build/outputs/apk/debug/app-debug.apk` (bản debug, Android 8 trở lên).

Đăng nhập: `cong1@demo.vn` / `ventix-demo-2026`, rồi tự đặt mã PIN 6 số.

Vào app thì chọn **Soát vé** hoặc **Phát merch**; "Đổi chức năng" quay lại màn chọn.

## Thử soát vé

- **Không cần camera:** mở "Vé mẫu" dưới khung camera, bấm một vé.
- **Bằng camera điện thoại:** chạy `pnpm --filter @ticketing/staff-pwa dev:mock`, mở
  `http://localhost:5174/staff/demo-qr.html` trên máy tính rồi đưa điện thoại quét màn hình.
- **Mất mạng:** bật chế độ máy bay, soát "Cổng A · đã vào ở máy khác" rồi bật mạng lại; khoảng 15 giây sau
  nút "Đồng bộ" đổi thành "Cần xử lý".
- **Thử lại từ đầu:** bấm Đăng xuất, các vé mẫu trở về chưa dùng.

## Thử phát merch

Mở "Đơn merch mẫu" dưới khung camera, bấm một đơn, xem các món rồi bấm "Đã phát hàng". Cũng gõ mã được, ví dụ
`C0MB0AVEX1`. Phát merch cần có mạng vì mỗi đơn chỉ phát một lần.

## Cấu trúc phần mock

`src/mocks/` chỉ được nạp khi `VITE_API_MOCKING=true` (`.env.mock`, `.env.android-mock`); bản PWA thật
không chứa mã này.

## Bản web (chỉ để phát triển)

`pnpm --filter @ticketing/staff-pwa build` tạo bản web ở `dist/`, chạy dưới `/staff/`. Service worker do Workbox
sinh lúc build (`vite-plugin-pwa`, chế độ `generateSW`, cấu hình trong `vite.config.ts`): lưu sẵn giao diện và font
để mở được khi mất mạng, không lưu phản hồi API. Bản mới chỉ chạy sau khi đóng hết cửa sổ app. Bản Android không
có service worker. `pnpm dev` không bật service worker; muốn thử thì `build` rồi `preview`.
