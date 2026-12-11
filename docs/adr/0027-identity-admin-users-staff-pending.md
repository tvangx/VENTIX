# ADR 0027 — Identity: Admin quản lý user, cấp STAFF, hồ sơ organizer của tôi

- **Trạng thái:** Chấp nhận · **Ngày:** 2026-12-11

## Bối cảnh

Review end-to-end phát hiện identity thiếu: (1) Admin không khóa/mở khóa/tra cứu user được (issue #192); (2) STAFF chỉ cấp được bằng INSERT tay vào `user_roles`; (3) hồ sơ organizer chống tạo trùng chỉ dựa vào `localStorage` của FE.

## Quyết định

1. **Trạng thái `LOCKED`** thêm vào `users.status` (giữ `SUSPENDED` cũ, vẫn bị chặn như mọi trạng thái khác `ACTIVE`). Khóa: cập nhật có điều kiện theo `version`, thu hồi toàn bộ refresh token, ghi `AuditRecorded` qua Outbox cùng transaction. Đăng nhập đúng mật khẩu nhưng bị khóa trả `403 USER_LOCKED` (sai mật khẩu vẫn `401`, không lộ email bị khóa). Đã ở trạng thái đích thì no-op (idempotent), Admin không tự khóa mình (`CANNOT_LOCK_SELF`).
2. **Access token đã phát vẫn hợp lệ đến hết TTL** (JWT stateless, các service khác không tra identity). Chấp nhận vì TTL ngắn; các endpoint của identity (`/auth/me`, token tenant) kiểm tra DB nên bị chặn ngay.
3. **STAFF cấp thẳng theo email**, không có luồng lời mời: user phải đã đăng ký (`404 USER_NOT_FOUND` nếu không). Khóa chính `user_roles(user_id, role_id)` giữ nguyên nên **một user chỉ là STAFF của một organizer**; cấp cho người đang là STAFF của organizer khác trả `409 STAFF_SCOPE_CONFLICT`. Mở rộng nhiều organizer cần đổi khóa chính (làm sau nếu có nhu cầu).
4. **Mỗi user tối đa một hồ sơ organizer `PENDING`**: unique một phần `organizers(owner_user_id) WHERE status='PENDING'`, vi phạm trả `409 ORGANIZER_APPLICATION_PENDING`. Migration từ chối các hồ sơ PENDING trùng cũ (giữ cái cũ nhất).
5. Audit dùng sự kiện `AuditRecorded` sẵn có (`audit.events`), **không đổi `event-contracts`**.

## Hệ quả

Thêm cột `users.last_login_at/locked_at/locked_by/lock_reason`, hai index; OpenAPI thêm endpoint mới (additive).
