import { ProblemException } from "@ticketing/common";
import { z } from "zod";
import { checkGaClasses, layoutSchemaFor, parseLayoutWith } from "./seat-map.layout";

// Mẫu sơ đồ của địa điểm (#118): cùng layout với sơ đồ sự kiện, nhưng chỉ hạng bằng nhãn `tier`
// vì mẫu chưa gắn với hạng vé của sự kiện nào.

export const MAX_TIER_LENGTH = 64;
// Hai tên này bị bộ chuyển đổi body loại khỏi object, nên không ghép được ở `tier_mapping`.
const RESERVED_TIERS = new Set(["__proto__", "constructor"]);
const tier = z
  .string()
  .trim()
  .min(1)
  .max(MAX_TIER_LENGTH)
  .refine((value) => !RESERVED_TIERS.has(value));
const templateSchema = layoutSchemaFor({ tier }, { tier: tier.optional() });

export type TemplateLayout = z.infer<typeof templateSchema>;

export function parseTemplateLayout(value: unknown) {
  const { layout, seatCount } = parseLayoutWith<TemplateLayout>(templateSchema, value);
  const seated = seatTiersOf(layout);
  const standing = (layout.ga_areas ?? []).map((area) => area.tier);
  // Mỗi tier ghép đúng một hạng vé, nên hai luật dưới đây phải đúng ngay từ lúc lưu mẫu.
  checkGaClasses(standing);
  if (standing.some((name) => seated.has(name))) {
    throw new ProblemException(
      "TIER_KIND_CONFLICT",
      400,
      "Một tier không thể vừa dùng cho ghế ngồi vừa dùng cho khu đứng",
    );
  }
  return { layout, seatCount, tiers: [...seated, ...standing] };
}

function seatTiersOf(layout: TemplateLayout): Set<string> {
  const rows = layout.zones.flatMap((zone) => zone.blocks.flatMap((block) => block.rows));
  return new Set(
    rows.flatMap((row) => [row.tier, ...(row.overrides ?? []).flatMap((item) => item.tier ?? [])]),
  );
}

/**
 * Thay mọi `tier` bằng hạng vé theo `tierMapping`. Kết quả vẫn phải qua `parseSeatMapLayout`
 * và kiểm tra hạng vé của sự kiện như sơ đồ gửi trực tiếp.
 */
export function applyTierMapping(layout: TemplateLayout, tierMapping: unknown) {
  const mapping = parseTierMapping(tierMapping);
  const used = new Set([...seatTiersOf(layout), ...(layout.ga_areas ?? []).map((a) => a.tier)]);
  const missing = [...used].filter((name) => !mapping.has(name));
  if (missing.length > 0) {
    throw new ProblemException(
      "TIER_MAPPING_INCOMPLETE",
      400,
      `Chưa chọn hạng vé cho tier: ${missing.join(", ")}`,
    );
  }
  const unknown = [...mapping.keys()].filter((name) => !used.has(name));
  if (unknown.length > 0) {
    throw new ProblemException(
      "UNKNOWN_TIER",
      400,
      `Mẫu không có tier: ${unknown.join(", ").slice(0, 500)}`,
    );
  }
  const classOf = (name: string) => mapping.get(name)!;
  return {
    ...layout,
    zones: layout.zones.map((zone) => ({
      ...zone,
      blocks: zone.blocks.map((block) => ({
        ...block,
        rows: block.rows.map(({ tier: name, overrides, ...row }) => ({
          ...row,
          ticket_class_id: classOf(name),
          ...(overrides && {
            overrides: overrides.map(({ tier: own, ...item }) => ({
              ...item,
              ...(own !== undefined && { ticket_class_id: classOf(own) }),
            })),
          }),
        })),
      })),
    })),
    ...(layout.ga_areas && {
      ga_areas: layout.ga_areas.map(({ tier: name, ...area }) => ({
        ...area,
        ticket_class_id: classOf(name),
      })),
    }),
  };
}

const classId = z.string().uuid();

function parseTierMapping(value: unknown): Map<string, string> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw invalidMapping();
  const mapping = new Map<string, string>();
  for (const [name, id] of Object.entries(value)) {
    const parsed = classId.safeParse(id);
    if (!parsed.success || mapping.has(name.trim())) throw invalidMapping();
    mapping.set(name.trim(), parsed.data.toLowerCase());
  }
  return mapping;
}

function invalidMapping() {
  return new ProblemException(
    "INVALID_TIER_MAPPING",
    400,
    "tier_mapping phải là object ghép mỗi tier với một ticket_class_id (UUID)",
  );
}
