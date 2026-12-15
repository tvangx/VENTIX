// event_db + merch_db: địa điểm, sự kiện, hạng vé, đợt bán, sơ đồ ghế, duyệt; banner/ảnh sản phẩm thật;
// EventApproved (v2, đúng snapshot của EventLifecycleRepository.publish) qua Outbox của event-service.
import { randomUUID } from "node:crypto";
import { HOUR, detId, info, insertMany, iso, message, outbox, tx } from "../lib/core.mjs";
import { BUCKETS, storeImage } from "../lib/storage.mjs";
import { MERCH_CATEGORIES } from "../data/catalog.mjs";
import { stadiumLayoutExtras } from "../data/stadium.mjs";

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i], i);
      }
    }),
  );
  return out;
}

/** Layout sơ đồ: canvas + sân khấu + vị trí từng khu (ghế ngồi) hoặc khu đứng (GA). */
function layoutOf(event) {
  const canvas = { width: 1000, height: 760 };
  const stage = { shape: "rect", x: 300, y: 30, width: 400, height: 70 };
  if (event.seatMap?.stadium) {
    const zones = event.seatMap.zones.map((zone) => ({
      name: zone.name,
      blocks: zone.blocks.map((block) => ({
        name: block.name,
        rows: block.rows.map((row) => ({
          label: row.label,
          seats: row.seats.length,
          ticket_class_id: zone.classId,
        })),
        position: block.position,
      })),
    }));
    return { ...stadiumLayoutExtras(zones), zones };
  }
  if (event.seatMap) {
    let y = 140;
    const zones = event.seatMap.zones.map((zone) => {
      const [{ name, rows }] = zone.blocks;
      const height = rows.length * 26 + 20;
      const block = {
        name,
        rows: rows.map((row) => ({
          label: row.label,
          seats: row.seats.length,
          ticket_class_id: zone.classId,
        })),
        position: { shape: "rect", x: 140, y, width: 720, height },
      };
      y += height + 24;
      return { name: zone.name, blocks: [block] };
    });
    return { canvas: { width: 1000, height: Math.max(760, y + 20) }, stage, zones };
  }
  const n = event.classes.length;
  const ga_areas = [...event.classes].reverse().map((cls, i) => ({
    name: cls.name,
    ticket_class_id: cls.id,
    position: {
      shape: "rect",
      x: 120 + i * 40,
      y: 130 + i * ((560 / n) | 0),
      width: 760 - i * 80,
      height: ((560 / n) | 0) - 16,
    },
  }));
  return { canvas, stage, zones: [], ga_areas };
}

export function snapshotOf(event) {
  return {
    event_id: event.id,
    organizer_id: event.organizerId,
    title: event.title,
    start_at: iso(event.startAt),
    end_at: iso(event.endAt),
    event_version: 3,
    seat_map_version: event.seatMap ? 1 : 0,
    ticket_classes: [...event.classes]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((c) => ({
        id: c.id,
        name: c.name,
        price_vnd: c.priceVnd,
        capacity: c.capacity,
        kind: c.kind,
      })),
    sale_phases: [
      {
        starts_at: iso(event.phase.startsAt),
        ends_at: iso(event.phase.endsAt),
        queue_enabled: event.phase.queueEnabled,
        admit_rate: event.phase.admitRate,
        per_user_limit: event.phase.perUserLimit,
        require_kyc: false,
      },
    ],
  };
}

