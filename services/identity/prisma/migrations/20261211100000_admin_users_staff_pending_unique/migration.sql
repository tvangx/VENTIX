-- Admin khóa/mở khóa user, ghi nhận lần đăng nhập cuối, chống hồ sơ organizer PENDING trùng.
ALTER TABLE users ADD COLUMN "last_login_at" TIMESTAMPTZ(6);
ALTER TABLE users ADD COLUMN "locked_at" TIMESTAMPTZ(6);
ALTER TABLE users ADD COLUMN "locked_by" UUID;
ALTER TABLE users ADD COLUMN "lock_reason" VARCHAR(500);

ALTER TABLE users DROP CONSTRAINT ck_users_status;
ALTER TABLE users ADD CONSTRAINT ck_users_status CHECK (status IN ('ACTIVE', 'SUSPENDED', 'LOCKED'));
ALTER TABLE users ADD CONSTRAINT ck_users_lock_state
  CHECK (status <> 'LOCKED' OR (locked_at IS NOT NULL AND lock_reason IS NOT NULL));

-- Dữ liệu cũ: nếu một owner có nhiều hồ sơ PENDING thì giữ hồ sơ cũ nhất, từ chối phần còn lại.
UPDATE organizers o SET status = 'REJECTED', version = version + 1, updated_at = now()
WHERE o.status = 'PENDING' AND EXISTS (
  SELECT 1 FROM organizers p
  WHERE p.owner_user_id = o.owner_user_id AND p.status = 'PENDING'
    AND (p.created_at, p.id) < (o.created_at, o.id)
);
CREATE UNIQUE INDEX "organizers_one_pending_per_owner" ON "organizers"("owner_user_id") WHERE status = 'PENDING';

CREATE INDEX "user_roles_organizer_role_idx" ON "user_roles"("organizer_id", "role_id") WHERE organizer_id IS NOT NULL;
