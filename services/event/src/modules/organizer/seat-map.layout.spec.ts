import { backgroundKeyOf, gaClassIdsOf, parseSeatMapLayout } from "./seat-map.layout";

const ticketClassId = "00000000-0000-4000-8000-000000000001";

describe("seat map layout", () => {
  const layout = {
    zones: [
      {
        name: "A",
        blocks: [{ name: "B", rows: [{ label: "R", seats: 10, ticket_class_id: ticketClassId }] }],
      },
    ],
  };

  it("counts valid seats", () => {
    expect(parseSeatMapLayout(layout).seatCount).toBe(10);
  });

  it("rejects duplicate labels, unknown fields and excessive seats", () => {
    expect(() => parseSeatMapLayout({ zones: [layout.zones[0], layout.zones[0]] })).toThrow();
    expect(() => parseSeatMapLayout({ ...layout, extra: true })).toThrow();
    expect(() =>
      parseSeatMapLayout({
        zones: [
          {
            name: "A",
            blocks: [{ name: "B", rows: [{ ...layout.zones[0].blocks[0].rows[0], seats: 1001 }] }],
          },
        ],
      }),
    ).toThrow();
  });

  describe("ga_areas", () => {
    const otherClassId = "00000000-0000-4000-8000-000000000002";
    const area = { name: "Khu đứng A", ticket_class_id: ticketClassId };

    it("accepts a standing-only event with no zones and counts no seats", () => {
      expect(parseSeatMapLayout({ zones: [], ga_areas: [area] })).toEqual({
        layout: { zones: [], ga_areas: [area] },
        seatCount: 0,
      });
    });

    it("accepts standing areas next to seated zones", () => {
      const parsed = parseSeatMapLayout({
        ...layout,
        ga_areas: [{ name: "Fanzone", ticket_class_id: otherClassId }],
      });
      expect(parsed.seatCount).toBe(10);
      expect(gaClassIdsOf(parsed.layout)).toEqual([otherClassId]);
    });

    it("keeps layouts without ga_areas valid", () => {
      expect(gaClassIdsOf(parseSeatMapLayout(layout).layout)).toEqual([]);
    });

    it("rejects a layout with neither zones nor standing areas", () => {
      expect(() => parseSeatMapLayout({ zones: [] })).toThrow();
      expect(() => parseSeatMapLayout({ zones: [], ga_areas: [] })).toThrow();
    });

    it("rejects duplicate names across zones and standing areas", () => {
      expect(() => parseSeatMapLayout({ ...layout, ga_areas: [{ ...area, name: "A" }] })).toThrow(
        expect.objectContaining({ code: "DUPLICATE_SEAT_MAP_LABEL" }),
      );
      expect(() =>
        parseSeatMapLayout({
          zones: [],
          ga_areas: [area, { name: area.name, ticket_class_id: otherClassId }],
        }),
      ).toThrow(expect.objectContaining({ code: "DUPLICATE_SEAT_MAP_LABEL" }));
    });

    it("rejects one GA class bound to two areas", () => {
      expect(() =>
        parseSeatMapLayout({ zones: [], ga_areas: [area, { ...area, name: "Khu đứng B" }] }),
      ).toThrow(expect.objectContaining({ code: "DUPLICATE_GA_CLASS" }));
    });

    it("rejects malformed areas", () => {
      expect(() => parseSeatMapLayout({ zones: [], ga_areas: [{ name: "X" }] })).toThrow();
      expect(() =>
        parseSeatMapLayout({ zones: [], ga_areas: [{ ...area, ticket_class_id: "nope" }] }),
      ).toThrow();
      expect(() =>
        parseSeatMapLayout({ zones: [], ga_areas: [{ ...area, extra: true }] }),
      ).toThrow();
    });
  });

  describe("placement", () => {
    const canvas = { width: 1000, height: 800 };
    const box = { shape: "rect", x: 100, y: 100, width: 200, height: 100 };
    const points = [
      [0, 0],
      [1000, 0],
      [500, 800],
    ];
    const polygon = { shape: { polygon: points } };
    const gaArea = { name: "Fanzone", ticket_class_id: "00000000-0000-4000-8000-000000000002" };

    function placed(position: object = box, extra: object = { canvas }) {
      const [zone] = layout.zones;
      return { ...extra, zones: [{ ...zone, blocks: [{ ...zone.blocks[0], position }] }] };
    }

    function rejects(value: unknown, code = "INVALID_PLACEMENT") {
      expect(() => parseSeatMapLayout(value)).toThrow(expect.objectContaining({ code }));
    }

    it("keeps stage, rect, ellipse and polygon placements unchanged", () => {
      const value = {
        ...placed({ ...box, rotation: -15 }),
        stage: { ...box, shape: "ellipse" },
        ga_areas: [{ ...gaArea, position: polygon }],
      };
      expect(parseSeatMapLayout(value)).toEqual({ layout: value, seatCount: 10 });
    });

    it("accepts a stage or a canvas without area positions", () => {
      expect(() => parseSeatMapLayout({ ...layout, canvas, stage: box })).not.toThrow();
      expect(() => parseSeatMapLayout({ ...layout, canvas })).not.toThrow();
    });

    it("accepts a box touching the canvas edges", () => {
      const full = { shape: "rect", x: 0, y: 0, ...canvas };
      expect(() => parseSeatMapLayout(placed(full))).not.toThrow();
    });

    it("requires a canvas for any placement", () => {
      rejects(placed(box, {}));
      rejects({ ...layout, stage: box });
    });

    it("rejects placements outside the canvas", () => {
      rejects(placed({ ...box, x: 801 }));
      rejects(placed({ ...box, y: 701 }));
      rejects(placed({ ...box, x: -1 }));
      rejects(placed({ shape: { polygon: [...points, [1001, 0]] } }));
      rejects(placed({ shape: { polygon: [...points, [0, 801]] } }));
      rejects({ ...layout, canvas, stage: { ...box, width: 901 } });
    });

    it("rejects malformed canvas and shapes", () => {
      rejects({ ...layout, canvas: { width: 10001, height: 800 } });
      rejects({ ...layout, canvas: { width: 0, height: 800 } });
      rejects(placed({ ...box, width: 0 }));
      rejects(placed({ ...box, rotation: 361 }));
      rejects(placed({ ...box, shape: "arc" }));
      rejects(placed({ shape: "rect", x: 1, y: 1 }));
      rejects(placed({ shape: { polygon: points.slice(0, 2) } }));
      rejects(placed({ shape: { polygon: Array.from({ length: 51 }, () => [1, 1]) } }));
      rejects(placed({ ...polygon, x: 1 }));
    });

    it("rejects positions on only some areas", () => {
      rejects({ ...placed(), ga_areas: [gaArea] }, "PARTIAL_PLACEMENT");
      rejects({ ...layout, canvas, ga_areas: [{ ...gaArea, position: box }] }, "PARTIAL_PLACEMENT");
    });

    it("reports INVALID_SEAT_MAP when other fields are also invalid", () => {
      rejects({ ...placed({ ...box, width: 0 }), extra: true }, "INVALID_SEAT_MAP");
    });
  });
});

