import { describe, expect, it } from "vitest";
import stadiumGlb from "@/assets/models/football-stadium.glb?inline";
import { isStadiumSeatSold, stadiumLayout } from "@/mocks/stadium-layout";
import { CAMP_NOU_GOLD } from "./colors";
import { buildGeometry, isPlaced } from "./geometry";
import { parseLayout, type SeatMapLayout } from "./layout";
import { countSeats, standColor, standRows, standsByMesh, withModel3d } from "./stadium";
import { stadiumModel } from "./stadium-models";

const CLASS_IDS = [1, 2, 3, 4].map((i) => `31000000-0000-4000-8000-00000000006${i}`);
const rows = [{ label: "A", seats: 2, ticket_class_id: CLASS_IDS[0] as string }];
/** Hai block cùng có khu "101": phải phân biệt bằng cả tên block. */
const LAYOUT: SeatMapLayout = {
  zones: [
    {
      name: "Tầng 1",
      blocks: [
        { name: "101", rows },
        { name: "102", rows },
      ],
    },
    { name: "Tầng 2", blocks: [{ name: "101", rows }] },
  ],
};
const withStands = (stands: { mesh: string; zone: string; block: string }[]): SeatMapLayout => ({
  ...LAYOUT,
  model_3d: { key: "football-stadium", stands },
});

/** Tên các node trong GLB: đọc phần JSON, không cần three.js. */
function meshNames(): string[] {
  const glb = Uint8Array.from(atob(stadiumGlb.split(",")[1] ?? ""), (c) => c.charCodeAt(0));
  const jsonLength = new DataView(glb.buffer).getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLength))) as {
    nodes: { name?: string }[];
  };
  return json.nodes.flatMap((node) => node.name ?? []);
}

describe("gắn mesh khán đài với Khu", () => {
  it("tìm đúng Khu theo cả tên block và tên khu", () => {
    const stands = standsByMesh(
      withStands([
        { mesh: "stand_201", zone: "Tầng 2", block: "101" },
        { mesh: "stand_102", zone: "Tầng 1", block: "102" },
      ]),
    );
    expect([...stands]).toEqual([
      ["stand_201", { zone: 1, block: 0 }],
      ["stand_102", { zone: 0, block: 1 }],
    ]);
  });

  it("bỏ qua Khu lạ, mesh trùng và Khu đã gắn; không có mô hình thì rỗng", () => {
    const stands = standsByMesh(
      withStands([
        { mesh: "a", zone: "Tầng 1", block: "101" },
        { mesh: "a", zone: "Tầng 1", block: "102" },
        { mesh: "b", zone: "Tầng 1", block: "101" },
        { mesh: "c", zone: "Tầng 9", block: "101" },
      ]),
    );
    expect([...stands.keys()]).toEqual(["a"]);
    expect(standsByMesh(LAYOUT).size).toBe(0);
  });

  it("layout đọc từ API giữ model_3d; model_3d sai dạng thì bỏ, sơ đồ 2D vẫn dùng được", () => {
    const good = withStands([{ mesh: "a", zone: "Tầng 1", block: "101" }]);
    expect(parseLayout(good)?.model_3d).toEqual(good.model_3d);
    const bad = parseLayout({ ...LAYOUT, model_3d: { key: 1 } });
    expect(bad?.zones).toHaveLength(2);
    expect(bad?.model_3d).toBeUndefined();
  });

  it("sửa sơ đồ: giữ khán đài của Khu còn lại, hết Khu thì bỏ mô hình", () => {
    const model = withStands([
      { mesh: "a", zone: "Tầng 1", block: "101" },
      { mesh: "b", zone: "Tầng 1", block: "999" },
    ]).model_3d;
    expect(withModel3d(LAYOUT, model).model_3d?.stands.map((s) => s.mesh)).toEqual(["a"]);
    expect(withModel3d({ zones: [] }, model)).not.toHaveProperty("model_3d");
    expect(withModel3d(LAYOUT, undefined)).toBe(LAYOUT);
  });

  it("chỉ nhận mô hình có sẵn trên web", () => {
    expect(stadiumModel("football-stadium")?.credit).toMatchObject({
      author: "farhad.Guli",
      license: "CC BY 4.0",
    });
    expect(stadiumModel("https://example.com/x.glb")).toBeNull();
    expect(stadiumModel(undefined)).toBeNull();
  });
});