export async function seedCatalog(plan) {
  // Ảnh banner (tải song song, giới hạn 4 luồng).
  const banners = await mapLimit(plan.events, 4, (event) =>
    storeImage(BUCKETS.banners, `public/events/${event.id}/${randomUUID()}`, event.spec.image, {
      width: 1920,
      height: 1080,
    }),
  );
  plan.events.forEach((event, i) => (event.bannerKey = banners[i]));
  info(`${banners.filter(Boolean).length}/${plan.events.length} banner đã lưu vào MinIO`);

  await tx("event", async (client) => {
    await insertMany(
      client,
      "venues",
      plan.venues.map((v) => ({
        id: v.id,
        organizer_id: v.organizerId,
        name: v.name,
        address: v.address,
        capacity: v.capacity,
        created_at: v.createdAt,
        updated_at: v.createdAt,
        version: 0,
      })),
    );
    for (const event of plan.events) {
      const updatedAt =
        event.cancelledAt ?? (event.status === "PUBLISHED" ? event.publishedAt : event.submittedAt);
      await insertMany(client, "events", [
        {
          id: event.id,
          organizer_id: event.organizerId,
          venue_id: event.venue.id,
          title: event.title,
          description: event.description,
          banner_key: event.bannerKey,
          status: event.status,
          start_at: event.startAt,
          end_at: event.endAt,
          version: event.version,
          created_at: event.createdAt,
          updated_at: updatedAt,
        },
      ]);
      await insertMany(
        client,
        "ticket_classes",
        event.classes.map((c) => ({
          id: c.id,
          event_id: event.id,
          name: c.name,
          price_vnd: c.priceVnd,
          capacity: c.capacity,
          kind: c.kind,
          created_at: event.createdAt,
          updated_at: event.createdAt,
          version: 0,
        })),
      );
      await insertMany(client, "sale_phases", [
        {
          id: event.phase.id,
          event_id: event.id,
          starts_at: event.phase.startsAt,
          ends_at: event.phase.endsAt,
          queue_enabled: event.phase.queueEnabled,
          admit_rate: event.phase.admitRate,
          per_user_limit: event.phase.perUserLimit,
          require_kyc: false,
          created_at: event.createdAt,
          updated_at: event.createdAt,
          version: 0,
        },
      ]);
      // Sơ đồ: chèn khi chưa publish (trigger S-107 khóa sơ đồ đã publish), rồi đặt published_at.
      const mapId = event.seatMap?.id ?? detId(`seatmap:${event.key}`);
      await insertMany(client, "seat_maps", [
        {
          id: mapId,
          event_id: event.id,
          version: 1,
          layout: layoutOf(event),
          published_at: null,
          created_at: event.createdAt,
          updated_at: event.createdAt,
        },
      ]);
      if (event.seatMap) {
        for (const zone of event.seatMap.zones) {
          const base = {
            event_id: event.id,
            created_at: event.createdAt,
            updated_at: event.createdAt,
            version: 0,
          };
          await insertMany(client, "zones", [
            { id: zone.id, seat_map_id: mapId, name: zone.name, ...base },
          ]);
          await insertMany(
            client,
            "blocks",
            zone.blocks.map((block) => ({
              id: block.id,
              zone_id: zone.id,
              name: block.name,
              ...base,
            })),
          );
          await insertMany(
            client,
            "seats",
            zone.blocks.flatMap((block) =>
              block.rows.flatMap((row) =>
                row.seats.map((seat) => ({
                  id: seat.id,
                  block_id: block.id,
                  ticket_class_id: zone.classId,
                  row_label: row.label,
                  seat_no: seat.no,
                  ...base,
                })),
              ),
            ),
          );
        }
      }
      if (event.status === "PUBLISHED" || event.status === "CANCELLED") {
        await client.query("UPDATE seat_maps SET published_at=$2 WHERE id=$1", [
          mapId,
          event.publishedAt,
        ]);
      }
      if (["PUBLISHED", "CANCELLED", "REJECTED"].includes(event.status)) {
        await insertMany(client, "event_approvals", [
          {
            id: detId(`approval:${event.key}`),
            event_id: event.id,
            admin_id: plan.admin.id,
            decision: event.status === "REJECTED" ? "REJECTED" : "APPROVED",
            reason: event.rejectReason,
            created_at: event.approvedAt,
          },
        ]);
      }
      if (event.status === "PUBLISHED" || event.status === "CANCELLED") {
        const msg = message("EventApproved", snapshotOf(event), {
          at: event.publishedAt,
          tenant: event.organizerId,
          version: 2,
        });
        await outbox(client, msg, event.id);
      }
    }
  });
  const seats = plan.events.reduce(
    (a, e) =>
      a +
      (e.seatMap?.zones.reduce(
        (b, z) =>
          b + z.blocks.reduce((c, k) => c + k.rows.reduce((d, r) => d + r.seats.length, 0), 0),
        0,
      ) ?? 0),
    0,
  );
  info(
    `${plan.venues.length} địa điểm, ${plan.events.length} sự kiện, ${seats} ghế; EventApproved đã vào outbox`,
  );
}

