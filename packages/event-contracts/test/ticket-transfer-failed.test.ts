import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { newMessage, parseMessage, TICKET_TRANSFER_FAILURE_REASONS, topicOf, Topics } from "../src";

const failed = (overrides: Record<string, unknown> = {}) =>
  newMessage("TicketTransferFailed", {
    resale_order_id: randomUUID(),
    listing_id: randomUUID(),
    ticket_id: randomUUID(),
    reason: "NOT_OWNER",
    ...overrides,
  });

describe("S-405 TicketTransferFailed contract (proposal)", () => {
  it.each(TICKET_TRANSFER_FAILURE_REASONS)("accepts reason %s on ticket.events", (reason) => {
    const message = failed({ reason });
    expect(parseMessage(message)).toEqual(message);
    expect(topicOf.TicketTransferFailed).toBe(Topics.TICKET_EVENTS);
  });

  it("rejects unknown reasons, missing references and other versions", () => {
    expect(() => parseMessage(failed({ reason: "BECAUSE" }))).toThrow();
    expect(() => parseMessage(failed({ listing_id: undefined }))).toThrow();
    expect(() => parseMessage(failed({ ticket_id: "nope" }))).toThrow();
    expect(() => parseMessage({ ...failed(), version: 2 })).toThrow();
  });

  it("leaves TicketTransferred unchanged", () => {
    const ok = newMessage("TicketTransferred", {
      ticket_id: randomUUID(),
      from_user_id: randomUUID(),
      to_user_id: randomUUID(),
      secret_version: 2,
      resale_order_id: randomUUID(),
    });
    expect(parseMessage(ok)).toEqual(ok);
  });
});
