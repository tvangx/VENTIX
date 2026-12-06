import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { newMessage, parseMessage, RESALE_ESCROW_RELEASE_REASONS, topicOf, Topics } from "../src";

const released = (overrides: Record<string, unknown> = {}) =>
  newMessage("ResaleEscrowReleased", {
    escrow_id: randomUUID(),
    resale_order_id: randomUUID(),
    listing_id: randomUUID(),
    payment_id: randomUUID(),
    seller_id: randomUUID(),
    amount_vnd: 120000,
    reason: "EVENT_ENDED",
    ...overrides,
  });

describe("S-501 ResaleEscrowReleased contract", () => {
  it.each(RESALE_ESCROW_RELEASE_REASONS)("accepts reason %s on resale.events", (reason) => {
    const message = released({ reason });
    expect(parseMessage(message)).toEqual(message);
    expect(topicOf.ResaleEscrowReleased).toBe(Topics.RESALE_EVENTS);
  });

  it("rejects unknown reasons, fractional money and missing references", () => {
    expect(() => parseMessage(released({ reason: "BECAUSE" }))).toThrow();
    expect(() => parseMessage(released({ amount_vnd: 1.5 }))).toThrow();
    expect(() => parseMessage(released({ seller_id: undefined }))).toThrow();
    expect(() => parseMessage({ ...released(), version: 2 })).toThrow();
  });
});
