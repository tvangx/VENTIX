import { skuCode, stableId } from "./import-sample-merch";
import { sampleMerchEvents } from "./sample-merch.data";

describe("T-209 merch mẫu", () => {
  it("dữ liệu sự kiện không trùng và ID khớp công thức stableId của Event", () => {
    expect(sampleMerchEvents).toHaveLength(62);
    expect(new Set(sampleMerchEvents.map((e) => e.qid)).size).toBe(sampleMerchEvents.length);
    for (const event of sampleMerchEvents) {
      expect(event.eventId).toBe(stableId("event", event.qid));
    }
  });

  it("mã SKU hợp lệ theo DTO (chữ hoa/số/gạch, ≤ 64) và ổn định", () => {
    const template = { key: "TEE" } as never;
    const code = skuCode("Q1150956", template, "XL");
    expect(code).toBe("T209-Q1150956-TEE-XL");
    expect(code).toMatch(/^[A-Z0-9]+(-[A-Z0-9]+)*$/);
    expect(code.length).toBeLessThanOrEqual(64);
    expect(stableId("sku", code)).toBe(stableId("sku", code));
    expect(stableId("sku", code)).toMatch(/^[0-9a-f-]{36}$/);
  });
});
