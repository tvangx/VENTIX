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

describe("S-501 ResalePayoutPaid contract", () => {
  const paid = (overrides: Record<string, unknown> = {}) =>
    newMessage("ResalePayoutPaid", {
      payout_id: randomUUID(),
      resale_order_id: randomUUID(),
      listing_id: randomUUID(),
      seller_id: randomUUID(),
      amount_vnd: 114000,
      ...overrides,
    });
  it("is accepted on resale.events and validates its fields", () => {
    const message = paid();
    expect(parseMessage(message)).toEqual(message);
    expect(topicOf.ResalePayoutPaid).toBe(Topics.RESALE_EVENTS);
    expect(() => parseMessage(paid({ amount_vnd: -1 }))).toThrow();
    expect(() => parseMessage(paid({ seller_id: "x" }))).toThrow();
    expect(() => parseMessage({ ...paid(), version: 2 })).toThrow();
  });
});

describe("S-501 ResalePayoutRejected contract", () => {
  const rejected = (overrides: Record<string, unknown> = {}) =>
    newMessage("ResalePayoutRejected", {
      payout_id: randomUUID(),
      resale_order_id: randomUUID(),
      listing_id: randomUUID(),
      seller_id: randomUUID(),
      amount_vnd: 114000,
      ...overrides,
    });
  it("is accepted on resale.events, validates its fields and carries no reason", () => {
    const message = rejected();
    expect(parseMessage(message)).toEqual(message);
    expect(topicOf.ResalePayoutRejected).toBe(Topics.RESALE_EVENTS);
    expect(() => parseMessage(rejected({ amount_vnd: -1 }))).toThrow();
    expect(() => parseMessage(rejected({ seller_id: "x" }))).toThrow();
    expect(Object.keys(message.data)).not.toContain("reason");
  });
});

describe("S-501 ResalePayoutHeld contract", () => {
  const held = (overrides: Record<string, unknown> = {}) =>
    newMessage("ResalePayoutHeld", {
      hold_id: randomUUID(),
      payout_id: randomUUID(),
      resale_order_id: randomUUID(),
      listing_id: randomUUID(),
      seller_id: randomUUID(),
      amount_vnd: 114000,
      ...overrides,
    });
  it("is accepted on resale.events, needs a hold_id and carries no reason", () => {
    const message = held();
    expect(parseMessage(message)).toEqual(message);
    expect(topicOf.ResalePayoutHeld).toBe(Topics.RESALE_EVENTS);
    expect(() => parseMessage(held({ hold_id: "x" }))).toThrow();
    expect(() => parseMessage(held({ amount_vnd: -1 }))).toThrow();
    expect(Object.keys(message.data)).not.toContain("reason");
  });
});

describe("S-501 ResalePayoutResumed contract", () => {
  const resumed = (overrides: Record<string, unknown> = {}) =>
    newMessage("ResalePayoutResumed", {
      resume_id: randomUUID(),
      payout_id: randomUUID(),
      resale_order_id: randomUUID(),
      listing_id: randomUUID(),
      seller_id: randomUUID(),
      amount_vnd: 114000,
      ...overrides,
    });
  it("is accepted on resale.events and needs a resume_id", () => {
    const message = resumed();
    expect(parseMessage(message)).toEqual(message);
    expect(topicOf.ResalePayoutResumed).toBe(Topics.RESALE_EVENTS);
    expect(() => parseMessage(resumed({ resume_id: "x" }))).toThrow();
    expect(() => parseMessage(resumed({ amount_vnd: -1 }))).toThrow();
  });
});
