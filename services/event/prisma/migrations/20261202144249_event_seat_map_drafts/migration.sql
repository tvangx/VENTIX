-- CreateTable
CREATE TABLE "seat_map_drafts" (
    "id" UUID NOT NULL,
    "event_id" UUID NOT NULL,
    "organizer_id" UUID NOT NULL,
    "status" VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    "layout" JSONB,
    "confidence" JSONB,
    "error_code" VARCHAR(64),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "seat_map_drafts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "seat_map_drafts_event_id_id_idx" ON "seat_map_drafts"("event_id", "id");

-- CreateIndex
CREATE INDEX "seat_map_drafts_organizer_id_created_at_idx" ON "seat_map_drafts"("organizer_id", "created_at");

-- AddForeignKey
ALTER TABLE "seat_map_drafts" ADD CONSTRAINT "seat_map_drafts_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- #116: thêm sau Prisma vì không mô hình hóa được CHECK. Bảng mới, không đụng dữ liệu cũ.
ALTER TABLE seat_map_drafts ADD CONSTRAINT ck_seat_map_draft CHECK (
  status IN ('PENDING','READY','FAILED')
  AND (status <> 'READY' OR (layout IS NOT NULL AND confidence IS NOT NULL))
  AND (status <> 'FAILED' OR error_code IS NOT NULL)
);
