import type { Prisma } from "../../generated/client";
import type { PrismaService } from "../db/prisma.service";
import { EventLifecycleRepository } from "../modules/organizer/event-lifecycle.repository";
import { OrganizerRepository } from "../modules/organizer/organizer.repository";
import { parseSeatMapLayout, type SeatMapLayout } from "../modules/organizer/seat-map.layout";
import { stadiumLayout, stadiumTierSeats } from "./stadium-layout";

export const organizerId = "a2050000-0000-4000-8000-000000000001";
export const adminId = "a2050000-0000-4000-8000-000000000002";
export const day = 86_400_000;
/** Sự kiện seed có sơ đồ sân bóng và mô hình 3D `football-stadium`. */
export const stadiumEventId = "a2050000-0000-4000-8000-000000000104";
const stadiumSeats = stadiumTierSeats();
const STADIUM_PRICES = [1_200_000, 800_000, 500_000, 300_000];

// `seatMap`: "hall" là 2 khu ghế xếp hàng, "stadium" là sân bóng có mô hình 3D, null là vé đứng (GA).
const fixtures = [
  {
    id: "a2050000-0000-4000-8000-000000000101",
    venueId: "a2050000-0000-4000-8000-000000000201",
    title: "Đêm nhạc VENTIX",
    venue: "Sân khấu Sông Hồng",
    capacity: 10000,
    seatMap: "hall",
  },
  {
    id: "a2050000-0000-4000-8000-000000000102",
    venueId: "a2050000-0000-4000-8000-000000000202",
    title: "Triển lãm sáng tạo",
    venue: "Nhà triển lãm VENTIX",
    capacity: 400,
    seatMap: null,
  },
  {
    id: "a2050000-0000-4000-8000-000000000103",
    venueId: "a2050000-0000-4000-8000-000000000203",
    title: "Ngày hội phim ngắn",
    venue: "Trung tâm chiếu phim VENTIX",
    capacity: 240,
    seatMap: null,
  },
  {
    id: stadiumEventId,
    venueId: "a2050000-0000-4000-8000-000000000204",
    title: "Trận cầu VENTIX",
    venue: "Sân vận động VENTIX",
    capacity: stadiumSeats.reduce((sum, seats) => sum + seats, 0),
    seatMap: "stadium",
  },
] as const;

type Fixture = (typeof fixtures)[number];

async function createClasses(tx: Prisma.TransactionClient, fixture: Fixture) {
  const eventId = fixture.id;
  const classes =
    fixture.seatMap === "stadium"
      ? stadiumSeats.map((capacity, index) => ({
          name: `Tầng ${index + 1}`,
          capacity,
          kind: "SEATED",
          priceVnd: STADIUM_PRICES[index] ?? 300_000,
        }))
      : fixture.seatMap === "hall"
        ? [
            { name: "Khu A", capacity: 5000, kind: "SEATED", priceVnd: 350000 },
            { name: "Khu B", capacity: 5000, kind: "SEATED", priceVnd: 200000 },
          ]
        : [{ name: "Vé vào cửa", capacity: fixture.capacity, kind: "GA", priceVnd: 100000 }];
  return Promise.all(
    classes.map((ticketClass) => tx.ticketClass.create({ data: { eventId, ...ticketClass } })),
  );
}

function hallLayout(classIds: readonly string[]): SeatMapLayout {
  return {
    zones: classIds.map((ticketClassId, index) => ({
      name: `Khu ${String.fromCharCode(65 + index)}`,
      blocks: [
        {
          name: "Khán đài",
          rows: Array.from({ length: 50 }, (_, row) => ({
            label: String(row + 1),
            seats: 100,
            ticket_class_id: ticketClassId,
          })),
        },
      ],
    })),
  };
}

export async function seedEvents(db: PrismaService): Promise<number> {
  const organizer = new OrganizerRepository(db);
  const lifecycle = new EventLifecycleRepository(db);
  const now = Date.now();

  return db.$transaction(
    async (tx) => {
      let created = 0;
      for (const [index, fixture] of fixtures.entries()) {
        const startAt = new Date(now + (14 + index * 7) * day);
        await tx.venue.createMany({
          data: {
            id: fixture.venueId,
            organizerId,
            name: fixture.venue,
            address: "Hà Nội (địa điểm mẫu)",
            capacity: fixture.capacity,
          },
          skipDuplicates: true,
        });
        const event = await tx.event.createMany({
          data: {
            id: fixture.id,
            organizerId,
            venueId: fixture.venueId,
            title: fixture.title,
            description: "Sự kiện mẫu để kiểm thử VENTIX.",
            startAt,
            endAt: new Date(startAt.getTime() + 3 * 60 * 60 * 1000),
          },
          skipDuplicates: true,
        });
        if (!event.count) continue;

        const classes = await createClasses(tx, fixture);
        await tx.salePhase.create({
          data: {
            eventId: fixture.id,
            startsAt: new Date(now - day),
            endsAt: startAt,
            queueEnabled: fixture.seatMap !== null,
            admitRate: 100,
            perUserLimit: 4,
          },
        });
        if (fixture.seatMap !== null) {
          const classIds = classes.map((ticketClass) => ticketClass.id);
          const { layout } = parseSeatMapLayout(
            fixture.seatMap === "stadium" ? stadiumLayout(classIds) : hallLayout(classIds),
          );
          await organizer.createSeatMap(tx, organizerId, fixture.id, layout);
        }
        const pending = await lifecycle.submit(tx, organizerId, fixture.id, 0);
        const approved = await lifecycle.decide(tx, organizerId, fixture.id, adminId, {
          version: pending.version,
          decision: "APPROVED",
        });
        await lifecycle.publish(tx, organizerId, fixture.id, approved.version);
        created++;
      }
      return created;
    },
    { timeout: 30_000 },
  );
}
