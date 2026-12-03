-- CreateTable
CREATE TABLE "templates" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "code" VARCHAR(64) NOT NULL,
    "channel" VARCHAR(16) NOT NULL,
    "title" VARCHAR(255) NOT NULL,
    "body" TEXT NOT NULL,
    "link" VARCHAR(255) NOT NULL,

    CONSTRAINT "templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "template_id" UUID NOT NULL,
    "channel" VARCHAR(16) NOT NULL,
    "payload" JSONB NOT NULL,
    "status" VARCHAR(16) NOT NULL,
    "dedupe_key" VARCHAR(255) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "read_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "delivery_logs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "notification_id" UUID NOT NULL,
    "provider" VARCHAR(32) NOT NULL,
    "status" VARCHAR(16) NOT NULL,
    "error" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "delivery_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_contacts" (
    "user_id" UUID NOT NULL,
    "email" VARCHAR(320) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_contacts_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "order_owners" (
    "order_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,

    CONSTRAINT "order_owners_pkey" PRIMARY KEY ("order_id")
);

-- CreateTable
CREATE TABLE "processed_events" (
    "message_id" UUID NOT NULL,
    "consumer" TEXT NOT NULL,
    "processed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "processed_events_pkey" PRIMARY KEY ("message_id","consumer")
);

-- CreateIndex
CREATE UNIQUE INDEX "templates_code_channel_key" ON "templates"("code", "channel");

-- CreateIndex
CREATE UNIQUE INDEX "notifications_dedupe_key_key" ON "notifications"("dedupe_key");

-- CreateIndex
CREATE INDEX "notifications_user_id_channel_created_at_idx" ON "notifications"("user_id", "channel", "created_at" DESC);

-- CreateIndex
CREATE INDEX "delivery_logs_notification_id_idx" ON "delivery_logs"("notification_id");

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_logs" ADD CONSTRAINT "delivery_logs_notification_id_fkey" FOREIGN KEY ("notification_id") REFERENCES "notifications"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Viết tay: Prisma không biểu diễn được CHECK và partial index.
ALTER TABLE "templates" ADD CONSTRAINT "ck_templates_channel" CHECK ("channel" IN ('EMAIL', 'INAPP'));
ALTER TABLE "notifications" ADD CONSTRAINT "ck_notifications_status" CHECK ("status" IN ('PENDING', 'SENT', 'FAILED'));
CREATE INDEX "ix_notifications_pending" ON "notifications"("next_attempt_at") WHERE "status" = 'PENDING';

-- Mẫu nội dung. Thông báo hết hạn không gửi email vì khách thường tự bỏ đơn.
INSERT INTO "templates" ("code", "channel", "title", "body", "link")
SELECT t.code, c.channel, t.title, t.body, t.link
FROM (VALUES
    ('order-confirmed', 'Thanh toán thành công', 'Bạn đã thanh toán {{total}}. Mã đơn: {{order_id}}.', '/orders/{{order_id}}'),
    ('tickets-issued', 'Vé của bạn đã sẵn sàng', 'Mở "Vé của tôi" để lấy mã QR khi vào cổng.', '/tickets'),
    ('order-cancelled', 'Đơn hàng đã bị hủy', 'Nếu bạn đã thanh toán, tiền sẽ được hoàn lại. Mã đơn: {{order_id}}.', '/orders/{{order_id}}'),
    ('order-expired', 'Đơn hàng đã hết hạn', 'Vé trong đơn đã được nhả. Bạn có thể đặt lại.', '/events/{{event_id}}')
) AS t(code, title, body, link)
CROSS JOIN (VALUES ('EMAIL'), ('INAPP')) AS c(channel)
WHERE NOT (t.code = 'order-expired' AND c.channel = 'EMAIL');
