import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef } from "react";
import {
  Box3,
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DataTexture,
  DirectionalLight,
  DoubleSide,
  EquirectangularReflectionMapping,
  Group,
  HemisphereLight,
  InstancedMesh,
  LinearFilter,
  LinearMipmapLinearFilter,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  MeshStandardMaterial,
  MOUSE,
  PCFShadowMap,
  PerspectiveCamera,
  Quaternion,
  Raycaster,
  RepeatWrapping,
  Scene,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  TOUCH,
  Vector2,
  Vector3,
  WebGLRenderer,
  type Object3D,
  type Texture,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { MAP_COLORS } from "@/lib/seatmap/colors";
import { seatName, type SeatPoint } from "@/lib/seatmap/geometry";
import type { SeatStatus } from "@/lib/seatmap/selection";
import { standKey, type StandRef } from "@/lib/seatmap/stadium";
import { furnishStand, SEAT_STRIDE } from "@/lib/seatmap/stadium-seats";
import { FONT } from "./konva-shapes";

// Sân vận động 3D (ADR-0039). Dùng thẳng three.js như sơ đồ 2D dùng thẳng Konva: cảnh dựng một lần
// trong effect, dữ liệu đổi thì chỉ tô lại màu. Chỉ vẽ khi có thay đổi để đỡ tốn pin.
// File này được nạp lười; phần tính toán không cần three nằm ở lib/seatmap/stadium.ts.

const ORBIT_FOV = 40;
const SEAT_FOV = 62;
/** Đủ cao để thấy cả tầng trên cùng ở phía gần. */
const HOME = new Vector3(0, 245, 160);
/** Chỉ ghi số khu trên khán đài quay mặt về camera (cos góc lệch), tránh chữ chồng lên nhau. */
const LABEL_FACING = 0.3;
/** Tầm mắt người ngồi so với mặt bậc (mét). */
const EYE_HEIGHT = 1.25;
/** Bề rộng tối thiểu của một ghế trên màn hình (px) khi mở khu, để bấm trúng bằng ngón tay. */
const MIN_SEAT_PX = 22;
/** Bấm trượt ghế trong khoảng này (mét) vẫn tính là ghế gần nhất. */
const SEAT_REACH = 0.9;
/** Khán đài cách mắt dưới chừng này (mét) thì dùng ghế chi tiết. */
const DETAIL_DISTANCE = 45;
/** Tầng trên có thể bắt đầu thấp hơn đỉnh tầng dưới chừng này (mét). */
const TIER_OVERLAP = 2;
const STEP_COLOR = 0x8b8d94;
const WHITE = new Color(0xffffff);
const FLY_MS = 900;
/** Di chuột quá chừng này (px) là kéo, không phải bấm. */
const TAP_SLOP_PX = 8;
const MAX_PIXEL_RATIO = 2;

export interface StadiumViewerHandle {
  zoomBy: (factor: number) => void;
  fit: () => void;
}

/** Thứ đang nằm dưới con trỏ: cả khán đài, hoặc một ghế của khu đang mở. */
export interface StadiumHover {
  stand: StandRef;
  seat: SeatPoint | null;
}

export interface StadiumViewerProps {
  url: string;
  stands: ReadonlyMap<string, StandRef>;
  /** Ghế từng Khu theo `standKey`, đúng thứ tự xếp trong cảnh (`standRows`). */
  seatRows: ReadonlyMap<string, SeatPoint[][]>;
  /** Màu chung của khán đài theo `standKey`: nhuộm bậc khi nhìn từ xa. */
  colors: ReadonlyMap<string, string>;
  classColors: ReadonlyMap<string, string>;
  statuses: ReadonlyMap<string, SeatStatus>;
  selected: ReadonlySet<string>;
  /** Tên Khu ghi trên khán đài, theo `standKey`. */
  names: ReadonlyMap<string, string>;
  /** Block/Khu đang mở: phần còn lại tối đi; có Khu thì camera bay tới để chọn ghế. */
  zone: number | null;
  block: number | null;
  /** Khóa ghế đang ngồi thử: nhìn từ ghế này xuống sân, kéo để nhìn quanh. */
  seatAt: string | null;
  /** Bấm một khán đài (chưa mở). */
  onPress: (stand: StandRef) => void;
  /** Bấm một ghế: của khu đang mở, hoặc bất kỳ ghế nào khi đang ngồi thử. */
  onSeat: (key: string) => void;
  onHover: (hover: StadiumHover | null) => void;
  onReady: () => void;
  /** Không tải được mô hình hoặc mất ngữ cảnh WebGL: trang quay về sơ đồ 2D. */
  onFail: () => void;
  label: string;
  className?: string;
}

interface Stand {
  ref: StandRef;
  /** Mặt dốc gốc: không vẽ, chỉ để bắt chạm và chuột. */
  mesh: Mesh;
  seats: InstancedMesh<BufferGeometry, MeshStandardMaterial>;
  steps: Mesh<BufferGeometry, MeshLambertMaterial>;
  /** Ghế bán ứng với từng ghế trong `seats`, và vị trí của chúng (`SEAT_STRIDE` số mỗi ghế). */
  points: SeatPoint[];
  places: Float32Array;
  label: Sprite;
  center: Vector3;
  /** Hướng mặt khán đài: lên trên và vào trong sân. */
  facing: Vector3;
}

interface Stage {
  paint: () => void;
  /** Đưa camera tới chỗ ứng với props hiện tại: cả sân, khu đang mở hoặc ghế ngồi thử. */
  show: () => void;
  handle: StadiumViewerHandle;
}

const StadiumViewer = forwardRef<StadiumViewerHandle, StadiumViewerProps>(
  function StadiumViewer(props, ref) {
    const { url, stands, seatRows, names, colors, classColors, statuses, selected } = props;
    const { zone, block, seatAt, label, className } = props;
    const hostRef = useRef<HTMLDivElement>(null);
    const stageRef = useRef<Stage | null>(null);
    // Cảnh đọc props qua ref để không phải dựng lại khi màu hoặc lựa chọn đổi.
    const latest = useRef(props);
    useLayoutEffect(() => {
      latest.current = props;
    });

    useEffect(() => {
      const host = hostRef.current;
      if (!host) return;
      return createStage(host, url, stands, seatRows, names, latest, stageRef);
    }, [url, stands, seatRows, names]);

    useEffect(() => stageRef.current?.show(), [zone, block, seatAt]);
    useEffect(
      () => stageRef.current?.paint(),
      [colors, classColors, statuses, selected, zone, block, seatAt],
    );

    useImperativeHandle(
      ref,
      () => ({
        zoomBy: (factor) => stageRef.current?.handle.zoomBy(factor),
        fit: () => stageRef.current?.handle.fit(),
      }),
      [],
    );

    return (
      <div
        ref={hostRef}
        role="img"
        aria-label={label}
        className={className}
        style={{ touchAction: "none", background: MAP_COLORS.background }}
      />
    );
  },
);
export default StadiumViewer;

function createStage(
  host: HTMLElement,
  url: string,
  refs: ReadonlyMap<string, StandRef>,
  seatRows: ReadonlyMap<string, SeatPoint[][]>,
  names: ReadonlyMap<string, string>,
  latest: { readonly current: StadiumViewerProps },
  stageRef: { current: Stage | null },
): () => void {
  let renderer: WebGLRenderer;
  try {
    renderer = new WebGLRenderer({ antialias: true });
  } catch {
    latest.current.onFail();
    return () => {};
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO));
  const canvas = renderer.domElement;
  canvas.style.display = "block";
  host.append(canvas);

  const scene = new Scene();
  scene.background = new Color(MAP_COLORS.background);
  // Bóng đổ tính một lần sau khi dựng xong: cảnh đứng yên, chỉ camera di chuyển.
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  const sun = new DirectionalLight(0xfff4e0, 2.4);
  sun.position.set(90, 190, 110);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  // Mặt phẳng lớn tự đổ bóng lên chính nó thành vân sọc nếu không có độ lệch.
  sun.shadow.bias = -0.0025;
  sun.shadow.normalBias = 0.2;
  Object.assign(sun.shadow.camera, {
    left: -150,
    right: 150,
    top: 150,
    bottom: -150,
    near: 20,
    far: 450,
  });
  scene.add(new HemisphereLight(0xf2f5ff, 0x8a8a90, 1.9), sun);
  const camera = new PerspectiveCamera(ORBIT_FOV, 1, 0.3, 1500);
  camera.position.copy(HOME);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI * 0.47;
  controls.maxTargetRadius = 90;
  controls.zoomSpeed = 1.4;

  const stands: Stand[] = [];
  const occluders: Object3D[] = [];
  const textures: Texture[] = [];
  let roof: Mesh | null = null;
  let hovered: { stand: Stand; index: number | null } | null = null;
  /** Camera đang ở đâu; `viewKey` để không bay lại khi props đổi mà chỗ xem không đổi. */
  let mode: "home" | "stand" | "seat" = "home";
  let viewKey = "home";
  let opened: Stand | null = null;
  let disposed = false;

  // ---------- Vẽ khi cần ----------
  let frame = 0;
  let flight: ((now: number) => boolean) | null = null;
  const draw = (now: number) => {
    frame = 0;
    if (flight) {
      if (!flight(now)) flight = null;
      invalidate();
    } else {
      // Còn quán tính thì `update` phát "change", tức tự gọi vẽ khung tiếp theo.
      controls.update();
    }
    for (const { label, center, facing } of stands) {
      const toCamera = camera.position.clone().sub(center).normalize();
      label.visible = mode === "home" && facing.dot(toCamera) > LABEL_FACING;
    }
    renderer.render(scene, camera);
  };
  const invalidate = () => {
    if (!frame && !disposed) frame = requestAnimationFrame(draw);
  };
  controls.addEventListener("change", invalidate);

  const resize = new ResizeObserver(() => {
    const { clientWidth: width, clientHeight: height } = host;
    if (width === 0 || height === 0) return;
    renderer.setSize(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    // Khung dọc (điện thoại): lùi xa để thấy cả sân.
    if (mode === "home") controls.maxDistance = homePosition().length() * 1.25;
    if (mode === "home" && !flight && !moved) camera.position.copy(homePosition());
    invalidate();
  });
  const homePosition = () => HOME.clone().multiplyScalar(Math.max(1, 1.45 / camera.aspect));
  let moved = false;
  controls.addEventListener("start", () => {
    moved = true;
  });

  // ---------- Camera ----------
  /** Mở khu: một ngón hoặc chuột trái là trượt dọc khán đài; hai chế độ kia là xoay. */
  const setControls = () => {
    const standing = mode === "stand";
    controls.mouseButtons.LEFT = standing ? MOUSE.PAN : MOUSE.ROTATE;
    controls.mouseButtons.RIGHT = standing ? MOUSE.ROTATE : MOUSE.PAN;
    controls.touches.ONE = standing ? TOUCH.PAN : TOUCH.ROTATE;
    controls.touches.TWO = standing ? TOUCH.DOLLY_ROTATE : TOUCH.DOLLY_PAN;
    controls.enableZoom = mode !== "seat";
    controls.enablePan = mode !== "seat";
    controls.minDistance = { home: 60, stand: 5, seat: 0 }[mode];
    controls.maxDistance = mode === "stand" ? 70 : homePosition().length() * 1.25;
    controls.maxPolarAngle = Math.PI * (mode === "seat" ? 0.95 : 0.47);
    controls.minPolarAngle = mode === "seat" ? Math.PI * 0.2 : 0;
    controls.cursor.copy(standing && opened ? opened.center : new Vector3());
    controls.maxTargetRadius = { home: 90, stand: 18, seat: Infinity }[mode];
    // Ngồi một chỗ nhìn quanh: kéo sang trái thì nhìn sang phải, như kéo ảnh.
    controls.rotateSpeed = { home: 1, stand: 0.6, seat: -0.35 }[mode];
  };
  const flyTo = (position: Vector3, target: Vector3, fov: number, done: () => void) => {
    const from = { position: camera.position.clone(), target: controls.target.clone() };
    const fromFov = camera.fov;
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    let start = 0;
    controls.enabled = false;
    flight = (now) => {
      start ||= now;
      const t = still ? 1 : Math.min((now - start) / FLY_MS, 1);
      const eased = t * t * (3 - 2 * t);
      camera.position.lerpVectors(from.position, position, eased);
      controls.target.lerpVectors(from.target, target, eased);
      camera.fov = fromFov + (fov - fromFov) * eased;
      camera.updateProjectionMatrix();
      camera.lookAt(controls.target);
      if (t < 1) return true;
      controls.enabled = true;
      done();
      return false;
    };
    invalidate();
  };
  /** Bỏ giới hạn cũ trong lúc bay, tới nơi mới đặt giới hạn mới. */
  const moveTo = (next: typeof mode, position: Vector3, target: Vector3, fov: number) => {
    mode = next;
    for (const stand of stands) {
      const near = next !== "home" && stand.center.distanceTo(position) < DETAIL_DISTANCE;
      stand.seats.geometry = near ? nearSeat : farSeat;
    }
    labelRows();
    applyMode();
    flyTo(position, target, fov, setControls);
  };
  const goHome = () => {
    moved = false;
    moveTo("home", homePosition(), new Vector3(), ORBIT_FOV);
  };
  /** Nhìn khu đang mở từ phía sân, đủ gần để ghế bấm được. */
  const faceStand = (stand: Stand) => {
    // Vuông góc với hàng ghế (hướng trung bình của ghế) để các hàng nằm ngang trên màn hình.
    const inward = new Vector3();
    for (let i = 0; i < stand.places.length; i += SEAT_STRIDE) {
      const yaw = stand.places[i + 3] ?? 0;
      inward.add(new Vector3(Math.sin(yaw), 0, Math.cos(yaw)));
    }
    inward.normalize();
    const size = new Box3().setFromObject(stand.steps).getSize(new Vector3());
    const span = Math.abs(size.x * inward.z) + Math.abs(size.z * inward.x);
    const halfTan = Math.tan((ORBIT_FOV * Math.PI) / 360);
    // Cả khu, trừ khi như vậy ghế quá nhỏ để bấm (điện thoại): khi đó chỉ thấy một đoạn và trượt.
    const visible = Math.min(span * 1.1, host.clientWidth / MIN_SEAT_PX);
    const distance = Math.max(10, visible / (2 * halfTan * camera.aspect));
    const position = inward.multiplyScalar(0.72).setY(0.7).normalize().multiplyScalar(distance);
    moveTo("stand", position.add(stand.center), stand.center.clone(), ORBIT_FOV);
  };
  const sit = (stand: Stand, index: number) => {
    const eye = new Vector3().fromArray(stand.places, index * SEAT_STRIDE);
    eye.y += EYE_HEIGHT;
    // Điểm xoay sát trước mắt: OrbitControls xoay quanh nó thành ra nhìn quanh tại chỗ.
    const ahead = new Vector3(0, 1, 0).sub(eye).normalize().multiplyScalar(0.5).add(eye);
    moveTo("seat", eye, ahead, SEAT_FOV);
  };
  const show = () => {
    if (stands.length === 0) return;
    const { zone, block, seatAt } = latest.current;
    const stand = stands.find((item) => item.ref.zone === zone && item.ref.block === block);
    opened = stand ?? null;
    const next = seatAt ?? (stand ? standKey(stand.ref) : "home");
    if (next === viewKey) return;
    viewKey = next;
    hovered = null;
    latest.current.onHover(null);
    const index = seatAt && stand ? stand.points.findIndex((seat) => seat.key === seatAt) : -1;
    if (stand && index >= 0) sit(stand, index);
    else if (stand) faceStand(stand);
    else goHome();
  };

  // ---------- Chữ trong khu đang mở ----------
  const clearTags = (tags: Sprite[]) => {
    for (const tag of tags.splice(0)) {
      scene.remove(tag);
      tag.material.map?.dispose();
      tag.material.dispose();
    }
  };
  /** Tên hàng đặt cạnh ghế đầu và ghế cuối mỗi hàng của khu đang mở. */
  const rowTags: Sprite[] = [];
  const labelRows = () => {
    clearTags(rowTags);
    if (mode !== "stand" || !opened) return;
    const { points, places } = opened;
    points.forEach((point, i) => {
      for (const side of [-1, 1]) {
        if (points[i + side]?.row === point.row) continue;
        const [x = 0, y = 0, z = 0, yaw = 0] = places.subarray(
          i * SEAT_STRIDE,
          (i + 1) * SEAT_STRIDE,
        );
        const tag = textSprite(point.rowLabel);
        tag.scale.set(1.5, 0.75, 1);
        tag.position.set(x + Math.cos(yaw) * 0.85 * side, y + 0.6, z - Math.sin(yaw) * 0.85 * side);
        rowTags.push(tag);
        scene.add(tag);
      }
    });
  };
  /** Ghế đang chọn có thẻ ghi tên phía trên để dễ tìm; không vẽ khi ngồi thử (che mắt). */
  const seatTags: Sprite[] = [];
  const labelSelected = () => {
    clearTags(seatTags);
    const { selected } = latest.current;
    if (mode === "seat" || selected.size === 0) return;
    for (const { points, places } of stands) {
      points.forEach((seat, i) => {
        if (!selected.has(seat.key)) return;
        const tag = textSprite(seatName(seat));
        tag.material.sizeAttenuation = false;
        tag.scale.set(0.12, 0.06, 1);
        tag.position.fromArray(places, i * SEAT_STRIDE);
        tag.position.y += 1.5;
        seatTags.push(tag);
        scene.add(tag);
      });
    }
  };

  // ---------- Màu ----------
  /** Nhìn từ trên cao: mái trong suốt để thấy khán đài bên dưới. Ngồi trong sân: mái như thật. */
  const applyMode = () => {
    const seated = mode === "seat";
    scene.background = seated ? sky : background;
    floodlights.visible = seated;
    if (roof) {
      // Mở khu: mái có thể nằm giữa camera và ghế nên ẩn hẳn.
      roof.visible = mode !== "stand";
      const material = roof.material as MeshLambertMaterial;
      material.transparent = !seated;
      material.opacity = seated ? 1 : 0.16;
      material.depthWrite = seated;
      material.needsUpdate = true;
    }
    paint();
  };
  const background = new Color(MAP_COLORS.background);
  const tint = new Color();
  const paintSeat = (stand: Stand, index: number) => {
    const { classColors, statuses, selected } = latest.current;
    const seat = stand.points[index];
    if (!seat) return;
    const status = statuses.get(seat.key);
    if (selected.has(seat.key)) tint.set(MAP_COLORS.selected);
    else if (status === "sold") tint.set(MAP_COLORS.sold);
    else if (status === "held") tint.set(MAP_COLORS.heldSolid);
    else tint.set(classColors.get(seat.ticketClassId) ?? MAP_COLORS.label);
    // Ghế thật không đều màu tăm tắp: lệch sáng nhẹ, cố định theo thứ tự.
    tint.multiplyScalar(0.88 + (((index * 7919) % 97) / 97) * 0.12);
    if (hovered?.stand === stand && hovered.index === index) tint.lerp(WHITE, 0.55);
    stand.seats.setColorAt(index, tint);
    if (stand.seats.instanceColor) stand.seats.instanceColor.needsUpdate = true;
  };
  const glow = (stand: Stand) => {
    const lit = mode === "home" && hovered?.stand === stand;
    stand.seats.material.emissive.set(lit ? 0x3a3a3a : 0x000000);
    stand.steps.material.emissive.set(lit ? 0x2a2a2a : 0x000000);
  };
  const paint = () => {
    const { colors, zone, block } = latest.current;
    for (const stand of stands) {
      stand.points.forEach((_, i) => paintSeat(stand, i));
      const outside =
        mode !== "seat" &&
        ((zone !== null && zone !== stand.ref.zone) ||
          (block !== null && block !== stand.ref.block));
      const shade = outside ? 0.35 : 1;
      stand.seats.material.color.setScalar(shade);
      // Từ trên cao ghế nhỏ hơn điểm ảnh: nhuộm bậc theo màu khu để hạng vé vẫn rõ.
      stand.steps.material.color.set(STEP_COLOR);
      if (mode === "home") {
        tint.set(colors.get(standKey(stand.ref)) ?? MAP_COLORS.label);
        stand.steps.material.color.lerp(tint, 0.85);
      }
      stand.steps.material.color.multiplyScalar(shade);
      stand.label.material.opacity = outside ? 0.25 : 1;
      glow(stand);
    }
    labelSelected();
    invalidate();
  };

  // ---------- Chạm và chuột ----------
  const raycaster = new Raycaster();
  /** Khán đài hoặc ghế dưới con trỏ. Chỉ dò từng ghế ở khu đang mở, hoặc mọi khu khi ngồi thử. */
  const targetAt = (event: PointerEvent): { stand: Stand; index: number | null } | null => {
    raycaster.setFromCamera(pointerAt(event, canvas.getBoundingClientRect()), camera);
    const pickable = stands.filter((stand) => mode === "seat" || stand === opened);
    const hit = raycaster.intersectObjects<Object3D>(
      [
        ...pickable.map((stand) => stand.seats),
        ...(mode === "seat" ? stands.map((s) => s.steps) : stands.map((s) => s.mesh)),
        ...(mode === "stand" ? [] : occluders),
      ],
      false,
    )[0];
    const stand = stands.find(
      ({ seats, steps, mesh }) =>
        hit?.object === seats || hit?.object === steps || hit?.object === mesh,
    );
    if (!hit || !stand) return null;
    if (hit.instanceId !== undefined) return { stand, index: hit.instanceId };
    if (!pickable.includes(stand)) return { stand, index: null };
    // Trúng khe giữa các ghế: lấy ghế gần nhất.
    let index: number | null = null;
    let best = SEAT_REACH;
    const place = new Vector3();
    for (let i = 0; i < stand.points.length; i += 1) {
      const distance = place.fromArray(stand.places, i * SEAT_STRIDE).distanceTo(hit.point);
      if (distance < best) [best, index] = [distance, i];
    }
    return { stand, index };
  };
  const hover = (next: typeof hovered) => {
    if (next?.stand === hovered?.stand && next?.index === hovered?.index) return;
    const previous = hovered;
    hovered = next;
    canvas.style.cursor =
      next && (next.index !== null || next.stand !== opened) ? "pointer" : "grab";
    latest.current.onHover(
      next && {
        stand: next.stand.ref,
        seat: next.index === null ? null : (next.stand.points[next.index] ?? null),
      },
    );
    for (const item of [previous, next]) {
      if (!item) continue;
      if (item.index !== null) paintSeat(item.stand, item.index);
      glow(item.stand);
    }
    invalidate();
  };
  /** Vị trí nhấn xuống; null khi đã kéo hoặc có thêm ngón tay. */
  let press: { id: number; x: number; y: number } | null = null;
  let fingers = 0;
  const onDown = (event: PointerEvent) => {
    fingers += 1;
    press = fingers === 1 ? { id: event.pointerId, x: event.clientX, y: event.clientY } : null;
  };
  const onMove = (event: PointerEvent) => {
    if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > TAP_SLOP_PX) {
      press = null;
    }
    if (event.pointerType === "mouse" && event.buttons === 0 && mode !== "seat" && !flight) {
      hover(targetAt(event));
    }
  };
  const onUp = (event: PointerEvent) => {
    fingers = Math.max(0, fingers - 1);
    const tapped = press?.id === event.pointerId && event.type === "pointerup";
    press = null;
    if (!tapped || flight) return;
    const target = targetAt(event);
    if (!target) return;
    const seat = target.index === null ? undefined : target.stand.points[target.index];
    if (seat) latest.current.onSeat(seat.key);
    else if (target.stand !== opened && mode !== "seat") latest.current.onPress(target.stand.ref);
  };
  const onLeave = () => hover(null);
  const onLost = (event: Event) => {
    event.preventDefault();
    latest.current.onFail();
  };
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("pointercancel", onUp);
  canvas.addEventListener("pointerleave", onLeave);
  canvas.addEventListener("webglcontextlost", onLost);

  // ---------- Nạp mô hình ----------
  const sky = skyTexture();
  const grain = { grass: noiseTexture(0.62), concrete: noiseTexture(0.82) };
  textures.push(sky, grain.grass, grain.concrete);
  const floodlights = createFloodlights();
  scene.add(floodlights);
  const rails: Float32Array[] = [];
  const farSeat = seatGeometry(false);
  const nearSeat = seatGeometry(true);
  new GLTFLoader()
    .setMeshoptDecoder(MeshoptDecoder)
    .loadAsync(url)
    .then((gltf) => {
      if (disposed) return;
      scene.add(gltf.scene);
      gltf.scene.updateMatrixWorld(true);
      const slopes = new Map<string, { triangles: Float32Array; low: number; high: number }>();
      gltf.scene.traverse((object) => {
        if (!(object instanceof Mesh) || !refs.has(object.name)) return;
        const { min, max } = new Box3().setFromObject(object);
        slopes.set(object.name, {
          triangles: worldTriangles(object),
          low: min.y,
          high: max.y,
        });
      });
      /** Mọi khán đài bắt đầu từ khoảng chỗ khán đài `name` kết thúc trở lên. */
      const above = (name: string) => {
        const top = (slopes.get(name)?.high ?? Infinity) - TIER_OVERLAP;
        return [...slopes.values()].flatMap(({ triangles, low }) =>
          low >= top ? [...triangles] : [],
        );
      };
      gltf.scene.traverse((object) => {
        if (!(object instanceof Mesh)) return;
        const source = object.material as { color: Color; name: string };
        const ref = refs.get(object.name);
        const material = new MeshLambertMaterial({
          color: source.color,
          flatShading: true,
          // Mô hình không khép kín: vẽ cả hai mặt.
          side: DoubleSide,
        });
        object.material = material;
        object.castShadow = !/^(grass|apron|line)/.test(object.name);
        object.receiveShadow = true;
        // File GLB không kèm pháp tuyến để cho nhẹ; bóng đổ cần có.
        object.geometry = object.geometry.toNonIndexed();
        object.geometry.computeVertexNormals();
        const isGrass = /^(grass|apron)/.test(object.name);
        if (isGrass || object.name === "concrete" || object.name === "facade") {
          object.updateMatrixWorld(true);
          addGrainUv(object.geometry, worldTriangles(object), isGrass ? 7 : 5);
          material.map = isGrass ? grain.grass : grain.concrete;
        }
        if (object.name === "roof") roof = object;
        if (!ref) {
          if (object.name === "facade" || object.name === "screen") occluders.push(object);
          return;
        }
        // Thay mặt dốc phẳng bằng bậc và ghế rời; giữ mặt dốc (ẩn) để bắt chạm.
        object.visible = false;
        const rows = seatRows.get(standKey(ref)) ?? [];
        const furnished = furnishStand(
          slopes.get(object.name)?.triangles ?? [],
          rows.map((row) => row.length),
          above(object.name),
        );
        const stepGeometry = new BufferGeometry();
        stepGeometry.setAttribute("position", new BufferAttribute(furnished.steps, 3));
        stepGeometry.computeVertexNormals();
        addGrainUv(stepGeometry, furnished.steps, 5);
        rails.push(furnished.rail);
        const steps = new Mesh(
          stepGeometry,
          new MeshLambertMaterial({
            color: STEP_COLOR,
            side: DoubleSide,
            map: grain.concrete,
          }),
        );
        const count = furnished.seats.length / SEAT_STRIDE;
        const seats = new InstancedMesh(
          farSeat,
          new MeshStandardMaterial({ roughness: 0.45, metalness: 0 }),
          count,
        );
        const matrix = new Matrix4();
        const scale = new Vector3();
        for (let i = 0; i < count; i += 1) {
          const [x = 0, y = 0, z = 0, yaw = 0, size = 1] = furnished.seats.subarray(
            i * SEAT_STRIDE,
            (i + 1) * SEAT_STRIDE,
          );
          matrix.makeRotationY(yaw).scale(scale.setScalar(size)).setPosition(x, y, z);
          seats.setMatrixAt(i, matrix);
        }
        for (const item of [steps, seats]) {
          item.castShadow = true;
          item.receiveShadow = true;
          scene.add(item);
        }
        // Tính theo phần có ghế: mặt dốc gốc còn chui xuống dưới tầng trên.
        const center = new Box3().setFromObject(steps).getCenter(new Vector3());
        const label = textSprite(names.get(standKey(ref)) ?? "");
        label.scale.set(14, 7, 1);
        label.position.copy(center).setY(center.y + 4);
        scene.add(label);
        const facing = new Vector3(-center.x, 0, -center.z).normalize().setY(1.4).normalize();
        stands.push({
          ref,
          mesh: object,
          seats,
          steps,
          points: rows.flat(),
          places: furnished.seats,
          label,
          center,
          facing,
        });
      });
      if (stands.length === 0) throw new Error("Model has none of the mapped stands");
      scene.add(createRailings(rails));
      renderer.shadowMap.needsUpdate = true;
      applyMode();
      latest.current.onReady();
      show();
    })
    .catch(() => {
      if (!disposed) latest.current.onFail();
    });

  setControls();
  canvas.style.cursor = "grab";
  resize.observe(host);
  stageRef.current = {
    paint,
    show,
    handle: {
      zoomBy: (factor) => {
        if (mode === "seat" || flight) return;
        const offset = camera.position.clone().sub(controls.target);
        const distance = Math.min(
          controls.maxDistance,
          Math.max(controls.minDistance, offset.length() / factor),
        );
        moved = true;
        camera.position.copy(controls.target).add(offset.setLength(distance));
        invalidate();
      },
      fit: () => {
        // Đang ở cả sân mà đã xoay đi: về góc nhìn đầu. Từ khu hoặc ghế thì `show` tự bay về.
        if (mode === "home") goHome();
      },
    },
  };

  return () => {
    disposed = true;
    stageRef.current = null;
    cancelAnimationFrame(frame);
    resize.disconnect();
    controls.dispose();
    canvas.removeEventListener("webglcontextlost", onLost);
    scene.traverse((object) => {
      if (object instanceof Mesh) {
        object.geometry.dispose();
        (object.material as MeshLambertMaterial).dispose();
        if (object instanceof InstancedMesh) object.dispose();
      } else if (object instanceof Sprite) {
        object.material.map?.dispose();
        object.material.dispose();
      }
    });
    farSeat.dispose();
    nearSeat.dispose();
    for (const texture of textures) texture.dispose();
    renderer.dispose();
    // Trình duyệt chỉ cho một số ít ngữ cảnh WebGL: trả ngay, không đợi dọn rác.
    renderer.forceContextLoss();
    canvas.remove();
  };
}

