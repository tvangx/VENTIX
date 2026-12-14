import type { SeatMapLayout } from "@/lib/seatmap/layout";

// Dùng lại sơ đồ của một sự kiện khác (thường cùng địa điểm): chép Block/Khu/hàng, vị trí, hình
// dạng, sân khấu; đổi hạng vé của sự kiện nguồn sang hạng của sự kiện đang sửa.
// Chưa có "mẫu sơ đồ theo địa điểm" ở event-service (bảng `venues` chỉ có tên, địa chỉ, sức chứa;
// xem issue đề xuất), nên chép từ sơ đồ đã lưu của sự kiện khác qua API Organizer sẵn có.

export interface ReuseClass {
  id: string;
  name: string;
  kind: "SEATED" | "GA";
}

/** Hạng nguồn → hạng đích (null = bỏ qua: hàng ghế để trống hạng, khu đứng bị bỏ). */
export type ClassMapping = ReadonlyMap<string, string | null>;

/** Các hạng vé mà sơ đồ nguồn thật sự dùng, theo thứ tự xuất hiện. */
export function classesUsed(layout: SeatMapLayout, classes: ReuseClass[]): ReuseClass[] {
  const used = new Set<string>();
  for (const zone of layout.zones) {
    for (const block of zone.blocks) for (const row of block.rows) used.add(row.ticket_class_id);
  }
  for (const area of layout.ga_areas ?? []) used.add(area.ticket_class_id);
  const byId = new Map(classes.map((c) => [c.id, c]));
  return [...used].map(
    (id) =>
      byId.get(id) ?? {
        id,
        name: "Hạng đã xóa",
        // Không biết loại thì đoán theo chỗ dùng.
        kind: (layout.ga_areas ?? []).some((a) => a.ticket_class_id === id) ? "GA" : "SEATED",
      },
  );
}

const norm = (name: string) => name.trim().toLocaleLowerCase("vi-VN");

/**
 * Gợi ý ghép hạng: cùng loại (ghế/đứng); trùng tên trước, còn lại ghép theo thứ tự trong từng loại.
 * Khu đứng mỗi hạng đích chỉ nhận một khu nên không ghép hai hạng đứng nguồn vào một hạng đích.
 */
export function suggestMapping(
  source: ReuseClass[],
  target: ReuseClass[],
): Map<string, string | null> {
  const mapping = new Map<string, string | null>();
  for (const kind of ["SEATED", "GA"] as const) {
    const from = source.filter((c) => c.kind === kind);
    const free = target.filter((c) => c.kind === kind);
    const taken = new Set<string>();
    for (const c of from) {
      const same = free.find((t) => !taken.has(t.id) && norm(t.name) === norm(c.name));
      if (same) {
        mapping.set(c.id, same.id);
        taken.add(same.id);
      }
    }
    for (const c of from) {
      if (mapping.has(c.id)) continue;
      const next = free.find((t) => !taken.has(t.id));
      mapping.set(c.id, next?.id ?? null);
      if (next) taken.add(next.id);
    }
  }
  return mapping;
}

/**
 * Layout nguồn với hạng vé đã đổi. Hàng ghế có hạng bỏ qua thì để trống hạng (trình chỉnh báo
 * "Chọn hạng vé"); khu đứng bỏ qua hoặc trùng hạng đích thì bị bỏ. Vị trí, sân khấu giữ nguyên.
 */
export function remapLayout(layout: SeatMapLayout, mapping: ClassMapping): SeatMapLayout {
  const target = (id: string) => mapping.get(id) ?? null;
  const seen = new Set<string>();
  const gaAreas = (layout.ga_areas ?? []).flatMap((area) => {
    const id = target(area.ticket_class_id);
    if (!id || seen.has(id)) return [];
    seen.add(id);
    return [{ ...area, ticket_class_id: id }];
  });
  return {
    ...(layout.canvas ? { canvas: layout.canvas } : {}),
    ...(layout.stage ? { stage: layout.stage } : {}),
    zones: layout.zones.map((zone) => ({
      ...zone,
      blocks: zone.blocks.map((block) => ({
        ...block,
        rows: block.rows.map((row) => ({
          ...row,
          ticket_class_id: target(row.ticket_class_id) ?? "",
        })),
      })),
    })),
    ...(gaAreas.length > 0 ? { ga_areas: gaAreas } : {}),
    ...(layout.model_3d ? { model_3d: layout.model_3d } : {}),
  };
}
