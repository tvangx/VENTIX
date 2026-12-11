import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { newMessage, ORGANIZER_PAYOUT_TRANSITIONS, parseMessage, topicOf, Topics } from "../src";

const status = (overrides: Record<string, unknown> = {}) =>
  newMessage("OrganizerPayoutStatusChanged", {
    transition_id: randomUUID(),
    transition: "PAID",
    payout_id: randomUUID(),
    organizer_id: randomUUID(),
    event_id: randomUUID(),
    event_title: "Đêm nhạc",
    recipient_user_id: randomUUID(),
    payout_amount_vnd: 95000,
    ...overrides,
  });

describe("ADR-0030 additive finance notification contracts", () => {
  it.each(ORGANIZER_PAYOUT_TRANSITIONS)("accepts organizer payout transition %s", (transition) => {
    const message = status({ transition });
    expect(parseMessage(message)).toEqual(message);
    expect(topicOf.OrganizerPayoutStatusChanged).toBe(Topics.PAYMENT_EVENTS);
  });

  it("accepts a null event title and rejects unknown transitions or fractional money", () => {
    expect(() => parseMessage(status({ event_title: null }))).not.toThrow();
    expect(() => parseMessage(status({ transition: "REFUNDED" }))).toThrow();
    expect(() => parseMessage(status({ payout_amount_vnd: 1.5 }))).toThrow();
    expect(() => parseMessage(status({ recipient_user_id: "x" }))).toThrow();
  });

  it("validates OrganizerClawbackCreated", () => {
    const message = newMessage("OrganizerClawbackCreated", {
      clawback_id: randomUUID(),
      payout_id: randomUUID(),
      organizer_id: randomUUID(),
      event_id: randomUUID(),
      event_title: null,
      recipient_user_id: randomUUID(),
      amount_vnd: 50000,
    });
    expect(parseMessage(message)).toEqual(message);
    expect(topicOf.OrganizerClawbackCreated).toBe(Topics.PAYMENT_EVENTS);
    expect(() => parseMessage({ ...message, data: { ...message.data, amount_vnd: -1 } })).toThrow();
  });

  it("validates ResalePayoutAccountRequired on resale.events", () => {
    const data = {
      payout_id: randomUUID(),
      resale_order_id: randomUUID(),
      listing_id: randomUUID(),
      seller_id: randomUUID(),
      amount_vnd: 100000,
    };
    const message = newMessage("ResalePayoutAccountRequired", data);
    expect(parseMessage(message)).toEqual(message);
    expect(topicOf.ResalePayoutAccountRequired).toBe(Topics.RESALE_EVENTS);
    expect(() => parseMessage({ ...message, data: { ...data, seller_id: undefined } })).toThrow();
  });
});
