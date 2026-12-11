-- Rollback 20261211100000_admin_users_staff_pending_unique; chỉ dùng trên DB kiểm thử.
DROP INDEX "user_roles_organizer_role_idx";
DROP INDEX "organizers_one_pending_per_owner";
UPDATE users SET status = 'SUSPENDED' WHERE status = 'LOCKED';
ALTER TABLE users DROP CONSTRAINT ck_users_lock_state;
ALTER TABLE users DROP CONSTRAINT ck_users_status;
ALTER TABLE users ADD CONSTRAINT ck_users_status CHECK (status IN ('ACTIVE', 'SUSPENDED'));
ALTER TABLE users DROP COLUMN "lock_reason", DROP COLUMN "locked_by", DROP COLUMN "locked_at", DROP COLUMN "last_login_at";
