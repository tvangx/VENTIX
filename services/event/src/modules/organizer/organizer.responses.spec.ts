import type { Event } from "../../../generated/client";
import { eventResponse } from "./organizer.responses";

const EVENT = "0b9b7a3e-4c1d-4e2f-9a6b-1d2c3e4f5a6b";
const BASE = "https://cdn.test/event-banners/";
const KEY = `public/events/${EVENT}/7f1d6c2a-3b4e-4a5f-8c9d-0e1f2a3b4c5d.webp`;

function row(bannerKey: string | null): Event {
  return {
    id: EVENT,
    organizerId: "5a1f0c3e-7b2d-4c8e-9f10-a1b2c3d4e5f6",
    venueId: "9d9d9d9d-0000-4000-8000-000000000009",
    title: "t",
    description: "d",
    bannerKey,
    status: "DRAFT",
    version: 0,
    startAt: new Date("2030-01-01T18:00:00Z"),
    endAt: new Date("2030-01-01T20:00:00Z"),
    createdAt: new Date("2029-01-01T00:00:00Z"),
    updatedAt: new Date("2029-01-01T00:00:00Z"),
  } as Event;
}

describe("eventResponse banner URLs", () => {
  it("builds banner and thumbnail URLs from the same helpers as the public catalog", () => {
    const res = eventResponse(row(KEY), BASE);
    expect(res.banner_url).toBe(`https://cdn.test/event-banners/${KEY}`);
    expect(res.thumbnail_url).toBe(
      `https://cdn.test/event-banners/${KEY.replace(/\.webp$/, "_thumb.webp")}`,
    );
    expect(res.banner_key).toBe(KEY);
  });

  it("returns null URLs without an asset base, without a banner, or for seed keys", () => {
    expect(eventResponse(row(KEY), undefined)).toMatchObject({
      banner_url: null,
      thumbnail_url: null,
    });
    expect(eventResponse(row(null), BASE)).toMatchObject({ banner_url: null, thumbnail_url: null });
    expect(eventResponse(row("seed/banners/a.jpg"), BASE)).toMatchObject({
      banner_url: null,
      thumbnail_url: null,
    });
  });
});
