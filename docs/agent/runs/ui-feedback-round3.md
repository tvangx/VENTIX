# Góp ý giao diện đợt 3 (web)

- **Nhánh:** `fix/web-ui-feedback-round2`
- **Phạm vi:** `apps/web`; `apps/staff-pwa` chỉ đổi 2 dòng import theo component dùng chung
- **Thay đổi hợp đồng:** chưa có. Có một **đề xuất API** cho identity ở cuối file, cần Sơn duyệt
- **Thư viện mới:** không

## Đã làm

| Góp ý                                           | Kết quả                                                                                                                                                                                                   |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Các danh sách phải phân trang                   | `PagedList` cho danh sách đã tải đủ, `usePages` + `Pager` cho API cursor. Trang khám phá dạng lưới, merch, sàn bán lại, vé của tôi, thông báo, các trang ban tổ chức và quản trị không còn nút "Xem thêm" |
| Doanh thu lọc ngày/tháng/quý/năm                | Bộ lọc ở trang Doanh thu của ban tổ chức, áp dụng cho tổng, xếp hạng sự kiện, biểu đồ và đơn gần đây                                                                                                      |
| Bỏ đăng nhập Google                             | Gỡ nút, trang callback, khối liên kết Google, mock và câu báo lỗi (câu FAQ chưa sửa, xem dưới)                                                                                                            |
| Trang staff                                     | Vũ chốt: trang soát vé là app mobile, giữ nguyên                                                                                                                                                          |
| Xác thực số điện thoại một lần trước khi mua vé | Trang `/account/verify-phone`, chặn hàng chờ, giỏ vé, chọn ghế, mua trên sàn. Chạy với mock, sau cờ `VITE_PHONE_VERIFICATION` (mặc định tắt)                                                              |
| Sàn bán lại 50%, ô giá có dấu chấm              | Hai cột bằng nhau từ 1024px; ô giá dùng `MoneyField`, kiểm giá trần                                                                                                                                       |
| Validate dùng component chung                   | `FieldError` (chữ đỏ dưới ô) và `useNativeError` thay bong bóng của trình duyệt; các ô dùng chung chuyển về `components/ui/form-fields.tsx`                                                               |

## Giới hạn đã biết

- Doanh thu theo kỳ chỉ có **tiền vé**: `daily-sales` của finance không có merch, `/stats` không có mốc thời gian. Giao diện ghi rõ điều này. Trang Tài chính của Admin cũng chưa lọc được theo kỳ vì API tổng quan không nhận khoảng ngày.
- "Đơn gần đây" khi lọc chỉ xét 200 đơn mới nhất (trần của finance).
- Endpoint Google trong identity vẫn còn. Tài khoản chỉ đăng nhập bằng Google (không có mật khẩu) không vào được web nữa.
- Cờ xác thực SĐT chỉ chặn ở giao diện. Bật trên stack thật trước khi có API thì người dùng không mua được vé.
- **Còn nợ:** câu FAQ về đăng nhập Google vẫn trả lời "Có" nên trợ lý AI trả lời sai. Sửa câu này phải sinh lại vector bằng `eval:fixture` (cần `GEMINI_API_KEY`), nếu không job `ai-eval` báo `FIXTURE_STALE`. Nhờ Tuấn chạy; sau đó nạp lại kho tri thức.

## Đề xuất API cho identity (Sơn duyệt)

| API                         | Body                     | Trả về                             |
| --------------------------- | ------------------------ | ---------------------------------- |
| `GET /v1/phone/me`          |                          | `{ verified, phone_masked }`       |
| `POST /v1/phone/challenges` | `{ phone }`              | 201 `{ challenge_id, expires_at }` |
| `POST /v1/phone/verify`     | `{ challenge_id, code }` | `{ verified, phone_masked }`       |

- Hai `POST` nhận `Idempotency-Key`. Mã 6 số; `phone` dạng `0xxxxxxxxx`.
- Mã lỗi: `PHONE_ALREADY_LINKED`, `PHONE_ALREADY_VERIFIED`, `OTP_INVALID_OR_EXPIRED`, `OTP_ATTEMPTS_EXCEEDED`, `OTP_DELIVERY_UNAVAILABLE`, và 429 khi gửi mã quá nhiều.
- Số điện thoại là PII: lưu mã hóa, thêm hash tra cứu có unique index (một số chỉ một tài khoản), không ghi log.
- Cần chọn nhà cung cấp SMS (tốn phí mỗi tin); môi trường dev có thể ghi mã ra log.
- `booking` và `resale` phải tự kiểm tra trạng thái khi tạo đơn, giao diện không phải là lớp bảo vệ.

Khi có OpenAPI: sinh lại kiểu, bỏ `PhonePaths` trong `apps/web/src/lib/auth/phone.ts`, bật cờ.

## Kiểm chứng

- `@ticketing/web`: typecheck và build đạt; lint 0 lỗi, 4 cảnh báo `react-refresh` có từ trước; test 58 file, 476 test đạt.
- `@ticketing/staff-pwa`: lint, typecheck, build đạt; 14 test đạt.
- `pnpm format:check`: chỉ báo `.github/modernize/...` (file không nằm trong git, không thuộc thay đổi này).
- Xem bằng Chrome headless với mock: đăng nhập, sàn bán lại (1440px và 390px), xác thực SĐT, doanh thu theo quý và năm.
- **Chưa chạy** với backend thật.

## Lần chạy 2 (2026-12-13)

- Merge `main`; conflict ở phần import của `reconciliation-page.tsx`, giữ cả hai bên.
- Ô Địa điểm (tạo sự kiện) và ô Lọc theo mã đơn (hoàn tiền) không còn lệch với nút bên cạnh khi có chữ gợi ý hoặc lỗi bên dưới.
- Phân trang danh sách "Chênh lệch với cổng thanh toán" mới có từ `main`.