describe("sân bóng mẫu", () => {
  const layout = stadiumLayout(CLASS_IDS);

  it("mỗi khán đài trong file GLB gắn với đúng một Khu và ngược lại", () => {
    const inModel = meshNames().filter((name) => name.startsWith("stand_"));
    expect(inModel).toHaveLength(72);
    expect([...standsByMesh(layout).keys()].sort()).toEqual(inModel.sort());
    const blocks = layout.zones.reduce((sum, zone) => sum + zone.blocks.length, 0);
    expect(standsByMesh(layout).size).toBe(blocks);
  });

  it("các Khu có vị trí, nằm trong khung; khu 412 và 305 hết ghế", () => {
    const geometry = buildGeometry(layout);
    expect(geometry.placed).toBe(true);
    const { width, height } = layout.canvas ?? { width: 0, height: 0 };
    for (const { bounds } of geometry.blocks) {
      expect(bounds.minX).toBeGreaterThanOrEqual(0);
      expect(bounds.minY).toBeGreaterThanOrEqual(0);
      expect(bounds.maxX).toBeLessThanOrEqual(width);
      expect(bounds.maxY).toBeLessThanOrEqual(height);
    }
    const statuses = new Map(
      geometry.seats.flatMap((seat, i) =>
        isStadiumSeatSold(i) ? [[seat.key, "sold" as const]] : [],
      ),
    );
    const stats = countSeats(geometry, statuses);
    const soldOut = geometry.blocks
      .filter((b) => stats.get(`${b.zone}:${b.block}`)?.free === 0)
      .map((b) => b.name);
    expect(soldOut).toEqual(["305", "412"]);
  });
});

describe("ghế bán theo thứ tự của cảnh 3D", () => {
  it("sơ đồ mẫu đọc lại vẫn đủ vị trí, nên sơ đồ 2D dự phòng xếp quanh sân", () => {
    const parsed = parseLayout(stadiumLayout(CLASS_IDS));
    expect(parsed && isPlaced(parsed)).toBe(true);
  });

  const geometry = buildGeometry(stadiumLayout(CLASS_IDS));
  const stands = standRows(geometry);

  it("mỗi ghế bán có đúng một chỗ, hàng A sát sân", () => {
    const keys = [...stands.values()].flat(2).map((seat) => seat.key);
    expect(keys).toHaveLength(geometry.seats.length);
    expect(new Set(keys).size).toBe(keys.length);
    for (const rows of stands.values()) expect(rows[0]?.[0]?.rowLabel).toBe("A");
  });

  it("bốn phía sân đều đi theo chiều kim đồng hồ, ghế số 1 ở cuối", () => {
    for (const name of ["101", "207", "313", "219", "412"]) {
      const block = geometry.blocks.find((b) => b.name === name);
      const row = stands.get(`${block?.zone}:${block?.block}`)?.[0] ?? [];
      expect(row.length).toBeGreaterThan(10);
      expect(row.at(-1)?.seatNo).toBe(1);
      expect(row[0]?.seatNo).toBe(row.length);
    }
  });
});

describe("màu khán đài theo ghế trống", () => {
  it("đếm ghế đang giữ và đã bán là không trống", () => {
    const geometry = buildGeometry(LAYOUT);
    const first = geometry.blocks[0];
    const seat = geometry.seats[first?.start ?? 0];
    const stats = countSeats(geometry, new Map([[seat?.key ?? "", "held"]]));
    expect(stats.get("0:0")).toEqual({ total: 2, free: 1 });
    expect(stats.get("1:0")).toEqual({ total: 2, free: 2 });
  });

  it("còn đủ ghế là vàng kim, hết ghế là màu ghế sân, ở giữa thì khác cả hai", () => {
    const taken = "#004d98";
    expect(standColor(taken, { total: 10, free: 10 })).toBe(CAMP_NOU_GOLD);
    expect(standColor(taken, { total: 10, free: 0 })).toBe(taken);
    const almostGone = standColor(taken, { total: 100, free: 1 });
    expect(almostGone).toMatch(/^#[0-9a-f]{6}$/);
    expect([taken, CAMP_NOU_GOLD]).not.toContain(almostGone);
  });
});
