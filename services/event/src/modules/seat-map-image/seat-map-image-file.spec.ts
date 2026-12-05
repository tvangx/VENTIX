import {
  SEAT_MAP_IMAGE_MAX_EDGE,
  isSeatMapImageKeyOf,
  newSeatMapImageKey,
  seatMapStagingKey,
} from "./seat-map-image-file";

const EVENT = "0b9b7a3e-4c1d-4e2f-9a6b-1d2c3e4f5a6b";
const OTHER = "5a1f0c3e-7b2d-4c8e-9f10-a1b2c3d4e5f6";
const UPLOAD = "7f1d6c2a-3b4e-4a5f-8c9d-0e1f2a3b4c5d";

describe("seat map image keys", () => {
  it("caps the long edge at 4096 px", () => {
    expect(SEAT_MAP_IMAGE_MAX_EDGE).toBe(4096);
  });

  it("builds a lowercase staging key under staging/seat-maps", () => {
    expect(seatMapStagingKey(EVENT.toUpperCase(), UPLOAD.toUpperCase())).toBe(
      `staging/seat-maps/${EVENT}/${UPLOAD}`,
    );
  });

  it("generates unique public keys bound to the event", () => {
    const first = newSeatMapImageKey(EVENT);
    expect(first).toMatch(new RegExp(`^public/seat-maps/${EVENT}/[0-9a-f-]{36}\\.webp$`));
    expect(newSeatMapImageKey(EVENT)).not.toBe(first);
    expect(isSeatMapImageKeyOf(EVENT, first)).toBe(true);
  });

  it("only accepts keys of the same event", () => {
    const key = `public/seat-maps/${EVENT}/${UPLOAD}.webp`;
    expect(isSeatMapImageKeyOf(EVENT, key)).toBe(true);
    expect(isSeatMapImageKeyOf(OTHER, key)).toBe(false);
    expect(isSeatMapImageKeyOf(EVENT, `public/events/${EVENT}/${UPLOAD}.webp`)).toBe(false);
    expect(isSeatMapImageKeyOf(EVENT, `staging/seat-maps/${EVENT}/${UPLOAD}`)).toBe(false);
    expect(isSeatMapImageKeyOf(EVENT, `${key}/../x`)).toBe(false);
    expect(isSeatMapImageKeyOf(EVENT, `public/seat-maps/${EVENT}/${UPLOAD}_thumb.webp`)).toBe(
      false,
    );
  });
});
