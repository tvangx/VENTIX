import { newPickupCode, parsePickupCode, pickupQr } from "./pickup-code";

describe("pickup code", () => {
  it("reads back the QR and the hand typed code", () => {
    for (let i = 0; i < 200; i += 1) {
      const code = newPickupCode();
      expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{10}$/);
      expect(parsePickupCode(pickupQr(code))).toBe(code);
      expect(parsePickupCode(` ${code.slice(0, 5).toLowerCase()}-${code.slice(5)} `)).toBe(code);
    }
    expect(parsePickupCode("ABCDE-O1IL2")).toBe("ABCDE01112");
  });

  it.each(["", "ABCDE", "ABCDE12345X", "ABCDEU1234", '{"version":1,"ticket_id":"x"}'])(
    "rejects %s",
    (text) => expect(parsePickupCode(text)).toBeNull(),
  );
});
