# App nhân viên (`@ticketing/staff-pwa`)

App Android và iOS cho nhân viên cổng và quầy merch (Capacitor 7, thư mục `android/` và `ios/`). Web không còn phục vụ bản `/staff/`.
App Android và iOS hiện chỉ có bản **dữ liệu mock**. Bản web (chỉ để phát triển) chạy được với cả mock và backend thật.

## Quét vé thật trên máy tính

Cần `make up` đang chạy (Kong ở `localhost:8000`).

```bash
pnpm --filter @ticketing/staff-pwa assign-gate buyer@ventix.local   # gán vé của khách này vào cổng
pnpm --filter @ticketing/staff-pwa dev:real                         # http://localhost:5175/staff/
```

1. Mở http://localhost:5175/staff/ ở **cửa sổ ẩn danh**, đăng nhập `staff@ventix.local`, đặt PIN, chọn **Soát vé** rồi chọn cổng.
   Cookie đăng nhập dùng chung cho mọi cổng của `localhost`, nên mở cùng cửa sổ với web (5173) thì hai bên đăng xuất lẫn nhau.
2. Ở web, khách mở "Vé của tôi". Đưa mã QR vào webcam; máy không có camera thì chụp màn hình mã QR rồi dán (Ctrl+V)
   vào màn quét. Mã đổi sau mỗi 30 giây nên cần quét ngay.

Vé mới mua chưa thuộc cổng nào nên quét sẽ báo "Vé không thuộc cổng này": chạy lại `assign-gate` sau mỗi lần mua. Web
chưa có màn quản lý cổng. Mật khẩu và tài khoản khác: xem đầu file `scripts/assign-gate.mjs`.

Proxy `/api` chỉ có ở dev server. Cổng 5174 (container `staff-pwa` của `make up`) vẫn chạy dữ liệu mock.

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

## Cài lên iPhone từ Windows

Build iOS cần macOS và Xcode, nên máy Windows nhờ GitHub dựng giúp rồi tự cài. Bản này là bản mock như Android,
chưa ký số, chạy được trên iPhone iOS 14 trở lên.

1. Dựng file `.ipa`: trên GitHub mở tab **Actions** → workflow **staff-ios** → **Run workflow**, chọn nhánh. Khoảng
   10 đến 20 phút sau tải artifact **VentixStaff-unsigned-ipa**, giải nén ra `VentixStaff-unsigned.ipa`. PR nào đổi
   project iOS cũng tự chạy workflow này, lấy artifact ở trang của lần chạy.
2. Cài [iTunes và iCloud bản của Apple](https://sideloadly.io) (không dùng bản Microsoft Store), cài
   [Sideloadly](https://sideloadly.io), cắm iPhone bằng cáp và bấm "Tin cậy máy tính này".
3. Trong Sideloadly kéo file `.ipa` vào, nhập Apple ID cá nhân (miễn phí là đủ) rồi bấm **Start**.
4. Trên iPhone: **Cài đặt → Cài đặt chung → VPN và quản lý thiết bị** → tin cậy hồ sơ vừa cài. iOS 16 trở lên còn phải
   bật **Cài đặt → Quyền riêng tư & Bảo mật → Chế độ nhà phát triển**, rồi khởi động lại máy.
5. Mở app **VENTIX Soát vé**, đăng nhập `cong1@demo.vn` / `ventix-demo-2026`, rồi đặt mã PIN 6 số.

Apple ID miễn phí chỉ ký được **7 ngày**: hết hạn thì app không mở nữa, cài lại bằng Sideloadly. Muốn dùng lâu hơn
hoặc đưa lên TestFlight thì cần tài khoản Apple Developer trả phí.

Có máy Mac thì không cần các bước trên: `pnpm --filter @ticketing/staff-pwa ios:mock` rồi mở
`apps/staff-pwa/ios/App/App.xcworkspace` bằng Xcode (cần CocoaPods).

Chưa kiểm chứng trên iPhone thật: workflow và project iOS được tạo trên Windows, chưa có lần dựng nào chạy xong.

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

`src/mocks/` chỉ được nạp khi `VITE_API_MOCKING=true` (`.env.mock`, `.env.android-mock`, `.env.ios-mock`); bản PWA thật
không chứa mã này.

## Bản web (chỉ để phát triển)

`pnpm --filter @ticketing/staff-pwa build` tạo bản web ở `dist/`, chạy dưới `/staff/`. Service worker do Workbox
sinh lúc build (`vite-plugin-pwa`, chế độ `generateSW`, cấu hình trong `vite.config.ts`): lưu sẵn giao diện và font
để mở được khi mất mạng, không lưu phản hồi API. Bản mới chỉ chạy sau khi đóng hết cửa sổ app. Bản Android không
có service worker. `pnpm dev` không bật service worker; muốn thử thì `build` rồi `preview`.
