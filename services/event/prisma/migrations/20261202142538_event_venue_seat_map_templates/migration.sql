-- CreateTable
CREATE TABLE "venue_seat_map_templates" (
    "id" UUID NOT NULL,
    "venue_id" UUID NOT NULL,
    "organizer_id" UUID NOT NULL,
    "name" VARCHAR(128) NOT NULL,
    "layout" JSONB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "venue_seat_map_templates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "venue_seat_map_templates_organizer_id_venue_id_id_idx" ON "venue_seat_map_templates"("organizer_id", "venue_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "venue_seat_map_templates_venue_id_name_key" ON "venue_seat_map_templates"("venue_id", "name");

-- AddForeignKey
ALTER TABLE "venue_seat_map_templates" ADD CONSTRAINT "venue_seat_map_templates_venue_id_organizer_id_fkey" FOREIGN KEY ("venue_id", "organizer_id") REFERENCES "venues"("id", "organizer_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- #118: thêm sau Prisma vì không mô hình hóa được CHECK. Bảng mới, không đụng dữ liệu cũ.
ALTER TABLE venue_seat_map_templates ADD CONSTRAINT ck_seat_map_template CHECK (
  length(btrim(name)) > 0 AND version >= 0 AND jsonb_typeof(layout) = 'object'
);
