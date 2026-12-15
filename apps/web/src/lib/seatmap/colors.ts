import type { TierTone } from "@/lib/catalog/sale";

// Màu canvas phải là giá trị cụ thể (không đọc được class Tailwind). Bảng sơ đồ luôn nền tối như
// wireframe V-105 `Seat-D`, nên dùng một bộ màu cho cả hai theme; giá trị khớp token trong styles.css.

export const MAP_COLORS = {
  background: "#27272a",
  stage: "#f4f4f5",
  stageText: "#1c1c20",
  label: "#a1a1aa",
  sold: "#3f3f46",
  held: "#2dc275",
  selected: "#ffffff",
} as const;

/**
 * Ghế nhựa của sân Camp Nou trên mô hình 3D: xanh và đỏ rượu (blaugrana) xen kẽ theo tầng. Màu của
 * sân thật, không theo màu hạng vé hay theme của web; hạng vé xem ở chú thích và khi rê chuột.
 */
export const CAMP_NOU_SEATS = ["#004d98", "#a50044"] as const;

/** Vàng kim (vàng trong cờ Barça): chỉ dùng cho viền khán đài và hàng ghế dưới con trỏ trên mô hình 3D. */
export const CAMP_NOU_GOLD = "#edbb00";

/** Màu ghế của tầng thứ `zone` (chỉ số Block trong layout, tầng thấp nhất là 0). */
export function campNouSeat(zone: number): string {
  return CAMP_NOU_SEATS[zone % CAMP_NOU_SEATS.length] ?? CAMP_NOU_SEATS[0];
}

/** Màu hạng vé (`--tier-1..4`): SVIP xanh lá nhạt, VIP xanh lá đậm, Standard xanh lá, Economy xám. */
export const TIER_COLORS: Record<TierTone, string> = {
  1: "#a7e8c5",
  2: "#11804a",
  3: "#2dc275",
  4: "#a1a1aa",
};

/** Màu chữ đọc được trên nền `hex` (#rrggbb): tối trên nền sáng, trắng trên nền đậm. */
export function textOn(hex: string): string {
  const n = Number.parseInt(hex.slice(1), 16);
  const channel = (v: number) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const lum =
    0.2126 * channel((n >> 16) & 255) +
    0.7152 * channel((n >> 8) & 255) +
    0.0722 * channel(n & 255);
  // Ngưỡng ~0,18: chọn màu có tương phản cao hơn giữa #1c1c20 và #ffffff.
  return lum > 0.18 ? MAP_COLORS.stageText : MAP_COLORS.selected;
}
