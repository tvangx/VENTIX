import { createHash } from "node:crypto";
import { EventLifecycleRepository } from "../modules/organizer/event-lifecycle.repository";
import type { PrismaService } from "../db/prisma.service";
import { adminId, day, organizerId } from "./seed-events";
import { realVenues, venueSource, type RealVenue } from "./real-venues.data";

/** UUID v5-style xác định từ QID để import chạy lại không tạo trùng. */
export function stableId(kind: string, qid: string): string {
  const h = createHash("sha1").update(`ventix:${kind}:${qid}`).digest();
  h[6] = (h[6] & 0x0f) | 0x50;
  h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString("hex");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

const kinds = {
  stadium: { prefix: "Đại nhạc hội tại", price: 250000 },
  theatre: { prefix: "Đêm diễn tại", price: 450000 },
  hall: { prefix: "Đêm nhạc tại", price: 300000 },
} as const;

function describe(venue: RealVenue) {
  const { prefix, price } = kinds[venue.kind];
  const about = venue.summary
    ? ` Về địa điểm: ${venue.summary} (Wikipedia, CC BY-SA 4.0${venue.summaryUrl ? `, ${venue.summaryUrl}` : ""}).`
    : "";
  const estimate = venue.capacityEstimated ? " Sức chứa là ước tính." : "";
  const image = venue.image
    ? ` Ảnh địa điểm: ${venue.image.author || "Wikimedia Commons"}, ${venue.image.license}, ${venue.image.page}.`
    : "";
  return {
    title: `${prefix} ${venue.name}`,
    price,
    description: `Sự kiện mẫu để trình diễn VENTIX. Địa điểm lấy từ ${venueSource.name} (${venueSource.license}), ${venue.qid}.${estimate}${about}${image}`,
  };
}

/**
 * Nạp địa điểm thật (Wikidata) và một sự kiện MẪU cho mỗi địa điểm.
 * Chỉ địa điểm là dữ liệu thật; sự kiện được ghi rõ là mẫu trong mô tả.
 */
export async function importVenues(
  db: PrismaService,
  options: { dryRun: boolean; now?: number },
): Promise<{ venues: number; events: number }> {
  const lifecycle = new EventLifecycleRepository(db);
  const now = options.now ?? Date.now();
  if (options.dryRun) return { venues: realVenues.length, events: realVenues.length };

  return db.$transaction(
    async (tx) => {
      let events = 0;
      for (const [index, venue] of realVenues.entries()) {
        const venueId = stableId("venue", venue.qid);
        const eventId = stableId("event", venue.qid);
        await tx.venue.createMany({
          data: {
            id: venueId,
            organizerId,
            name: venue.name,
            address: [venue.address, venue.locality].filter(Boolean).join(", ") || "Việt Nam",
            capacity: venue.capacity,
          },
          skipDuplicates: true,
        });
        const { title, price, description } = describe(venue);
        const startAt = new Date(now + (30 + index * 5) * day);
        const created = await tx.event.createMany({
          data: {
            id: eventId,
            organizerId,
            venueId,
            title,
            description,
            startAt,
            endAt: new Date(startAt.getTime() + 3 * 60 * 60 * 1000),
          },
          skipDuplicates: true,
        });
        if (!created.count) continue;
        await tx.ticketClass.create({
          data: {
            eventId,
            name: "Vé vào cửa",
            capacity: Math.min(venue.capacity, 5000),
            kind: "GA",
            priceVnd: price,
          },
        });
        await tx.salePhase.create({
          data: {
            eventId,
            startsAt: new Date(now - day),
            endsAt: startAt,
            queueEnabled: false,
            admitRate: 100,
            perUserLimit: 4,
          },
        });
        const pending = await lifecycle.submit(tx, organizerId, eventId, 0);
        const approved = await lifecycle.decide(tx, organizerId, eventId, adminId, {
          version: pending.version,
          decision: "APPROVED",
        });
        await lifecycle.publish(tx, organizerId, eventId, approved.version);
        events++;
      }
      return { venues: realVenues.length, events };
    },
    { timeout: 60_000 },
  );
}