/**
 * Một chiếc ghế: mặt ngồi và lưng tựa rời nhau, gốc ở mặt bậc, nhìn theo +Z. `detailed` dùng cho ghế
 * gần mắt người xem: cạnh bo tròn và có chân đỡ; còn lại là khối hộp cho nhẹ.
 */
function seatGeometry(detailed: boolean): BufferGeometry {
  const slab = (width: number, height: number, depth: number) =>
    detailed
      ? new RoundedBoxGeometry(width, height, depth, 2, Math.min(width, height, depth) * 0.45)
      : new BoxGeometry(width, height, depth);
  const pan = slab(0.54, 0.09, 0.44).rotateX(-0.08).translate(0, 0.43, 0.06);
  const back = slab(0.54, 0.46, 0.07).rotateX(-0.2).translate(0, 0.7, -0.23);
  const parts = [pan, back];
  if (detailed) parts.push(new BoxGeometry(0.1, 0.4, 0.26).translate(0, 0.2, 0));
  const merged = mergeGeometries(parts.map((part) => (part.index ? part.toNonIndexed() : part)));
  for (const part of parts) part.dispose();
  return merged;
}

function pointerAt(event: PointerEvent, rect: DOMRect): Vector2 {
  return new Vector2(
    ((event.clientX - rect.left) / rect.width) * 2 - 1,
    1 - ((event.clientY - rect.top) / rect.height) * 2,
  );
}

