-- Xác minh email khi đăng ký (issue #283): OTP băm, hạn, đếm lần thử và lần gửi.
CREATE TABLE "email_verifications" (
  "user_id" UUID NOT NULL,
  "code_hash" VARCHAR(64) NOT NULL,
  "expires_at" TIMESTAMPTZ(6) NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "last_sent_at" TIMESTAMPTZ(6) NOT NULL,
  "window_started_at" TIMESTAMPTZ(6) NOT NULL,
  "sends_in_window" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "email_verifications_pkey" PRIMARY KEY ("user_id"),
  CONSTRAINT "email_verifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ck_email_verifications_attempts" CHECK ("attempts" >= 0 AND "sends_in_window" >= 1)
);

-- Tài khoản đã tồn tại trước tính năng này được coi là đã xác minh để không bị khóa ngoài.
UPDATE "users" SET "email_verified_at" = now() WHERE "email_verified_at" IS NULL;
