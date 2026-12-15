import type { SeatMapGeometry, SeatPoint } from "./geometry";
import type { SeatMapLayout } from "./layout";
import { MAP_COLORS } from "./colors";
import type { SeatStatus } from "./selection";

// Phần tính toán của sơ đồ 3D (ADR-0039): gắn mesh khán đài với Khu, đếm ghế trống, tô màu.
// Không phụ thuộc three.js để test nhanh và không kéo three vào gói JS chính.

/** Khu theo chỉ số trong layout: `zones[zone].blocks[block]`. */
export interface StandRef {
  zone: number;
  block: number;
}

export interface StandStats {
  total: number;
  free: number;
}

export const standKey = ({ zone, block }: StandRef): string => `${zone}:${block}`;

/**
 * Mesh → Khu theo `layout.model_3d`. Dòng trỏ tới Khu không có trong layout, hoặc mesh/Khu đã gắn
 * trước đó thì bỏ qua: server đã kiểm khi lưu, đây chỉ là lớp phòng thủ.
 */
export function standsByMesh(layout: SeatMapLayout): ReadonlyMap<string, StandRef> {
  const refs = new Map<string, StandRef>();
  const id = (zone: string, block: string) => JSON.stringify([zone, block]);
  layout.zones.forEach((zone, z) =>
    zone.blocks.forEach((block, b) => refs.set(id(zone.name, block.name), { zone: z, block: b })),
  );
  const stands = new Map<string, StandRef>();
  for (const { mesh, zone, block } of layout.model_3d?.stands ?? []) {
    const ref = refs.get(id(zone, block));
    if (!ref || stands.has(mesh)) continue;
    stands.set(mesh, ref);
    refs.delete(id(zone, block));
  }
  return stands;
}

/**
 * Gắn lại mô hình 3D vào layout vừa dựng từ trình chỉnh sơ đồ, vốn không biết tới 3D: chỉ giữ các
 * khán đài mà Khu còn tồn tại, không còn Khu nào thì bỏ mô hình (server từ chối Khu lạ).
 */
export function withModel3d(
  layout: SeatMapLayout,
  model: SeatMapLayout["model_3d"],
): SeatMapLayout {
  if (!model) return layout;
  const stands = model.stands.filter(({ zone, block }) =>
    layout.zones.some((z) => z.name === zone && z.blocks.some((b) => b.name === block)),
  );
  return stands.length > 0 ? { ...layout, model_3d: { ...model, stands } } : layout;
}

/** Số ghế và ghế còn trống của từng Khu; ghế đang giữ hoặc đã bán là không trống. */
export function countSeats(
  geometry: SeatMapGeometry,
  statuses: ReadonlyMap<string, SeatStatus>,
): ReadonlyMap<string, StandStats> {
  return new Map(
    geometry.blocks.map((block) => {
      let free = 0;
      for (let i = block.start; i < block.end; i += 1) {
        const seat = geometry.seats[i];
        if (seat && !statuses.has(seat.key)) free += 1;
      }
      return [standKey(block), { total: block.end - block.start, free }];
    }),
  );
}

/**
 * Ghế của từng Khu theo hàng (từ hàng sát sân), trong hàng theo chiều kim đồng hồ quanh sân: đúng thứ
 * tự cảnh 3D xếp ghế (`furnishStand`). Đầu hàng nào là ghế số 1 thì suy từ sơ đồ 2D.
 */
export function standRows(geometry: SeatMapGeometry): ReadonlyMap<string, SeatPoint[][]> {
  const { bounds, stage } = geometry;
  const center = stage?.center ?? {
    x: (bounds.minX + bounds.maxX) / 2,
    y: (bounds.minY + bounds.maxY) / 2,
  };
  return new Map(
    geometry.blocks.map((block) => {
      const rows: SeatPoint[][] = [];
      for (const seat of geometry.seats.slice(block.start, block.end)) {
        (rows[seat.row] ??= []).push(seat);
      }
      const ordered = rows.map((row) => {
        const [first, last] = [row[0], row[row.length - 1]];
        if (!first || !last) return row;
        // Trục Y của sơ đồ hướng xuống: tích có hướng dương là đi theo chiều kim đồng hồ.
        const turn =
          (first.x - center.x) * (last.y - center.y) - (first.y - center.y) * (last.x - center.x);
        return turn < 0 ? [...row].reverse() : row;
      });
      return [standKey(block), ordered];
    }),
  );
}

/** Còn một ghế trống thôi thì Khu đã mang màu ghế chừng này: đủ khác màu "hết ghế" để nhận ra. */
const MIN_TINT = 0.35;

/**
 * Màu khán đài nhìn từ xa: ghế trống mang màu ghế sân (`seat`), ghế đã có người xám tối như sơ đồ 2D;
 * còn đủ ghế là đúng màu `seat`, càng ít ghế trống càng ngả xám, hết ghế thì xám hẳn.
 */
export function standColor(seat: string, { total, free }: StandStats): string {
  if (total === 0) return seat;
  if (free === 0) return MAP_COLORS.sold;
  return mix(MAP_COLORS.sold, seat, MIN_TINT + (1 - MIN_TINT) * (free / total));
}

/** Trộn hai màu #rrggbb; `ratio` = 1 là toàn bộ `to`. */
function mix(from: string, to: string, ratio: number): string {
  const channel = (hex: string, i: number) => Number.parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  return `#${[0, 1, 2]
    .map((i) => Math.round(channel(from, i) + (channel(to, i) - channel(from, i)) * ratio))
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("")}`;
}

/** Trình duyệt có WebGL 2 (three.js cần) hay không. */
export function supportsWebgl(): boolean {
  try {
    const context = document.createElement("canvas").getContext("webgl2");
    // Trả ngay ngữ cảnh thử: trình duyệt chỉ cho mở một số ít cùng lúc.
    context?.getExtension("WEBGL_lose_context")?.loseContext();
    return context !== null;
  } catch {
    return false;
  }
}