/** Vân lấm tấm lặp được (cỏ, bê tông): xám từ `low` tới 1, nhân với màu vật liệu. */
function noiseTexture(low: number): Texture {
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  // Ngẫu nhiên có hạt cố định để mỗi lần mở đều giống nhau.
  let seed = 7;
  const random = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const coarse = Array.from({ length: 16 * 16 }, random);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      // Mảng loang lớn (nội suy giữa 16 × 16 ô, khép kín hai mép) cộng hạt nhỏ.
      const [cx, cy] = [Math.floor(x / 8), Math.floor(y / 8)];
      const [fx, fy] = [(x % 8) / 8, (y % 8) / 8];
      const cell = (i: number, j: number) => coarse[((cy + j) % 16) * 16 + ((cx + i) % 16)] ?? 0;
      const patch =
        (cell(0, 0) * (1 - fx) + cell(1, 0) * fx) * (1 - fy) +
        (cell(0, 1) * (1 - fx) + cell(1, 1) * fx) * fy;
      const value = Math.round(255 * (low + (1 - low) * (0.45 * patch + 0.55 * random())));
      data.set([value, value, value, 255], (y * size + x) * 4);
    }
  }
  const texture = new DataTexture(data, size, size);
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

/** UV chiếu theo mặt phẳng gần nhất của từng tam giác; vân lặp mỗi `metres` mét. */
function addGrainUv(geometry: BufferGeometry, triangles: Float32Array, metres: number) {
  const uv = new Float32Array((triangles.length / 3) * 2);
  const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()];
  for (let i = 0; i < triangles.length; i += 9) {
    a.fromArray(triangles, i);
    b.fromArray(triangles, i + 3).sub(a);
    c.fromArray(triangles, i + 6).sub(a);
    const normal = b.cross(c);
    const [x, y, z] = [Math.abs(normal.x), Math.abs(normal.y), Math.abs(normal.z)];
    const [first, second] = y >= x && y >= z ? [0, 2] : x >= z ? [2, 1] : [0, 1];
    for (let k = 0; k < 3; k += 1) {
      uv[(i / 3 + k) * 2] = (triangles[i + k * 3 + first] ?? 0) / metres;
      uv[(i / 3 + k) * 2 + 1] = (triangles[i + k * 3 + second] ?? 0) / metres;
    }
  }
  geometry.setAttribute("uv", new BufferAttribute(uv, 2));
}

