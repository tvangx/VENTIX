-- Nhận merch tại quầy: mỗi đơn có merch đã thanh toán có một mã nhận hàng, phát cả đơn một lần.
CREATE TABLE "pickups" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "order_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "organizer_id" UUID NOT NULL,
    "code" VARCHAR(16) NOT NULL,
    "status" VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    "picked_up_at" TIMESTAMPTZ(6),
    "picked_up_by" UUID,
    "handover_key" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    CONSTRAINT "pickups_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "pickups_status_check" CHECK ("status" IN ('PENDING', 'PICKED_UP', 'CANCELLED')),
    -- Đã phát thì luôn biết ai phát và lúc nào.
    CONSTRAINT "pickups_handover_check" CHECK (
        ("status" = 'PICKED_UP') = ("picked_up_at" IS NOT NULL AND "picked_up_by" IS NOT NULL)
    )
);
CREATE UNIQUE INDEX "pickups_order_id_key" ON "pickups"("order_id");
CREATE UNIQUE INDEX "pickups_code_key" ON "pickups"("code");
CREATE INDEX "pickups_user_id_created_at_id_idx" ON "pickups"("user_id", "created_at" DESC, "id" DESC);

CREATE TABLE "pickup_items" (
    "pickup_id" UUID NOT NULL,
    "sku_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    CONSTRAINT "pickup_items_pkey" PRIMARY KEY ("pickup_id", "sku_id"),
    CONSTRAINT "pickup_items_quantity_check" CHECK ("quantity" > 0),
    CONSTRAINT "pickup_items_pickup_id_fkey" FOREIGN KEY ("pickup_id") REFERENCES "pickups"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "pickup_items_sku_id_fkey" FOREIGN KEY ("sku_id") REFERENCES "skus"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "pickup_items_sku_id_idx" ON "pickup_items"("sku_id");

-- RefundCompleted và OrderConfirmed ở hai topic khác nhau nên có thể tới ngược thứ tự: nhớ đơn đã hoàn
-- tiền để không tạo mã nhận hàng cho đơn đó nữa.
CREATE TABLE "refunded_orders" (
    "order_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    CONSTRAINT "refunded_orders_pkey" PRIMARY KEY ("order_id")
);