export async function seedMerch(plan) {
  const categories = MERCH_CATEGORIES.map((name, i) => ({
    id: detId(`merch-category:${name}`),
    name,
    created_at: new Date(plan.now - (240 - i) * 24 * HOUR),
  }));
  const categoryId = new Map(categories.map((c) => [c.name, c.id]));
  const images = await mapLimit(plan.products, 4, (product) =>
    storeImage(BUCKETS.merch, `public/products/${product.id}/${randomUUID()}`, product.image, {
      width: 1200,
      height: 1200,
    }),
  );
  await tx("merch", async (client) => {
    await insertMany(client, "categories", categories);
    await insertMany(
      client,
      "products",
      plan.products.map((p, i) => ({
        id: p.id,
        organizer_id: p.organizerId,
        event_id: p.event.id,
        category_id: categoryId.get(p.category),
        name: p.name,
        description: p.description,
        image_key: images[i],
        status: p.event.status === "CANCELLED" ? "INACTIVE" : "ACTIVE",
        version: 0,
        created_at: p.createdAt,
        updated_at: p.createdAt,
      })),
    );
    const skus = plan.products.flatMap((p) => p.skus.map((s) => ({ p, s })));
    await insertMany(
      client,
      "skus",
      skus.map(({ p, s }) => ({
        id: s.id,
        product_id: p.id,
        sku_code: s.code,
        attributes: s.attributes,
        price_vnd: s.priceVnd,
        version: 0,
        created_at: p.createdAt,
        updated_at: p.createdAt,
      })),
    );
    await insertMany(
      client,
      "inventory",
      skus.map(({ p, s }) => ({
        sku_id: s.id,
        on_hand: s.stock,
        reserved: 0,
        low_stock_threshold: Math.max(3, Math.round(s.stock * 0.1)),
        version: 0,
        created_at: p.createdAt,
        updated_at: p.createdAt,
      })),
    );
    await insertMany(
      client,
      "stock_movements",
      skus.map(({ p, s }) => ({
        id: detId(`movement:init:${s.id}`),
        sku_id: s.id,
        delta: s.stock,
        reason: "INITIAL",
        ref_id: null,
        created_at: p.createdAt,
      })),
    );
    // Combo vé + merch (ADR-0010: booking không phát COMBO; combo là gợi ý giảm giá ở merch).
    for (const event of plan.events.filter((e) => e.combo)) {
      const cls = event.classes.find((c) => c.name === event.combo.className);
      const comboId = detId(`combo:${event.key}`);
      await insertMany(client, "combos", [
        {
          id: comboId,
          event_id: event.id,
          ticket_class_id: cls.id,
          name: event.combo.name,
          discount_pct: event.combo.discount,
          created_at: event.publishedAt,
        },
      ]);
      await insertMany(
        client,
        "combo_items",
        event.combo.items.map((type) => ({
          combo_id: comboId,
          sku_id:
            event.products.find((p) => p.type === type).skus[1]?.id ??
            event.products.find((p) => p.type === type).skus[0].id,
          quantity: 1,
        })),
      );
    }
  });
  info(
    `${categories.length} danh mục, ${plan.products.length} sản phẩm, ${plan.products.reduce((a, p) => a + p.skus.length, 0)} SKU, ` +
      `${images.filter(Boolean).length} ảnh sản phẩm`,
  );
}