/** Lan can hai thanh ngang và cọc dọc mép trước mỗi khu. */
function createRailings(rails: readonly Float32Array[]): InstancedMesh {
  const bars: Matrix4[] = [];
  const [from, to, middle] = [new Vector3(), new Vector3(), new Vector3()];
  const turn = new Quaternion();
  const forward = new Vector3(0, 0, 1);
  const bar = (length: number, height: number) =>
    bars.push(
      new Matrix4().compose(
        new Vector3(middle.x, middle.y + height, middle.z),
        turn.clone(),
        new Vector3(0.05, 0.05, length),
      ),
    );
  for (const rail of rails) {
    for (let i = 0; i + 5 < rail.length; i += 3) {
      from.fromArray(rail, i);
      to.fromArray(rail, i + 3);
      middle.addVectors(from, to).multiplyScalar(0.5);
      const length = from.distanceTo(to);
      turn.setFromUnitVectors(forward, to.clone().sub(from).normalize());
      bar(length, 0.95);
      bar(length, 0.5);
      bars.push(
        new Matrix4().compose(
          from.clone().setY(from.y + 0.475),
          new Quaternion(),
          new Vector3(0.05, 0.95, 0.05),
        ),
      );
    }
  }
  const mesh = new InstancedMesh(
    new BoxGeometry(1, 1, 1),
    new MeshStandardMaterial({ color: 0xc8ccd2, roughness: 0.35, metalness: 0.3 }),
    bars.length,
  );
  bars.forEach((matrix, i) => mesh.setMatrixAt(i, matrix));
  return mesh;
}

