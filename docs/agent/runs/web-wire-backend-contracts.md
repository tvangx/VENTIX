# Run report — Web: nối FE với hợp đồng backend mới (#235–#238)

- **Ngày:** 2026-12-11 · **Agent/IDE:** Claude Code · **Nhánh:** `claude/distracted-mclean-ad9484` · **PR:** xem PR
- **Trạng thái:** Hoàn thành (phần chưa chạy xem mục 5)

## 1. Kiểm tra điều kiện

- Việc do session điều phối giao (không có ID `T-xxx`); chủ dự án cho phép tự quyết, không cần Tuấn duyệt thêm. Chỉ sửa `apps/web` và test của nó.
- Nền: nhánh #240 + merge `pr-235`, `pr-236`, `pr-237`, `pr-238` (không có xung đột). `gen:api` chạy lại cho mọi service không làm đổi file nào (client đã khớp OpenAPI sau merge; `ai.d.ts` không bị đưa vào commit).
- ADR: có hai file số `0022` trùng nhau (có từ trước, không thuộc nhánh này, không đổi ở đây). Identity=0027, finance=0030, payment=0031 không trùng.

## 2. Kế hoạch

Sửa `apps/web`: banner (wizard, admin duyệt, mock), admin người dùng (bỏ schema tay), màn Nhân viên, hồ sơ organizer `/me`, đối soát cổng thanh toán, hoàn tiền, finance (phí cổng, phải thu theo cổng, chênh lệch, tên sự kiện của payout). Test Vitest + MSW cho từng phần gồm đường lỗi. Không chạm `services/`, `infra/`.

## 3. Đã làm

