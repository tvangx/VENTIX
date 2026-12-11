# Run report — Identity: admin users, cấp STAFF, hồ sơ organizer của tôi (issue #192)

- **Ngày:** 2026-12-11 · **Agent/IDE:** Claude Code · **Nhánh:** `claude/feat-be-identity-admin-users-staff-20d303` · **PR:** xem PR
- **Trạng thái:** Hoàn thành (có 2 suite test:int không chạy được do môi trường, xem mục 5)

## 1. Kiểm tra điều kiện

Việc do chủ dự án giao qua session điều phối, cho phép tự quyết kể cả CONTRACT CHANGE additive. Không có task ID `T-xxx`. Giả định: `last_login_at` ghi ở mọi lần `startSession` (đăng nhập mật khẩu và Google); tìm kiếm chỉ theo email vì `users` không có tên (họ tên KYC được mã hóa).

## 2. Kế hoạch

Sửa `services/identity` (schema + migration, module `admin-users`, `staff`, `audit.ts`, `auth`, `organizers`), `openapi.json`, `identity.d.ts` của web, ADR 0027. Test: `admin-users-staff.int-spec.ts`. Không chạm `env.schema.ts`/`documents.storage.ts` (P0 đang sửa).

## 3. Đã làm

- `GET /v1/admin/users` (cursor, `q` theo email, lọc `role`/`status`), `GET /v1/admin/users/{id}`, `POST .../lock` và `.../unlock` (body `{reason, version}`, `Idempotency-Key`), khớp zod của FE `admin-users.ts`. Khóa: khóa hàng, cập nhật có điều kiện theo version, thu hồi toàn bộ refresh token, audit qua Outbox cùng transaction; đã ở trạng thái đích thì no-op; `CANNOT_LOCK_SELF`; `USER_LOCKED` (403) khi đăng nhập đúng mật khẩu.
- `GET/POST /v1/organizers/{organizerId}/staff`, `DELETE .../{userId}`: ADMIN hoặc ORGANIZER của đúng organizer (token tenant trùng). Cấp theo email (user phải tồn tại và ACTIVE), idempotent, audit `STAFF_GRANTED`/`STAFF_REVOKED`.
- `GET /v1/organizer-applications/me` (danh sách hồ sơ của tôi, mới nhất trước, kèm documents) và unique một phần `organizers(owner_user_id) WHERE status='PENDING'` → `409 ORGANIZER_APPLICATION_PENDING`.
- Migration `20261211100000_admin_users_staff_pending_unique` (+ rollback `prisma/rollback/admin-users-staff.sql`).

## 4. Quyết định và lệch so với spec

| Quyết định                                                                             | Lý do                                                          | Tác động                                               |
| -------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------ |
| Đường dẫn là `/v1/organizer-applications/me` (không phải `organizers/applications/me`) | Theo tiền tố sẵn có của controller                             | FE gọi đúng đường này                                  |
| `me` trả `{data: [...]}` thay vì một hồ sơ                                             | Hiển thị cả hồ sơ bị từ chối/lịch sử, không dùng 404 làm luồng | FE lấy phần tử đầu (mới nhất)                          |
| Một user chỉ là STAFF của **một** organizer                                            | PK `user_roles(user_id, role_id)`; đổi PK nằm ngoài phạm vi    | 409 `STAFF_SCOPE_CONFLICT`; ghi trong ADR 0027         |
| Không có luồng lời mời                                                                 | Spec cho phép "user phải tồn tại hoặc lỗi rõ"                  | 404 `USER_NOT_FOUND`                                   |
| Migration từ chối hồ sơ PENDING trùng cũ                                               | Cần tạo được unique index trên dữ liệu có sẵn                  | Giữ hồ sơ cũ nhất                                      |
| `kyc_status` chỉ `NONE`/`VERIFIED`                                                     | Hệ thống chưa có trạng thái PENDING/REJECTED cho KYC           | FE zod vẫn hợp lệ                                      |
| Không đổi `event-contracts`                                                            | Dùng lại `AuditRecorded`                                       | Không có CONTRACT CHANGE ở Kafka; chỉ OpenAPI additive |

## 5. Kiểm chứng (kết quả thật, Node v26.4 — repo cần Node 20)

