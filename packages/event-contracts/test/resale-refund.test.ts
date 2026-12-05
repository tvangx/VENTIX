import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  newMessage,
  parseMessage,
  RESALE_REFUND_REASONS,
  RefundCompleted,
  topicOf,
  Topics,
} from "../src";

const request = (overrides: Record<string, unknown> = {}) =>
  newMessage("ResaleRefundRequested", {
    resale_order_id: randomUUID(),
    listing_id: randomUUID(),
    payment_id: randomUUID(),
    amount_vnd: 120000,
    reason: "LATE_PAYMENT",
    ...overrides,
  });

describe("S-405 resale refund contract (#82 proposal)", () => {
  it.each(RESALE_REFUND_REASONS)("accepts reason %s on resale.events", (reason) => {
    const message = request({ reason });
    expect(parseMessage(message)).toEqual(message);
    expect(topicOf.ResaleRefundRequested).toBe(Topics.RESALE_EVENTS);
  });

  it("rejects unknown reasons, fractional/negative money and missing references", () => {
    expect(() => parseMessage(request({ reason: "BECAUSE" }))).toThrow();
    expect(() => parseMessage(request({ amount_vnd: 1.5 }))).toThrow();
    expect(() => parseMessage(request({ amount_vnd: -1 }))).toThrow();
    expect(() => parseMessage(request({ payment_id: undefined }))).toThrow();
    expect(() => parseMessage(request({ resale_order_id: "not-a-uuid" }))).toThrow();
    expect(() => parseMessage({ ...request(), version: 2 })).toThrow();
  });

  it("publishes the result on payment.events without changing RefundCompleted v1", () => {
    const completed = newMessage("ResaleRefundCompleted", {
      refund_id: randomUUID(),
      payment_id: randomUUID(),
      resale_order_id: randomUUID(),
      amount_vnd: 120000,
    });
    expect(parseMessage(completed)).toEqual(completed);
    expect(topicOf.ResaleRefundCompleted).toBe(Topics.PAYMENT_EVENTS);
    expect(() =>
      parseMessage({ ...completed, data: { ...completed.data, resale_order_id: undefined } }),
    ).toThrow();
    // v1 ORDER giữ nguyên: vẫn bắt buộc order_id, không nhận payload resale.
    expect(() => RefundCompleted.parse({ ...completed, type: "RefundCompleted" })).toThrow();
    const order = newMessage("RefundCompleted", {
      refund_id: randomUUID(),
      payment_id: randomUUID(),
      order_id: randomUUID(),
      amount_vnd: 100,
    });
    expect(parseMessage(order)).toEqual(order);
  });
});
