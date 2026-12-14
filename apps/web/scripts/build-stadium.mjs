// Dựng `src/assets/models/football-stadium.glb` từ mô hình gốc "Camp Nou Stadium" (COLLADA).
//
//   pnpm --filter @ticketing/web model:stadium <đường dẫn tới Camp_Nou.dae>
//
// Mô hình gốc là một khối, mảnh lưới chia theo ảnh phủ nên không có khán đài riêng để tô màu hay bấm.
// Script này:
//   1. đưa tâm sân cỏ về gốc tọa độ, xoay cạnh dài của sân theo trục X (đơn vị mét, Y hướng lên);
//   2. cắt mặt khán đài theo tầng (độ cao) và cung (mặt phẳng đứng qua tâm sân) thành từng khu, mỗi
//      khu là một mesh tên `stand_<số khu>`;
//   3. bỏ toàn bộ ảnh phủ (có logo, nhãn hiệu thật), dựng lại sân cỏ và khung thành bằng hình khối;
//   4. nén meshopt.
// Nguồn và giấy phép: src/assets/models/README.md.

import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { Document, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { meshopt, weld } from "@gltf-transform/functions";
import { JSDOM } from "jsdom";
import { MeshoptEncoder } from "meshoptimizer";

const source = process.argv[2];
if (!source) throw new Error("Cần đường dẫn tới Camp_Nou.dae");
const OUT = fileURLToPath(new URL("../src/assets/models/football-stadium.glb", import.meta.url));

/** Tầng khán đài: `from` là độ cao thấp nhất (mét) của mảnh lưới thuộc tầng. */
const TIERS = [
  { floor: 1, from: 0.3, sectors: 16 },
  { floor: 2, from: 8.5, sectors: 24 },
  { floor: 3, from: 22, sectors: 24 },
  { floor: 4, from: 35, sectors: 24 },
];
/** Nửa bề rộng lối đi giữa hai khu (mét). */
const AISLE = 0.45;
/** Cung có ít mặt khán đài hơn tỉ lệ này so với cung lớn nhất của tầng thì không thành khu. */
const MIN_AREA_RATIO = 0.3;
const SEAT_MATERIAL = /^cn_(bbs|rs|bs|fcb|mqc)(_|$)/;

const COLORS = {
  stand: [0.45, 0.46, 0.5],
  concrete: [0.33, 0.34, 0.37],
  facade: [0.13, 0.14, 0.16],
  roof: [0.62, 0.63, 0.66],
  screen: [0.03, 0.03, 0.04],
  apron: [0.07, 0.16, 0.12],
  grass: [0.06, 0.27, 0.09],
  grass_light: [0.085, 0.34, 0.12],
  line: [0.85, 0.88, 0.86],
};

// ---------- Đọc COLLADA ----------

const dae = new JSDOM(readFileSync(source, "utf8"), { contentType: "text/xml" }).window.document;
const all = (node, tag) => [...node.getElementsByTagName(tag)];
const numbers = (node) => node.textContent.trim().split(/\s+/).map(Number);
const inch = Number(all(dae, "unit")[0].getAttribute("meter"));
const materialName = new Map(all(dae, "material").map((m) => [m.id, m.getAttribute("name")]));
const symbols = new Map(
  all(dae, "instance_geometry").map((instance) => [
    instance.getAttribute("url").slice(1),
    new Map(
      all(instance, "instance_material").map((m) => [
        m.getAttribute("symbol"),
        materialName.get(m.getAttribute("target").slice(1)),
      ]),
    ),
  ]),
);

/** Mọi tam giác của mô hình gốc: `{ material, points }`, Z-up của SketchUp đổi sang Y-up, mét. */
const triangles = all(dae, "geometry").flatMap((geometry) => {
  const sources = new Map(all(geometry, "source").map((s) => [s.id, s]));
  const position = all(all(geometry, "vertices")[0], "input").find(
    (input) => input.getAttribute("semantic") === "POSITION",
  );
  const raw = numbers(all(sources.get(position.getAttribute("source").slice(1)), "float_array")[0]);
  return all(geometry, "triangles").flatMap((group) => {
    const stride =
      Math.max(...all(group, "input").map((i) => Number(i.getAttribute("offset")))) + 1;
    const index = numbers(all(group, "p")[0]).filter((_, i) => i % stride === 0);
    const material = symbols.get(geometry.id)?.get(group.getAttribute("material")) ?? "";
    const point = (i) => [raw[3 * i] * inch, raw[3 * i + 2] * inch, -raw[3 * i + 1] * inch];
    return Array.from({ length: index.length / 3 }, (_, t) => ({
      material,
      points: [0, 1, 2].map((k) => point(index[3 * t + k])),
    }));
  });
});

// ---------- Đặt sân cỏ vào gốc tọa độ ----------

const turn = ([x, y, z], a) => [
  x * Math.cos(a) - z * Math.sin(a),
  y,
  x * Math.sin(a) + z * Math.cos(a),
];
const grass = triangles.filter((t) => t.material === "cn_fb").flatMap((t) => t.points);
const boxAt = (angle) => {
  const turned = grass.map((p) => turn(p, angle));
  const range = (axis) => {
    const values = turned.map((p) => p[axis]);
    return [Math.min(...values), Math.max(...values)];
  };
  return { angle, x: range(0), z: range(2) };
};
const size = ([min, max]) => max - min;
// Góc xoay cho khung bao nhỏ nhất quanh sân cỏ, cạnh dài theo trục X.
const field = Array.from({ length: 1800 }, (_, i) => boxAt(((i - 900) * Math.PI) / 1800))
  .filter((box) => size(box.x) > size(box.z))
  .reduce((best, box) => (size(box.x) * size(box.z) < size(best.x) * size(best.z) ? box : best));
const ground = Math.min(...grass.map((p) => p[1]));
const center = [(field.x[0] + field.x[1]) / 2, (field.z[0] + field.z[1]) / 2];
const placed = (p) => {
  const [x, y, z] = turn(p, field.angle);
  return [x - center[0], y - ground, z - center[1]];
};
// Khán đài có mái nằm phía Z âm (xa camera mặc định) để mái không che các khán đài khác.
const roof = triangles.filter((t) => t.material === "cn_rt").flatMap((t) => t.points.map(placed));
const side = roof.reduce((sum, p) => sum + p[2], 0) > 0 ? -1 : 1;
for (const triangle of triangles) {
  triangle.points = triangle.points.map((p) => {
    const [x, y, z] = placed(p);
    return [x * side, y, z * side];
  });
}

// ---------- Cắt khán đài ----------

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => a.map((v, i) => v - b[i]);
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const polygonArea = (points) =>
  points
    .slice(2)
    .reduce(
      (sum, p, i) =>
        sum + Math.hypot(...cross(sub(points[i + 1], points[0]), sub(p, points[0]))) / 2,
      0,
    );

/** Giữ phần đa giác có `dot(normal, p) >= offset` (Sutherland–Hodgman). */
function clip(points, normal, offset) {
  return points.flatMap((p, i) => {
    const q = points[(i + 1) % points.length];
    const dp = dot(normal, p) - offset;
    const dq = dot(normal, q) - offset;
    const kept = dp >= 0 ? [p] : [];
    if (dp >= 0 !== dq >= 0) {
      const s = dp / (dp - dq);
      kept.push(p.map((v, k) => v + (q[k] - v) * s));
    }
    return kept;
  });
}

/**
 * Điểm ở tỉ lệ `t` chu vi hình chữ nhật bo góc, đi theo chiều kim đồng hồ nhìn từ trên (X phải, Z
 * xuống), bắt đầu từ giữa cạnh Z âm. Chia theo chu vi để các khu rộng gần bằng nhau.
 */
function ringPoint(t, halfX, halfZ, radius) {
  const quarterCorner = (Math.PI / 2) * radius;
  const [a, b] = [halfX - radius, halfZ - radius];
  const total = 4 * (a + b + quarterCorner);
  const quarter = total / 4;
  const step = Math.floor(((t % 1) + 1e-12) * 4);
  let s = (t % 1) * total - step * quarter;
  // Góc phần tư 1 và 3 đi từ giữa cạnh dài; 2 và 4 đi ngược lại nên lấy đối xứng.
  const mirrored = step % 2 === 1;
  if (mirrored) s = quarter - s;
  let x;
  let z;
  if (s <= a) [x, z] = [s, -halfZ];
  else if (s <= a + quarterCorner) {
    const angle = (s - a) / radius;
    [x, z] = [a + radius * Math.sin(angle), -b - radius * Math.cos(angle)];
  } else [x, z] = [halfX, -b + (s - a - quarterCorner)];
  if (mirrored) z = -z;
  return step >= 2 ? [-x, -z] : [x, z];
}

const parts = new Map(); // tên mesh → { color, positions, uvs? }
const part = (name, color) => {
  if (!parts.has(name)) parts.set(name, { color, positions: [], uvs: [] });
  return parts.get(name);
};
/** Thêm đa giác lồi (chia quạt). `uv(p)` chỉ dùng cho mặt khán đài. */
function addPolygon(target, points, uv) {
  for (let i = 2; i < points.length; i += 1) {
    for (const p of [points[0], points[i - 1], points[i]]) {
      target.positions.push(...p);
      if (uv) target.uvs.push(...uv(p));
    }
  }
}

/** Mặt ghế: đúng vật liệu và đủ thoải (vách đứng, mép tường thì không). */
const isSeating = ({ material, points }) => {
  const normal = cross(sub(points[1], points[0]), sub(points[2], points[0]));
  const steepness = Math.abs(normal[1]) / (Math.hypot(...normal) || 1);
  return SEAT_MATERIAL.test(material) && steepness > 0.35;
};
const seating = triangles.filter(isSeating);
const summary = [];

TIERS.forEach((tier, index) => {
  const until = TIERS[index + 1]?.from ?? Infinity;
  const surface = seating.filter((t) => {
    const low = Math.min(...t.points.map((p) => p[1]));
    return low >= tier.from && low < until;
  });
  const extent = (axis) =>
    Math.max(...surface.flatMap((t) => t.points.map((p) => Math.abs(p[axis]))));
  const [halfX, halfZ] = [extent(0) * 0.9, extent(2) * 0.9];
  const bounds = Array.from({ length: tier.sectors }, (_, i) => {
    const [x, z] = ringPoint(i / tier.sectors, halfX, halfZ, halfZ * 0.6);
    const length = Math.hypot(x, z);
    return [x / length, 0, z / length];
  });
  /** Pháp tuyến hướng theo chiều kim đồng hồ từ tia `d`. */
  const clockwise = ([x, , z]) => [-z, 0, x];

  const sectors = bounds.map((from, i) => {
    const to = bounds[(i + 1) % bounds.length];
    const pieces = surface
      .map((t) =>
        clip(
          clip(t.points, clockwise(from), AISLE),
          clockwise(to).map((v) => -v),
          AISLE,
        ),
      )
      .filter((points) => points.length >= 3);
    return { from, to, pieces, area: pieces.reduce((sum, p) => sum + polygonArea(p), 0) };
  });
  const largest = Math.max(...sectors.map((s) => s.area));
  sectors.forEach(({ from, to, pieces, area }, i) => {
    const number = tier.floor * 100 + i + 1;
    const named = area >= largest * MIN_AREA_RATIO;
    const target = named ? part(`stand_${number}`, "stand") : part("concrete", "concrete");
    if (named) summary.push({ number, area: Math.round(area) });
    const middle = [from[0] + to[0], 0, from[2] + to[2]];
    const tangent = clockwise(middle.map((v) => v / Math.hypot(...middle)));
    // UV theo mét: U dọc hàng ghế, V theo độ cao, để viewer lặp hoa văn ghế.
    for (const points of pieces) {
      addPolygon(target, points, named ? (p) => [dot(tangent, p), p[1]] : undefined);
    }
  });
  // Lối đi: dải hẹp quanh mỗi mặt cắt.
  for (const ray of bounds) {
    const side = clockwise(ray);
    for (const t of surface) {
      let strip = clip(t.points, ray, 0);
      strip = clip(strip, side, -AISLE);
      strip = clip(
        strip,
        side.map((v) => -v),
        -AISLE,
      );
      if (strip.length >= 3) addPolygon(part("concrete", "concrete"), strip);
    }
  }
});

// ---------- Phần còn lại của sân ----------

/** Vật liệu gốc → phần công trình; null là bỏ (sân cỏ, khung thành, biển quảng cáo sát mặt đất). */
function structureOf({ material, points }) {
  const top = Math.max(...points.map((p) => p[1]));
  if (/^(cn_fb|cnscf2)/.test(material) || top < 0.2) return null;
  // Che tầm nhìn của hàng ghế phía sau: vách phòng kính giữa tầng 3 và trần mái hạ dần xuống ghế.
  if (/^cn_(wt|rut)/.test(material)) return null;
  if (/^cn_rt/.test(material) || material === "Color_000") return "roof";
  if (/^cn_(scb)/.test(material)) return "screen";
  if (/^cn_(f|et)(_|$)/.test(material)) return "facade";
  if (material === "material") return "facade";
  return "concrete";
}
/** Bảng điện tử ở hai đầu sân đứng ngay trên hàng ghế cuối: lùi ra sau để không chắn. */
function clearOfSeats({ material, points }) {
  const isScreen =
    /^(cn_scb|Color_005)/.test(material) && points.every(([x, y]) => Math.abs(x) > 104 && y > 35);
  return isScreen ? points.map(([x, y, z]) => [x + Math.sign(x) * 7, y, z]) : points;
}
for (const triangle of triangles) {
  if (isSeating(triangle)) continue;
  const name = structureOf(triangle);
  if (name) addPolygon(part(name, name), clearOfSeats(triangle));
}

// ---------- Sân cỏ (kích thước chuẩn 105 × 68) và khung thành ----------

const LENGTH = 105;
const WIDTH = 68;
const flat = (name, x0, z0, x1, z1, y) =>
  addPolygon(part(name, name), [
    [x0, y, z0],
    [x0, y, z1],
    [x1, y, z1],
    [x1, y, z0],
  ]);
// Nền quanh sân: hình bầu dục vừa trong hàng ghế đầu.
const apron = Array.from({ length: 64 }, (_, i) => {
  const [x, z] = ringPoint(1 - i / 64, 82, 62, 40);
  return [x, 0.02, z];
});
addPolygon(part("apron", "apron"), apron);
const BANDS = 14;
for (let i = 0; i < BANDS; i += 1) {
  const x0 = -LENGTH / 2 - 3 + (i * (LENGTH + 6)) / BANDS;
  const x1 = x0 + (LENGTH + 6) / BANDS;
  flat(i % 2 ? "grass" : "grass_light", x0, -WIDTH / 2 - 3, x1, WIDTH / 2 + 3, 0.1);
}
const LINE = 0.3;
const mark = (x0, z0, x1, z1) =>
  flat(
    "line",
    Math.min(x0, x1) - LINE / 2,
    Math.min(z0, z1) - LINE / 2,
    Math.max(x0, x1) + LINE / 2,
    Math.max(z0, z1) + LINE / 2,
    0.18,
  );
const outline = (x0, z0, x1, z1) => {
  mark(x0, z0, x1, z0);
  mark(x0, z1, x1, z1);
  mark(x0, z0, x0, z1);
  mark(x1, z0, x1, z1);
};
const arc = (cx, cz, radius, from, to) => {
  const steps = Math.ceil((to - from) / (Math.PI / 24));
  for (let i = 0; i < steps; i += 1) {
    const a = from + ((to - from) * i) / steps;
    const b = from + ((to - from) * (i + 1)) / steps;
    const at = (r, angle) => [cx + r * Math.cos(angle), 0.18, cz + r * Math.sin(angle)];
    const [inner, outer] = [radius - LINE / 2, radius + LINE / 2];
    addPolygon(part("line", "line"), [at(inner, a), at(inner, b), at(outer, b), at(outer, a)]);
  }
};
outline(-LENGTH / 2, -WIDTH / 2, LENGTH / 2, WIDTH / 2);
mark(0, -WIDTH / 2, 0, WIDTH / 2);
arc(0, 0, 9.15, 0, 2 * Math.PI);
for (const side of [-1, 1]) {
  const goal = (side * LENGTH) / 2;
  outline(goal, -20.16, goal - side * 16.5, 20.16);
  outline(goal, -9.16, goal - side * 5.5, 9.16);
  const half = Math.acos(5.5 / 9.15);
  const facing = side > 0 ? Math.PI : 0;
  arc(goal - side * 11, 0, 9.15, facing - half, facing + half);
  // Khung thành 7,32 × 2,44: hai cột, xà ngang và lưới (một mặt nghiêng phía sau).
  const post = (z) => box(goal, 0, z, 0.2, 2.5, 0.2);
  post(-3.66);
  post(3.66);
  box(goal, 2.44, 0, 0.2, 0.2, 7.5);
}
function box(x, y, z, width, height, depth) {
  const [x0, x1, z0, z1] = [x - width / 2, x + width / 2, z - depth / 2, z + depth / 2];
  const ring = [
    [x0, z0],
    [x0, z1],
    [x1, z1],
    [x1, z0],
  ];
  const top = y + height;
  addPolygon(
    part("line", "line"),
    ring.map(([px, pz]) => [px, top, pz]),
  );
  ring.forEach(([ax, az], i) => {
    const [bx, bz] = ring[(i + 1) % 4];
    addPolygon(part("line", "line"), [
      [ax, y, az],
      [bx, y, bz],
      [bx, top, bz],
      [ax, top, az],
    ]);
  });
}

// ---------- Ghi GLB ----------

const document = new Document();
document.getRoot().getAsset().copyright =
  'Based on "Camp Nou Stadium" by farhad.Guli (https://sketchfab.com/3d-models/camp-nou-stadium-37c9bfbd9ee64b90bd67ab7f500317e1), CC BY 4.0, modified';
const buffer = document.createBuffer();
const scene = document.createScene("stadium");
const materials = new Map(
  Object.entries(COLORS).map(([name, color]) => [
    name,
    document
      .createMaterial(name)
      .setBaseColorFactor([...color, 1])
      .setMetallicFactor(0)
      .setRoughnessFactor(1)
      .setDoubleSided(true),
  ]),
);
for (const [name, { color, positions, uvs }] of [...parts].sort(([a], [b]) => a.localeCompare(b))) {
  const primitive = document.createPrimitive().setMaterial(materials.get(color));
  const accessor = (type, values) =>
    document.createAccessor().setType(type).setArray(new Float32Array(values)).setBuffer(buffer);
  primitive.setAttribute("POSITION", accessor("VEC3", positions));
  if (uvs.length > 0) primitive.setAttribute("TEXCOORD_0", accessor("VEC2", uvs));
  scene.addChild(
    document.createNode(name).setMesh(document.createMesh(name).addPrimitive(primitive)),
  );
}
await MeshoptEncoder.ready;
await document.transform(weld(), meshopt({ encoder: MeshoptEncoder, level: "medium" }));
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ "meshopt.encoder": MeshoptEncoder });
const glb = await io.writeBinary(document);
await writeFile(OUT, glb);

const round = (value) => Math.round(value * 10) / 10;
console.log(
  `Sân cỏ gốc ${round(size(field.x))} × ${round(size(field.z))} m, xoay ${round((field.angle * 180) / Math.PI)}°`,
);
for (const { floor } of TIERS) {
  const numbersOf = summary.filter((s) => Math.floor(s.number / 100) === floor);
  console.log(
    `Tầng ${floor}: ${numbersOf.length} khu`,
    numbersOf.map((s) => `${s.number}:${s.area}`).join(" "),
  );
}
const count = [...parts.values()].reduce((sum, p) => sum + p.positions.length / 9, 0);
console.log(`${parts.size} mesh, ${count} tam giác, ${round(glb.byteLength / 1024)} KB → ${OUT}`);
