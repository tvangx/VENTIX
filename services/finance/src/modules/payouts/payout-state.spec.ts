import { canTransitionPayout, resolveReleaseHoldTarget } from "./payout-state";

describe("Payout state machine (T-406)", () => {
  it("allows valid transitions for PENDING_APPROVAL, APPROVED, and ON_HOLD", () => {
    expect(canTransitionPayout("PENDING_APPROVAL", "APPROVED", false)).toBe(true);
    expect(canTransitionPayout("PENDING_APPROVAL", "REJECTED", false)).toBe(true);
    expect(canTransitionPayout("PENDING_APPROVAL", "ON_HOLD", false)).toBe(true);
    expect(canTransitionPayout("PENDING_APPROVAL", "CANCELLED", false)).toBe(true);
    expect(canTransitionPayout("PENDING_APPROVAL", "PAID", false)).toBe(false);

    expect(canTransitionPayout("APPROVED", "PAID", true)).toBe(true);
    expect(canTransitionPayout("APPROVED", "ON_HOLD", true)).toBe(true);
    expect(canTransitionPayout("APPROVED", "CANCELLED", true)).toBe(true);
    expect(canTransitionPayout("APPROVED", "REJECTED", true)).toBe(false);

    expect(resolveReleaseHoldTarget(false)).toBe("PENDING_APPROVAL");
    expect(resolveReleaseHoldTarget(true)).toBe("APPROVED");
    expect(canTransitionPayout("ON_HOLD", "PENDING_APPROVAL", false)).toBe(true);
    expect(canTransitionPayout("ON_HOLD", "APPROVED", false)).toBe(false);
    expect(canTransitionPayout("ON_HOLD", "APPROVED", true)).toBe(true);
    expect(canTransitionPayout("ON_HOLD", "PENDING_APPROVAL", true)).toBe(false);
    expect(canTransitionPayout("ON_HOLD", "CANCELLED", false)).toBe(true);
    expect(canTransitionPayout("ON_HOLD", "CANCELLED", true)).toBe(true);
    expect(canTransitionPayout("ON_HOLD", "PAID", true)).toBe(false);
  });

  it("blocks every transition out of terminal statuses", () => {
    for (const terminal of ["PAID", "REJECTED", "CANCELLED"] as const) {
      for (const target of [
        "PENDING_APPROVAL",
        "APPROVED",
        "ON_HOLD",
        "PAID",
        "REJECTED",
        "CANCELLED",
      ] as const) {
        expect(canTransitionPayout(terminal, target, true)).toBe(false);
        expect(canTransitionPayout(terminal, target, false)).toBe(false);
      }
    }
  });
});