/** Bốn cột đèn ngoài góc sân, chỉ hiện khi ngồi thử (nhìn từ trên cao sẽ che khán đài). */
function createFloodlights(): Group {
  const group = new Group();
  const pole = new MeshLambertMaterial({ color: 0x5a5e66 });
  const lamp = new MeshBasicMaterial({ color: 0xffffff });
  for (const [x, z] of [
    [-112, -98],
    [112, -98],
    [-112, 98],
    [112, 98],
  ] as const) {
    const mast = new Mesh(new CylinderGeometry(0.7, 1.4, 72, 8), pole);
    mast.position.set(x, 36, z);
    const head = new Group();
    head.position.set(x, 74, z);
    const frame = new Mesh(new BoxGeometry(17, 10, 0.8), pole);
    head.add(frame);
    const lamps = new InstancedMesh(new CircleGeometry(1.05, 14), lamp, 24);
    const matrix = new Matrix4();
    for (let i = 0; i < 24; i += 1) {
      lamps.setMatrixAt(
        i,
        matrix.makeTranslation(((i % 6) - 2.5) * 2.7, (Math.floor(i / 6) - 1.5) * 2.4, 0.5),
      );
    }
    head.add(lamps);
    head.lookAt(0, 0, 0);
    group.add(mast, head);
  }
  return group;
}

