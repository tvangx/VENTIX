import { parseSeatMapLayout } from "./seat-map.layout";
import { applyTierMapping, parseTemplateLayout } from "./seat-map.template";

const standard = "00000000-0000-4000-8000-000000000001";
const vip = "00000000-0000-4000-8000-000000000002";
const standing = "00000000-0000-4000-8000-000000000003";
const mapping = { T1: standard, VIP: vip, Fan: standing };

const template = () => ({
  canvas: { width: 100, height: 100 },
  zones: [
    {
      name: "Main",
      blocks: [
        {
          name: "A",
          position: { shape: "rect", x: 0, y: 0, width: 10, height: 10 },
          rows: [
            {
              label: "R",
              seats: 4,
              tier: "T1",
              removed: [2],
              overrides: [
                { index: 3, tier: "VIP" },
                { index: 4, blocked: "RESERVED" },
              ],
            },
          ],
        },
      ],
    },
  ],
  ga_areas: [
    {
      name: "Fanzone",
      tier: "Fan",
      position: { shape: "ellipse", x: 20, y: 0, width: 9, height: 9 },
    },
  ],
});

function error(code: string) {
  return expect.objectContaining({ code });
}

describe("venue seat map templates (#118)", () => {
  it("accepts tiers instead of ticket classes and lists them", () => {
    const parsed = parseTemplateLayout(template());
    expect(parsed.layout).toEqual(template());
    expect(parsed.seatCount).toBe(3);
    expect(parsed.tiers).toEqual(["T1", "VIP", "Fan"]);
  });

  it.each([
    ["a ticket class", { label: "R", seats: 1, tier: "T1", ticket_class_id: standard }],
    ["a missing tier", { label: "R", seats: 1 }],
    ["a blank tier", { label: "R", seats: 1, tier: "  " }],
    ["a tier longer than 64", { label: "R", seats: 1, tier: "x".repeat(65) }],
    ["a reserved object key", { label: "R", seats: 1, tier: "__proto__" }],
  ])("rejects a row with %s", (_name, row) => {
    const layout = { zones: [{ name: "Z", blocks: [{ name: "B", rows: [row] }] }] };
    expect(() => parseTemplateLayout(layout)).toThrow(error("INVALID_SEAT_MAP"));
  });

  it("applies the same layout rules as an event seat map", () => {
    const partial = template();
    delete (partial.ga_areas[0] as { position?: object }).position;
    expect(() => parseTemplateLayout(partial)).toThrow(error("PARTIAL_PLACEMENT"));

    const override = template();
    override.zones[0].blocks[0].rows[0].removed = [3];
    expect(() => parseTemplateLayout(override)).toThrow(error("INVALID_SEAT_OVERRIDE"));

    const duplicate = template();
    duplicate.ga_areas[0].name = "Main";
    expect(() => parseTemplateLayout(duplicate)).toThrow(error("DUPLICATE_SEAT_MAP_LABEL"));
  });

  it("rejects tiers that no mapping could satisfy", () => {
    const twice = template();
    twice.ga_areas.push({ ...twice.ga_areas[0], name: "Second" });
    expect(() => parseTemplateLayout(twice)).toThrow(error("DUPLICATE_GA_CLASS"));

    const mixed = template();
    mixed.ga_areas[0].tier = "VIP";
    expect(() => parseTemplateLayout(mixed)).toThrow(error("TIER_KIND_CONFLICT"));
  });

  it("turns a template into a valid event layout", () => {
    const result = applyTierMapping(parseTemplateLayout(template()).layout, mapping);
    const { layout, seatCount } = parseSeatMapLayout(result);
    expect(seatCount).toBe(3);
    expect(layout.zones[0].blocks[0].rows[0]).toEqual({
      label: "R",
      seats: 4,
      ticket_class_id: standard,
      removed: [2],
      overrides: [
        { index: 3, ticket_class_id: vip },
        { index: 4, blocked: "RESERVED" },
      ],
    });
    expect(layout.ga_areas?.[0]).toMatchObject({ name: "Fanzone", ticket_class_id: standing });
    expect(JSON.stringify(result)).not.toContain('"tier"');
  });

  it("lets two seated tiers share one ticket class", () => {
    const { layout } = parseTemplateLayout(template());
    const result = applyTierMapping(layout, { ...mapping, VIP: standard });
    expect(() => parseSeatMapLayout(result)).not.toThrow();
  });

  it.each([
    ["TIER_MAPPING_INCOMPLETE", { T1: standard, VIP: vip }],
    ["UNKNOWN_TIER", { ...mapping, T9: standard }],
    ["INVALID_TIER_MAPPING", { ...mapping, T1: "not-a-uuid" }],
    ["INVALID_TIER_MAPPING", { ...mapping, T1: 5 }],
    ["INVALID_TIER_MAPPING", [standard]],
  ])("answers %s for a wrong mapping", (code, value) => {
    const { layout } = parseTemplateLayout(template());
    expect(() => applyTierMapping(layout, value)).toThrow(error(code));
  });

  it("does not read inherited object members as tiers", () => {
    const named = template();
    named.zones[0].blocks[0].rows[0].tier = "toString";
    const { layout } = parseTemplateLayout(named);
    expect(() => applyTierMapping(layout, { VIP: vip, Fan: standing })).toThrow(
      error("TIER_MAPPING_INCOMPLETE"),
    );
  });
});