describe("seat map background (#106)", () => {
  const eventId = "0b9b7a3e-4c1d-4e2f-9a6b-1d2c3e4f5a6b";
  const imageKey = `public/seat-maps/${eventId}/7f1d6c2a-3b4e-4a5f-8c9d-0e1f2a3b4c5d.webp`;
  const canvas = { width: 1000, height: 800 };
  const background = { image_key: imageKey, x: 0, y: 0, width: 1000, height: 800, opacity: 0.5 };
  const base = {
    zones: [
      {
        name: "A",
        blocks: [{ name: "B", rows: [{ label: "R", seats: 10, ticket_class_id: ticketClassId }] }],
      },
    ],
  };

  function rejects(value: unknown) {
    expect(() => parseSeatMapLayout(value)).toThrow(
      expect.objectContaining({ code: "INVALID_BACKGROUND", status: 400 }),
    );
  }

  it("keeps layouts without a background valid and unchanged", () => {
    expect(parseSeatMapLayout(base).layout).toEqual(base);
    expect(backgroundKeyOf(base)).toBeNull();
  });

  it("accepts a background inside the canvas, including opacity 0 and 1", () => {
    for (const opacity of [0, 0.25, 1]) {
      const value = { ...base, canvas, background: { ...background, opacity } };
      expect(parseSeatMapLayout(value).layout).toEqual(value);
    }
    const partial = { ...background, x: 100, y: 50, width: 400, height: 300 };
    expect(() => parseSeatMapLayout({ ...base, canvas, background: partial })).not.toThrow();
    expect(backgroundKeyOf({ ...base, canvas, background })).toBe(imageKey);
  });

  it("composes with stage and positions", () => {
    const box = { shape: "rect", x: 10, y: 10, width: 100, height: 50 };
    const [zone] = base.zones;
    const value = {
      canvas,
      background,
      stage: box,
      zones: [{ ...zone, blocks: [{ ...zone.blocks[0], position: box }] }],
    };
    expect(() => parseSeatMapLayout(value)).not.toThrow();
  });

  it("requires a canvas", () => {
    rejects({ ...base, background });
  });

  it("rejects a background that leaves the canvas", () => {
    rejects({ ...base, canvas, background: { ...background, x: 1 } });
    rejects({ ...base, canvas, background: { ...background, y: 1 } });
    rejects({ ...base, canvas, background: { ...background, width: 1001 } });
    rejects({ ...base, canvas, background: { ...background, height: 801 } });
    rejects({ ...base, canvas, background: { ...background, x: -1 } });
  });

  it("rejects non-positive size and out-of-range opacity", () => {
    rejects({ ...base, canvas, background: { ...background, width: 0 } });
    rejects({ ...base, canvas, background: { ...background, height: -5 } });
    rejects({ ...base, canvas, background: { ...background, opacity: 1.01 } });
    rejects({ ...base, canvas, background: { ...background, opacity: -0.01 } });
  });

  it("rejects missing fields, unknown fields and malformed image keys", () => {
    const withoutOpacity: Partial<typeof background> = { ...background };
    delete withoutOpacity.opacity;
    rejects({ ...base, canvas, background: withoutOpacity });
    rejects({ ...base, canvas, background: { ...background, extra: true } });
    rejects({ ...base, canvas, background: { ...background, image_key: "public/events/x.webp" } });
    rejects({
      ...base,
      canvas,
      background: { ...background, image_key: `public/seat-maps/${eventId}/../../x.webp` },
    });
    rejects({
      ...base,
      canvas,
      background: { ...background, image_key: `staging/seat-maps/${eventId}/${eventId}` },
    });
    rejects({ ...base, canvas, background: null });
  });

  it("does not hide other layout errors behind INVALID_BACKGROUND", () => {
    expect(() =>
      parseSeatMapLayout({ ...base, canvas, background, zones: [{ name: "A", blocks: [] }] }),
    ).toThrow(expect.objectContaining({ code: "INVALID_SEAT_MAP" }));
  });
});

