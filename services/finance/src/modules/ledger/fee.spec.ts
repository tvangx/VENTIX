import { allocatePlatformFee, splitPlatformFee } from "./fee";

describe("platform fee calculation and deterministic allocation (T-406)", () => {
  it("computes half-up platform fee and preserves fee + organizerShare = net", () => {
    expect(splitPlatformFee(100000n, 0.05)).toEqual({
      net: 100000n,
      platformFee: 5000n,
      organizerShare: 95000n,
    });
    expect(splitPlatformFee(100n, 0)).toEqual({
      net: 100n,
      platformFee: 0n,
      organizerShare: 100n,
    });
    expect(splitPlatformFee(100n, 1)).toEqual({
      net: 100n,
      platformFee: 100n,
      organizerShare: 0n,
    });
    // 10 * 0.05 = 0.5 -> half-up rounds to 1
    expect(splitPlatformFee(10n, 0.05)).toEqual({
      net: 10n,
      platformFee: 1n,
      organizerShare: 9n,
    });
    // 9 * 0.05 = 0.45 -> rounds to 0
    expect(splitPlatformFee(9n, 0.05)).toEqual({
      net: 9n,
      platformFee: 0n,
      organizerShare: 9n,
    });
  });

  it("satisfies conservation property across many rates and net values", () => {
    const rates = [0, 0.01, 0.025, 0.05, 0.075, 0.0833, 0.1234, 0.5, 1];
    const amounts = [0n, 1n, 2n, 9n, 10n, 11n, 99n, 100n, 101n, 999999n, 1000000000001n];
    for (const rate of rates) {
      for (const amount of amounts) {
        const res = splitPlatformFee(amount, rate);
        expect(res.platformFee).toBeGreaterThanOrEqual(0n);
        expect(res.organizerShare).toBeGreaterThanOrEqual(0n);
        expect(res.platformFee + res.organizerShare).toBe(amount);
      }
    }
  });

  it("allocates platform fee across items so sums match total to the exact 1 VND", () => {
    // 3 items of 33 VND at 5%: total net = 99 -> 99*0.05 = 4.95 -> total fee = 5.
    // Floor per item = floor(1.65) = 1 (sum = 3); leftover = 2 distributed deterministically by id.
    const result = allocatePlatformFee(
      [
        { id: "c", netVnd: 33n },
        { id: "a", netVnd: 33n },
        { id: "b", netVnd: 33n },
      ],
      0.05,
    );
    expect(result.totalNetVnd).toBe(99n);
    expect(result.totalPlatformFeeVnd).toBe(5n);
    expect(result.totalOrganizerShareVnd).toBe(94n);

    const sumFee = result.allocations.reduce((s, x) => s + x.platformFeeVnd, 0n);
    const sumShare = result.allocations.reduce((s, x) => s + x.organizerShareVnd, 0n);
    expect(sumFee).toBe(result.totalPlatformFeeVnd);
    expect(sumShare).toBe(result.totalOrganizerShareVnd);
    for (const row of result.allocations) {
      expect(row.platformFeeVnd + row.organizerShareVnd).toBe(row.netVnd);
      expect(row.platformFeeVnd).toBeGreaterThanOrEqual(0n);
      expect(row.organizerShareVnd).toBeGreaterThanOrEqual(0n);
    }
    // Tie-breaker by id ASC: "a" and "b" receive +1, "c" stays 1.
    const byId = Object.fromEntries(result.allocations.map((r) => [r.id, r.platformFeeVnd]));
    expect(byId).toEqual({ a: 2n, b: 2n, c: 1n });
  });

  it("handles zero-net items mixed with non-zero items and extreme rates", () => {
    for (const rate of [0, 0.0001, 0.05, 0.3333, 0.9999, 1]) {
      const items = [
        { id: "1", netVnd: 0n },
        { id: "2", netVnd: 1n },
        { id: "3", netVnd: 7n },
        { id: "4", netVnd: 13n },
        { id: "5", netVnd: 99999n },
      ];
      const result = allocatePlatformFee(items, rate);
      expect(result.allocations.reduce((s, r) => s + r.platformFeeVnd, 0n)).toBe(
        result.totalPlatformFeeVnd,
      );
      expect(result.allocations.reduce((s, r) => s + r.organizerShareVnd, 0n)).toBe(
        result.totalOrganizerShareVnd,
      );
      for (const row of result.allocations) {
        expect(row.platformFeeVnd + row.organizerShareVnd).toBe(row.netVnd);
        expect(row.platformFeeVnd).toBeLessThanOrEqual(row.netVnd);
        expect(row.platformFeeVnd).toBeGreaterThanOrEqual(0n);
      }
    }
  });

  it("rejects negative net or invalid fee rate", () => {
    expect(() => splitPlatformFee(-1n, 0.05)).toThrow();
    expect(() => splitPlatformFee(100n, -0.01)).toThrow();
    expect(() => splitPlatformFee(100n, 1.01)).toThrow();
    expect(() => splitPlatformFee(100n, 0.05123)).toThrow();
  });
});