/** Bầu trời chập tối khi ngồi trong sân: chuyển màu từ chân trời lên đỉnh. */
function skyTexture(): Texture {
  const canvas = document.createElement("canvas");
  canvas.width = 4;
  canvas.height = 256;
  const context = canvas.getContext("2d");
  if (context) {
    const gradient = context.createLinearGradient(0, 0, 0, 256);
    gradient.addColorStop(0, "#060b16");
    gradient.addColorStop(0.33, "#13233f");
    gradient.addColorStop(0.5, "#4a5f80");
    gradient.addColorStop(1, "#4a5f80");
    context.fillStyle = gradient;
    context.fillRect(0, 0, 4, 256);
  }
  const texture = new CanvasTexture(canvas);
  texture.mapping = EquirectangularReflectionMapping;
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

/** Tọa độ thế giới của mọi đỉnh (mesh nén nên phải giải qua accessor và ma trận). */
function worldTriangles(mesh: Mesh): Float32Array {
  const { index, attributes } = mesh.geometry;
  const position = attributes.position as BufferAttribute;
  const count = index ? index.count : position.count;
  const out = new Float32Array(count * 3);
  const point = new Vector3();
  for (let i = 0; i < count; i += 1) {
    point.fromBufferAttribute(position, index ? index.getX(i) : i).applyMatrix4(mesh.matrixWorld);
    point.toArray(out, i * 3);
  }
  return out;
}

/** Chữ trắng viền tối luôn quay về camera, không bị vật khác che. */
function textSprite(text: string): Sprite {
  return new Sprite(new SpriteMaterial({ map: labelTexture(text), depthTest: false }));
}

function labelTexture(text: string): Texture {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 64;
  const context = canvas.getContext("2d");
  if (context) {
    context.font = `800 40px ${FONT}`;
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.lineWidth = 8;
    context.lineJoin = "round";
    context.strokeStyle = MAP_COLORS.stageText;
    context.strokeText(text, 64, 34, 120);
    context.fillStyle = MAP_COLORS.selected;
    context.fillText(text, 64, 34, 120);
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}
