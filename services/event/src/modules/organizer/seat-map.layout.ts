import { ProblemException } from "@ticketing/common";
import { z } from "zod";
import { SEAT_MAP_IMAGE_KEY } from "../seat-map-image/seat-map-image-file";

const name = z.string().trim().min(1).max(128);
const row = z
  .object({
    label: z.string().trim().min(1).max(16),
    seats: z.number().int().min(1).max(1000),
    ticket_class_id: z.string().uuid(),
  })
  .strict();
const MAX_CANVAS = 10000;
const length = z.number().positive().max(MAX_CANVAS);
const coordinate = z.number().min(0).max(MAX_CANVAS);
const canvas = z.object({ width: length, height: length }).strict();
const boxPlacement = z
  .object({
    shape: z.enum(["rect", "ellipse"]),
    x: coordinate,
    y: coordinate,
    width: length,
    height: length,
    rotation: z.number().min(-360).max(360).optional(),
  })
  .strict();
const point = z.tuple([coordinate, coordinate]);
const polygonPlacement = z
  .object({ shape: z.object({ polygon: z.array(point).min(3).max(50) }).strict() })
  .strict();
const placement = z.union([boxPlacement, polygonPlacement]);
const block = z
  .object({ name, rows: z.array(row).min(1).max(200), position: placement.optional() })
  .strict();
const zone = z.object({ name, blocks: z.array(block).min(1).max(100) }).strict();
const gaArea = z
  .object({ name, ticket_class_id: z.string().uuid(), position: placement.optional() })
  .strict();
const background = z
  .object({
    image_key: z.string().max(512).regex(SEAT_MAP_IMAGE_KEY),
    x: coordinate,
    y: coordinate,
    width: length,
    height: length,
    opacity: z.number().min(0).max(1),
  })
  .strict();
// Mô hình 3D (ADR-0039): `key` chọn mô hình có sẵn trên web, `stands` gắn mesh khán đài với Khu.
const model3d = z
  .object({
    key: z
      .string()
      .max(64)
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
    stands: z
      .array(
        z
          .object({ mesh: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/), zone: name, block: name })
          .strict(),
      )
      .min(1)
      .max(1000),
  })
  .strict();
const layoutSchema = z
  .object({
    canvas: canvas.optional(),
    stage: placement.optional(),
    background: background.optional(),
    zones: z.array(zone).max(100),
    ga_areas: z.array(gaArea).max(100).optional(),
    model_3d: model3d.optional(),
  })
  .strict()
  .refine((value) => value.zones.length > 0 || (value.ga_areas?.length ?? 0) > 0);

export type SeatMapLayout = z.infer<typeof layoutSchema>;
type Canvas = z.infer<typeof canvas>;
type Placement = z.infer<typeof placement>;
const PLACEMENT_KEYS = new Set<string | number>(["canvas", "stage", "position"]);

export function parseSeatMapLayout(value: unknown): { layout: SeatMapLayout; seatCount: number } {
  const parsed = layoutSchema.safeParse(value);
  if (!parsed.success) {
    if (parsed.error.issues.every((issue) => issue.path[0] === "background")) {
      throw invalidBackground();
    }
    if (parsed.error.issues.every((issue) => issue.path[0] === "model_3d")) {
      throw invalidModel3d();
    }
    if (parsed.error.issues.every((issue) => issue.path.some((key) => PLACEMENT_KEYS.has(key)))) {
      throw invalidPlacement();
    }
    throw new ProblemException("INVALID_SEAT_MAP", 400, "Layout seat map không hợp lệ");
  }
  const layout = parsed.data;
  checkPlacements(layout);
  checkBackground(layout);
  checkModel3d(layout);
  const zoneNames = new Set<string>();
  let seatCount = 0;
  const gaClassIds = new Set<string>();
  for (const area of layout.ga_areas ?? []) {
    // Zone và khu đứng dùng chung một không gian tên để khán giả không nhầm lẫn khi chọn khu.
    if (zoneNames.has(area.name)) throw duplicateLayout();
    zoneNames.add(area.name);
    if (gaClassIds.has(area.ticket_class_id)) {
      throw new ProblemException(
        "DUPLICATE_GA_CLASS",
        400,
        "Mỗi hạng vé GA chỉ gắn với một khu đứng",
      );
    }
    gaClassIds.add(area.ticket_class_id);
  }
  for (const zone of layout.zones) {
    if (zoneNames.has(zone.name)) throw duplicateLayout();
    zoneNames.add(zone.name);
    const blockNames = new Set<string>();
    for (const block of zone.blocks) {
      if (blockNames.has(block.name)) throw duplicateLayout();
      blockNames.add(block.name);
      const rowLabels = new Set<string>();
      for (const row of block.rows) {
        if (rowLabels.has(row.label)) throw duplicateLayout();
        rowLabels.add(row.label);
        seatCount += row.seats;
        if (seatCount > 100000) {
          throw new ProblemException("SEAT_MAP_TOO_LARGE", 400, "Seat map vượt 100.000 ghế");
        }
      }
    }
  }
  return { layout, seatCount };
}