- **Banner (#235):** fixture thêm `banner_url`/`thumbnail_url`; wizard hiện banner đã lưu sau khi tải lại (thay "Đã có banner"), nút "Gỡ banner" (PATCH `banner_key: null`); thẻ xem trước dùng ảnh đã lưu; trang duyệt Admin hiện banner; 422 `INVALID_BANNER_KEY` có thông báo riêng; mock theo server (POST với banner khác null và PATCH khóa lạ bị 422, confirm gắn URL).
- **Admin người dùng (#236):** `admin-users.ts` dùng kiểu sinh ra và `identityApi`, bỏ zod tay và `isMissingApi`/`MissingApiNotice`; chi tiết hiện `locked_at`/`lock_reason`; xử lý `CANNOT_LOCK_SELF`, `USER_VERSION_CONFLICT`, `USER_NOT_FOUND`. Mock đăng nhập trả `USER_LOCKED` (đúng server), thông báo đăng nhập đổi theo.
- **Nhân viên (#236):** `/organizer/staff` (danh sách, thêm theo email, gỡ) dùng token tenant (`organizerIdentityApi`); xử lý `USER_NOT_FOUND`, `STAFF_SCOPE_CONFLICT`, `USER_NOT_ACTIVE`, `ORGANIZER_NOT_APPROVED`; nav + route + mock.
- **Hồ sơ organizer (#236):** `apply-organizer.tsx` bỏ `localStorage`, dùng `GET /v1/organizer-applications/me`; hiện hồ sơ bị từ chối / đang chờ; 409 `ORGANIZER_APPLICATION_PENDING` tải lại hồ sơ và báo rõ.
- **Đối soát cổng (#237):** trang Đối soát có 3 tab (Tiền về ngân hàng / Đối soát cổng thanh toán / Chênh lệch). Tab cổng: danh sách đợt (cursor, tự tải lại khi có đợt `RUNNING`), chênh lệch từng đợt, nút "Chạy đối soát" (Idempotency-Key mới mỗi lần; 409 đang chạy, 429 kèm số giây chờ, 403 Admin có tenant).
- **Hoàn tiền (#237):** hiển thị `order_id`/`purpose`/`resale_order_id`, lọc theo mã đơn (kiểm tra UUID); FE vốn không sắp lại danh sách nên không có gì để bỏ.
- **Finance (#238):** form ghi nhận tiền về thêm "Phí cổng thanh toán (VND)" (số nguyên ≥ 0), lịch sử hiện phí; tổng quan hiện phải thu theo từng cổng, phần chưa gán cổng và chi phí cổng; tab Chênh lệch dùng `GET /v1/admin/finance/discrepancies` (cursor, `INVALID_CURSOR` có thông báo); danh sách payout Admin hiện `event_title`.

## 4. Quyết định và lệch so với spec

| Quyết định                                                                                             | Lý do                                                                                              | Tác động                                                  |
| ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Bỏ tham số `limit` khi gọi `GET /v1/admin/users`                                                       | OpenAPI sinh `limit` kiểu `Record<string, never>` (lỗi decorator phía identity), không gửi số được | Dùng giới hạn mặc định của server                         |
| Mock seed: người mua demo có sẵn hồ sơ PENDING → nộp thêm bị 409 như server                            | Khớp unique một phần của identity                                                                  | Sửa `mocks.spec.ts` dùng tài khoản staff để nộp hồ sơ mới |
| Nhân viên: không có luồng mời                                                                          | Hợp đồng chỉ cấp theo email có sẵn                                                                 | Báo `USER_NOT_FOUND` rõ ràng                              |
| Banner: không còn chuỗi "Đã có banner"; khóa seed không dựng được URL hiện "Banner chưa hiển thị được" | `banner_url` null với khóa seed/cũ                                                                 | Chỉ ảnh hợp lệ (https, cùng origin, localhost) mới hiện   |

## 5. Kiểm chứng (kết quả thật; Node v26, `NODE_OPTIONS=--no-experimental-webstorage`)

| Lệnh                                             | Kết quả                                                                                                                                                                                 |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm --filter @ticketing/web lint`              | pass, 0 lỗi                                                                                                                                                                             |
| `pnpm --filter @ticketing/web typecheck`         | pass                                                                                                                                                                                    |
| `pnpm --filter @ticketing/web test` (vitest run) | 46 file / 388 test pass, 0 fail (mới: `banner-staff-apply.spec.tsx` 10 test, `payment-finance.spec.tsx` 14 test, `users.spec.tsx` thêm 3 test, `mocks.spec.ts` thêm assertion 409/`me`) |
| `pnpm format:check`                              | pass                                                                                                                                                                                    |
| `pnpm --filter @ticketing/web build`             | pass (cảnh báo INEFFECTIVE_DYNAMIC_IMPORT có sẵn)                                                                                                                                       |
| `pnpm build` toàn repo                           | **chưa chạy** (chỉ build web; task chỉ sửa `apps/web`)                                                                                                                                  |
| Chạy với backend thật / E2E                      | **chưa chạy** (chỉ MSW); không có stack Docker trong phiên này                                                                                                                          |

Ghi chú: log test in `TypeError ... reading 'id'` từ `explore-page.tsx:182` ở một số test; có sẵn trên nền #240, không làm test fail và không thuộc thay đổi này.

## 6. Tự review

- [x] Idempotency: lệnh ghi Admin/organizer (lock, chạy đối soát, settlement) đều gắn `Idempotency-Key` mới mỗi lần bấm; cấp/gỡ STAFF theo hợp đồng không cần key.
- [x] Bảo mật: không log token/PII; token tenant cho API staff; không lưu hồ sơ ở `localStorage` nữa.
- [x] Không `any`, không `console.log`, không TODO không gắn task.
- [x] Không đổi `services/`, `infra/`, `packages/`.

## 7. Đề xuất BE còn lại

1. `GET /v1/admin/refunds`: thêm tham số `sort` (hiện cố định mới nhất trước).
2. Cờ công khai báo cấu hình Google đăng nhập (FE chưa biết có bật hay không).
3. `ResalePayoutResponse`: thêm tên/email người bán và mã sự kiện để trang resale payout không phải hiện UUID.
4. `AdminUsersController_list`: `limit` nên khai báo `number` trong OpenAPI (hiện sinh `Record<string, never>`).
5. Đăng nhập Google của user LOCKED vẫn trả `GOOGLE_ACCOUNT_UNAVAILABLE` thay vì `USER_LOCKED` (đã nêu trong run report identity).

## 8. Hợp đồng / thư viện

Không phải CONTRACT CHANGE. Thư viện mới: không.
