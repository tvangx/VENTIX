import { ProblemException } from "@ticketing/common";
import { z } from "zod";
import {
  checkRow,
  MAX_ROW_SEATS,
  overrideShape,
  rowSeats,
  rowShape,
  type RowRules,
} from "./seat-map.rows";

const name = z.string().trim().min(1).max(128);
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

/**
 * Khung layout dùng chung cho sơ đồ sự kiện (`ticket_class_id`) và mẫu của địa điểm (`tier`, #118).
 * `ref` là trường chỉ hạng bắt buộc ở hàng và khu đứng; `overrideRef` là bản tùy chọn cho từng ghế.
 */
export function layoutSchemaFor<Ref extends z.ZodRawShape, OverrideRef extends z.ZodRawShape>(
  ref: Ref,
  overrideRef: OverrideRef,
) {
  const override = z.object({ ...overrideShape, ...overrideRef }).strict();
  const row = z
    .object({ ...rowShape, ...ref, overrides: z.array(override).max(MAX_ROW_SEATS).optional() })
    .strict();
  const block = z
    .object({ name, rows: z.array(row).min(1).max(200), position: placement.optional() })
    .strict();
  const zone = z.object({ name, blocks: z.array(block).min(1).max(100) }).strict();
  const gaArea = z.object({ name, ...ref, position: placement.optional() }).strict();
  return z
    .object({
      canvas: canvas.optional(),
      stage: placement.optional(),
      zones: z.array(zone).max(100),
      ga_areas: z.array(gaArea).max(100).optional(),
    })
    .strict()
    .refine((value) => value.zones.length > 0 || (value.ga_areas?.length ?? 0) > 0);
}

const classId = z.string().uuid();
const layoutSchema = layoutSchemaFor(
  { ticket_class_id: classId },
  { ticket_class_id: classId.optional() },
);

export type SeatMapLayout = z.infer<typeof layoutSchema>;
type Canvas = z.infer<typeof canvas>;
type Placement = z.infer<typeof placement>;
const PLACEMENT_KEYS = new Set<string | number>(["canvas", "stage", "position"]);

/** Phần layout mà luật chung cần đọc, không phụ thuộc cách chỉ hạng. */
interface LayoutShape {
  canvas?: Canvas;
  stage?: Placement;
  zones: {
    name: string;
    blocks: { name: string; position?: Placement; rows: (RowRules & { label: string })[] }[];
  }[];
  ga_areas?: { name: string; position?: Placement }[];
}

/** Kiểm cú pháp rồi kiểm luật layout; trả số ghế thực sự được tạo. */
export function parseLayoutWith<Layout extends LayoutShape>(
  schema: z.ZodType<Layout, z.ZodTypeDef, unknown>,
  value: unknown,
): { layout: Layout; seatCount: number } {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    if (parsed.error.issues.every((issue) => issue.path.some((key) => PLACEMENT_KEYS.has(key)))) {
      throw invalidPlacement();
    }
    throw new ProblemException("INVALID_SEAT_MAP", 400, "Layout seat map không hợp lệ");
  }
  return { layout: parsed.data, seatCount: checkLayout(parsed.data) };
}

export function parseSeatMapLayout(value: unknown): { layout: SeatMapLayout; seatCount: number } {
  const result = parseLayoutWith<SeatMapLayout>(layoutSchema, value);
  checkGaClasses(gaClassIdsOf(result.layout));
  return result;
}

export function checkGaClasses(refs: string[]) {
  if (new Set(refs).size !== refs.length) {
    throw new ProblemException(
      "DUPLICATE_GA_CLASS",
      400,
      "Mỗi hạng vé GA chỉ gắn với một khu đứng",
    );
  }
}

function checkLayout(layout: LayoutShape): number {
  checkPlacements(layout);
  const zoneNames = new Set<string>();
  let seatCount = 0;
  for (const area of layout.ga_areas ?? []) {
    // Zone và khu đứng dùng chung một không gian tên để khán giả không nhầm lẫn khi chọn khu.
    if (zoneNames.has(area.name)) throw duplicateLayout();
    zoneNames.add(area.name);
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
        seatCount += checkRow(row);
        if (seatCount > 100000) {
          throw new ProblemException("SEAT_MAP_TOO_LARGE", 400, "Seat map vượt 100.000 ghế");
        }
        // Số ghế tự đánh không bao giờ trùng; chỉ nhãn riêng mới có thể trùng.
        if (row.overrides?.some((item) => item.label !== undefined)) checkSeatLabels(row);
      }
    }
  }
  return seatCount;
}

function checkSeatLabels(value: RowRules) {
  const shown = rowSeats(value).map((seat) => seat.label ?? String(seat.seatNo));
  if (new Set(shown).size !== shown.length) throw duplicateLayout();
}

/** Mọi hạng vé ghế được nhắc tới, kể cả trong ngoại lệ theo ghế. */
export function seatClassIdsOf(layout: SeatMapLayout): string[] {
  const rows = layout.zones.flatMap((zone) => zone.blocks.flatMap((block) => block.rows));
  const ids = rows.flatMap((item) => [
    item.ticket_class_id,
    ...(item.overrides ?? []).flatMap((entry) => entry.ticket_class_id ?? []),
  ]);
  return [...new Set(ids)];
}

export function gaClassIdsOf(layout: SeatMapLayout): string[] {
  return (layout.ga_areas ?? []).map((area) => area.ticket_class_id);
}

/** Vị trí không bắt buộc, nhưng đã đặt thì phải đặt hết mọi Khu và khu đứng. */
function checkPlacements(layout: LayoutShape) {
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

function duplicateLayout() {
  return new ProblemException(
    "DUPLICATE_SEAT_MAP_LABEL",
    400,
    "Tên zone, khu đứng, block, row hoặc nhãn ghế bị trùng",
  );
}