describe("seat map model_3d (ADR-0039)", () => {
  const rows = [{ label: "A", seats: 2, ticket_class_id: ticketClassId }];
  const base = {
    zones: [
      { name: "Tầng 1", blocks: ["101", "102"].map((name) => ({ name, rows })) },
      { name: "Tầng 2", blocks: [{ name: "101", rows }] },
    ],
  };
  const stand = { mesh: "stand_101", zone: "Tầng 1", block: "101" };
  const parse = (model_3d: unknown) => parseSeatMapLayout({ ...base, model_3d });
  const rejects = (model_3d: unknown) =>
    expect(() => parse(model_3d)).toThrow(expect.objectContaining({ code: "INVALID_MODEL_3D" }));

  it("keeps a mapping that covers all or only some blocks", () => {
    const model = {
      key: "football-stadium",
      stands: [stand, { mesh: "stand_201", zone: "Tầng 2", block: "101" }],
    };
    expect(parse(model).layout.model_3d).toEqual(model);
    expect(parseSeatMapLayout(base).layout).not.toHaveProperty("model_3d");
  });

  it("rejects unknown blocks and meshes or blocks mapped twice", () => {
    rejects({ key: "football-stadium", stands: [{ ...stand, block: "999" }] });
    rejects({ key: "football-stadium", stands: [{ ...stand, zone: "Tầng 2", block: "102" }] });
    rejects({ key: "football-stadium", stands: [stand, { ...stand, block: "102" }] });
    rejects({ key: "football-stadium", stands: [stand, { ...stand, mesh: "stand_102" }] });
  });

  it("rejects urls, empty mappings and unknown fields", () => {
    rejects({ key: "https://example.com/x.glb", stands: [stand] });
    rejects({ key: "football-stadium", stands: [] });
    rejects({ key: "football-stadium", stands: [{ ...stand, mesh: "../x" }] });
    rejects({ key: "football-stadium", stands: [stand], url: "x" });
    rejects(null);
  });
});
