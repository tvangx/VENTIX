import type { INestApplication } from "@nestjs/common";
import type { OpenAPIObject } from "@nestjs/swagger";
import { Test } from "@nestjs/testing";
import { buildOpenApi } from "../../bootstrap";
import { OrganizerService } from "./organizer.service";
import { parseSeatMapLayout } from "./seat-map.layout";
import { SeatMapsController } from "./seat-maps.controller";

const BOX = "#/components/schemas/SeatMapBoxPlacementDto";
const POLYGON = "#/components/schemas/SeatMapPolygonPlacementDto";

describe("seat map placement OpenAPI (#117)", () => {
  let app: INestApplication;
  let schemas: NonNullable<NonNullable<OpenAPIObject["components"]>["schemas"]>;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [SeatMapsController],
      providers: [{ provide: OrganizerService, useValue: {} }],
    }).compile();
    app = module.createNestApplication();
    await app.init();
    schemas = buildOpenApi(app).components?.schemas ?? {};
  });

  afterAll(async () => {
    await app.close();
  });

  const property = (schema: string, name: string) =>
    (schemas[schema] as { properties: Record<string, unknown> }).properties[name];

  it("requires the frame of rect/ellipse but not rotation", () => {
    expect(schemas.SeatMapBoxPlacementDto).toMatchObject({
      required: ["shape", "x", "y", "width", "height"],
      additionalProperties: false,
    });
    expect(property("SeatMapBoxPlacementDto", "shape")).toMatchObject({
      enum: ["rect", "ellipse"],
    });
    expect(property("SeatMapBoxPlacementDto", "rotation")).toMatchObject({
      minimum: -360,
      maximum: 360,
    });
    expect(property("SeatMapBoxPlacementDto", "rotation")).not.toHaveProperty("default");
  });

  it("allows nothing but the shape on a polygon", () => {
    expect(schemas.SeatMapPolygonPlacementDto).toMatchObject({
      required: ["shape"],
      additionalProperties: false,
    });
    expect(
      Object.keys((schemas.SeatMapPolygonPlacementDto as { properties: object }).properties),
    ).toEqual(["shape"]);
    expect(property("SeatMapPolygonPlacementDto", "shape")).toMatchObject({
      type: "object",
      required: ["polygon"],
      additionalProperties: false,
      properties: { polygon: { type: "array", minItems: 3, maxItems: 50 } },
    });
  });

  it.each([
    ["SeatMapLayoutDto", "stage"],
    ["SeatMapBlockDto", "position"],
    ["SeatMapGaAreaDto", "position"],
  ])("describes %s.%s as one of the two placements", (schema, name) => {
    expect(property(schema, name)).toMatchObject({ oneOf: [{ $ref: BOX }, { $ref: POLYGON }] });
    expect(property(schema, name)).not.toHaveProperty("type");
    expect((schemas[schema] as { required?: string[] }).required ?? []).not.toContain(name);
  });

  describe("matches the server validation", () => {
    const withStage = (stage: object) => ({
      canvas: { width: 100, height: 100 },
      stage,
      zones: [],
      ga_areas: [
        {
          name: "Fanzone",
          ticket_class_id: "00000000-0000-4000-8000-000000000001",
          position: stage,
        },
      ],
    });
    const box = { shape: "rect", x: 0, y: 0, width: 10, height: 10 };
    const polygon = {
      shape: {
        polygon: [
          [0, 0],
          [10, 0],
          [10, 10],
        ],
      },
    };

    it("accepts a box without rotation and a bare polygon", () => {
      expect(() => parseSeatMapLayout(withStage(box))).not.toThrow();
      expect(() => parseSeatMapLayout(withStage(polygon))).not.toThrow();
    });

    it("rejects a polygon carrying box fields", () => {
      expect(() => parseSeatMapLayout(withStage({ ...polygon, rotation: 0 }))).toThrow(
        expect.objectContaining({ code: "INVALID_PLACEMENT" }),
      );
    });
  });

  it("documents the optional layout background (#106) with required fields", () => {
    expect(schemas.SeatMapBackgroundDto).toMatchObject({
      required: ["image_key", "x", "y", "width", "height", "opacity"],
    });
    expect(property("SeatMapBackgroundDto", "opacity")).toMatchObject({ minimum: 0, maximum: 1 });
    expect(schemas.SeatMapLayoutDto).not.toMatchObject({
      required: expect.arrayContaining(["background"]),
    });
    expect(property("SeatMapLayoutDto", "background")).toBeDefined();
    expect(schemas.SeatMapResponse).not.toMatchObject({
      required: expect.arrayContaining(["background_url"]),
    });
    expect(property("SeatMapResponse", "background_url")).toMatchObject({ nullable: true });
  });
});