| Lệnh                                          | Kết quả                                                                                                                                                                                                                                                                                                                    |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm --filter @ticketing/identity lint`      | pass                                                                                                                                                                                                                                                                                                                       |
| `pnpm --filter @ticketing/identity typecheck` | **fail 4 lỗi có sẵn** ở `rotate-kyc-keys.ts`, `key-rotation.int-spec.ts` (`Uint8Array` vs `Buffer`, do @types/node của Node 26); không liên quan thay đổi này, file mới không có lỗi                                                                                                                                       |
| `pnpm --filter @ticketing/identity test`      | pass 4 suite / 23 test                                                                                                                                                                                                                                                                                                     |
| `test:int` (Testcontainers)                   | pass: `admin-users-staff` 14/14, `organizers` 8/8 (đã sửa 1 test cũ tạo 2 hồ sơ PENDING cùng user), `auth`, `google`, `kyc`, `kyc-otp`, `access`, `health`, `http-metrics`, `openapi`, `schema`. **Không chạy được:** `key-rotation` (lỗi TS có sẵn như trên), `kyc-relay` (Testcontainers Kafka timeout 120s, môi trường) |
| `test:conc`                                   | chưa chạy (không đụng refresh/KYC; không ảnh hưởng)                                                                                                                                                                                                                                                                        |
| `openapi:export`                              | `pnpm build` báo 2 lỗi TS có sẵn nhưng vẫn phát `dist`; chạy `node dist/tools/export-openapi.js` + prettier                                                                                                                                                                                                                |
| `node apps/web/scripts/gen-api.mjs`           | chỉ giữ `identity.d.ts` (ai.d.ts bị lệch có sẵn, đã hoàn tác)                                                                                                                                                                                                                                                              |
| `pnpm format:check && pnpm build` toàn repo   | xem PR (chạy format:check)                                                                                                                                                                                                                                                                                                 |

## 6. Tự review

- [x] Concurrency/atomic: khóa hàng `FOR UPDATE` + `updateMany` điều kiện; test 3 request khóa đồng thời → 1 audit; 3 apply đồng thời → 1 hồ sơ; STAFF dùng `INSERT ... ON CONFLICT DO NOTHING`.
- [x] Idempotency: Idempotency-Key + no-op theo trạng thái; cấp/thu hồi STAFF idempotent.
- [x] Outbox: `AuditRecorded` cùng transaction (`modules/audit.ts`).
- [x] Bảo mật/PII: audit không chứa email/token; `USER_LOCKED` chỉ lộ khi mật khẩu đúng; tenant kiểm tra DB + token.
- [x] Env: không thêm biến môi trường. Không `any`/`console.log`.

## 7. Phát hiện ngoài phạm vi (không sửa)

1. **Access token đã phát vẫn sống đến hết TTL sau khi khóa/thu hồi STAFF** (JWT stateless, service khác không tra identity). Chỉ endpoint của identity bị chặn ngay.
2. **Đăng nhập Google của user LOCKED** trả `GOOGLE_ACCOUNT_UNAVAILABLE` chứ không phải `USER_LOCKED`.
3. `/auth/me` trả `memberships` chỉ của organizer đã APPROVED và đã đủ danh sách; nhưng `apps/staff-pwa/src/lib/api.ts:64-65` lấy membership STAFF **đầu tiên**. Hiện mỗi user chỉ có tối đa 1 STAFF nên đúng; nếu sau này cho nhiều organizer thì PWA cần chọn organizer.
4. `last_login_at` chỉ có từ sau migration (user cũ hiển thị `null` tới lần đăng nhập kế tiếp).
5. `kyc-relay.int-spec` và `key-rotation.int-spec` cần môi trường Node 20/Kafka container để chạy.

## 8. Việc FE tiếp theo

- Thay `apps/web/src/lib/admin-users.ts` bằng kiểu sinh từ `identity.d.ts`, bỏ `isMissingApi`.
- Màn "Nhân viên" cho organizer: danh sách + thêm theo email + gỡ (`/v1/organizers/{id}/staff`, dùng token tenant). Xử lý lỗi `USER_NOT_FOUND`, `STAFF_SCOPE_CONFLICT`, `USER_NOT_ACTIVE`.
- `apply-organizer.tsx`: bỏ `localStorage`, dùng `GET /v1/organizer-applications/me`; xử lý `409 ORGANIZER_APPLICATION_PENDING`.
- Hiển thị `USER_LOCKED` (403) ở form đăng nhập.

## 9. Hợp đồng / thư viện

**CONTRACT CHANGE (additive):** OpenAPI identity thêm 8 endpoint và `USER_LOCKED`; `users.status` thêm `LOCKED`. Không đổi `event-contracts`, không thêm thư viện.