/** Khóa ảnh nền của layout đã lưu; `null` nếu không có hoặc layout cũ không hợp lệ hình thức. */
export function backgroundKeyOf(layout: unknown): string | null {
  const key = (layout as { background?: { image_key?: unknown } } | null)?.background?.image_key;
  return typeof key === "string" && SEAT_MAP_IMAGE_KEY.test(key) ? key : null;
}

export function gaClassIdsOf(layout: SeatMapLayout): string[] {
  return (layout.ga_areas ?? []).map((area) => area.ticket_class_id);
}

/** Vị trí không bắt buộc, nhưng đã đặt thì phải đặt hết mọi Khu và khu đứng. */
function checkPlacements(layout: SeatMapLayout) {
  const areas = [...layout.zones.flatMap((zone) => zone.blocks), ...(layout.ga_areas ?? [])];
  const positions = areas.flatMap((area) => (area.position ? [area.position] : []));
  if (positions.length > 0 && positions.length < areas.length) {
    throw new ProblemException(
      "PARTIAL_PLACEMENT",
      400,
      "Phải đặt vị trí cho tất cả Khu và khu đứng, hoặc không đặt cái nào",
    );
  }
  const placements = layout.stage ? [layout.stage, ...positions] : positions;
  const bounds = layout.canvas;
  if (placements.length === 0) return;
  if (!bounds || placements.some((item) => !fitsCanvas(item, bounds))) throw invalidPlacement();
}

/** Ảnh nền nằm gọn trong canvas theo tọa độ canvas (không xoay); không canvas thì không có gốc tọa độ. */
function checkBackground(layout: SeatMapLayout) {
  const bg = layout.background;
  if (!bg) return;
  const bounds = layout.canvas;
  if (!bounds || bg.x + bg.width > bounds.width || bg.y + bg.height > bounds.height) {
    throw invalidBackground();
  }
}

/** Mỗi mesh và mỗi Khu chỉ gắn một lần, Khu phải có trong layout. Khu chưa gắn thì chỉ có ở sơ đồ 2D. */
function checkModel3d(layout: SeatMapLayout) {
  if (!layout.model_3d) return;
  const id = (zone: string, block: string) => JSON.stringify([zone, block]);
  const unmapped = new Set(
    layout.zones.flatMap((zone) => zone.blocks.map((block) => id(zone.name, block.name))),
  );
  const meshes = new Set<string>();
  for (const { mesh, zone, block } of layout.model_3d.stands) {
    if (meshes.has(mesh) || !unmapped.delete(id(zone, block))) throw invalidModel3d();
    meshes.add(mesh);
  }
}

// rect/ellipse chỉ kiểm khung trước khi xoay: góc khung sau khi xoay được phép ra ngoài canvas.
function fitsCanvas(item: Placement, bounds: Canvas) {
  if ("x" in item) {
    return item.x + item.width <= bounds.width && item.y + item.height <= bounds.height;
  }
  return item.shape.polygon.every(([x, y]) => x <= bounds.width && y <= bounds.height);
}

function invalidPlacement() {
  return new ProblemException(
    "INVALID_PLACEMENT",
    400,
    "Canvas hoặc vị trí, hình dạng trên sơ đồ không hợp lệ",
  );
}

function invalidBackground() {
  return new ProblemException(
    "INVALID_BACKGROUND",
    400,
    "Ảnh nền sơ đồ không hợp lệ (cần canvas, tọa độ trong canvas, kích thước > 0, opacity 0–1)",
  );
}

function invalidModel3d() {
  return new ProblemException(
    "INVALID_MODEL_3D",
    400,
    "Mô hình 3D không hợp lệ (mỗi mesh và mỗi Khu chỉ gắn một lần, Khu phải có trong sơ đồ)",
  );
}

function duplicateLayout() {
  return new ProblemException(
    "DUPLICATE_SEAT_MAP_LABEL",
    400,
    "Tên zone, khu đứng, block hoặc row bị trùng",
  );
}
