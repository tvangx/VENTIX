import { useEffect, useLayoutEffect, useRef, useState } from "react";
import Konva from "konva";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Maximize2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { SEAT_RADIUS, type SeatMapGeometry } from "@/lib/seatmap/geometry";
import { MAP_COLORS, textOn } from "@/lib/seatmap/colors";
import type { Placement, SeatMapCanvasSize } from "@/lib/seatmap/layout";
import {
  shapeBounds,
  shapeCenter,
  shapeFromPlacement,
  type PlacedShape,
} from "@/lib/seatmap/shapes";
import {
  MIN_SIZE,
  movePlacement,
  placementBox,
  type PlacementId,
} from "@/lib/organizer/seat-map-placement";
import { snap } from "@/lib/organizer/placement-checks";
import { labelNode, shapeNode } from "./konva-shapes";

// Trình kéo thả vị trí (issue #106 phần 2). Vẽ trong đơn vị canvas của hợp đồng:
//   - kéo một hình để dời (ghế xem trước của Khu đi theo), bấm để chọn;
//   - hình đang chọn có tay nắm đổi cỡ và xoay (Konva.Transformer); polygon có thêm chấm ở mỗi
//     đỉnh để kéo, bấm đúp vào chấm để bỏ đỉnh;
//   - lăn chuột để phóng, kéo nền để dời khung nhìn;
//   - bật lưới thì góc khung, tay nắm và đỉnh bắt dính vào vạch lưới; hình chồng nhau viền đứt.
// Thả tay mới báo `onChange` (một lần mỗi thao tác); bản nháp kẹp vị trí vào canvas rồi truyền lại,
// component dựng lại các hình. Ô nhập số ở bước Sơ đồ là cách làm tương đương bằng bàn phím.

export interface PlacementItem {
  id: PlacementId;
  role: "stage" | "khu" | "ga";
  label: string;
  placement: Placement;
  /** Màu nền (khu đứng theo hạng vé). */
  fill?: string;
  /** Ghế của Khu trong `geometry.seats`: [start, end). */
  seats?: { start: number; end: number };
}

interface PlacementEditorProps {
  canvas: SeatMapCanvasSize;
  items: PlacementItem[];
  /** Geometry chế độ theo vị trí để vẽ ghế xem trước; null khi bản nháp còn lỗi. */
  geometry: SeatMapGeometry | null;
  classColors: ReadonlyMap<string, string>;
  selected: PlacementId | null;
  onSelect: (id: PlacementId | null) => void;
  onChange: (id: PlacementId, placement: Placement) => void;
  /** Kéo tay nắm ở cạnh phải, cạnh dưới hoặc góc của khung nơi tổ chức để đổi cỡ. */
  onCanvasChange?: (size: SeatMapCanvasSize) => void;
  readOnly?: boolean;
  /** Ảnh sơ đồ làm nền mờ để vẽ theo (vừa khung canvas, giữ tỉ lệ). */
  background?: { url: string; opacity: number } | null;
  /** Bước lưới bắt dính (đơn vị canvas); null là tắt. */
  grid?: number | null;
  /** Các hình đang chồng lên hình khác (viền đứt). */
  overlapping?: ReadonlySet<PlacementId>;
  /** Mô tả cho trình đọc màn hình. */
  label: string;
  /** Nút phóng to / thu nhỏ / vừa khung / dời khung nhìn ở góc dưới phải. */
  controls?: boolean;
  className?: string;
}

const SELECT_COLOR = MAP_COLORS.held;
const AREA_COLOR = "#303034";
const KHU_FILL = "rgba(161, 161, 170, 0.12)";
const GRID_COLOR = "rgba(161, 161, 170, 0.12)";
const OVERLAP_COLOR = "#ffffff";
const NO_OVERLAP: ReadonlySet<PlacementId> = new Set();
const HANDLE_RADIUS = 6;
const MAX_ZOOM = 8;
/** Cạnh tay nắm đổi cỡ nơi tổ chức, tính theo điểm ảnh màn hình. */
const CANVAS_HANDLE = 14;
const MIN_CANVAS_SIZE = 100;
const CANVAS_LIMIT = 10_000;

interface Built {
  id: PlacementId;
  group: Konva.Group;
  shape: Konva.Shape;
  item: PlacementItem;
}

export function PlacementEditor({
  canvas,
  items,
  geometry,
  classColors,
  selected,
  onSelect,
  onChange,
  onCanvasChange,
  readOnly = false,
  background = null,
  grid = null,
  overlapping = NO_OVERLAP,
  label,
  controls = false,
  className,
}: PlacementEditorProps) {
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const imageNodeRef = useRef<Konva.Image | null>(null);
  const opacityRef = useRef(background?.opacity ?? 0.5);
  const url = background?.url ?? null;
  const hostRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<Konva.Stage | null>(null);
  const layerRef = useRef<Konva.Layer | null>(null);
  const builtRef = useRef<Built[]>([]);
  const transformerRef = useRef<Konva.Transformer | null>(null);
  const handlesRef = useRef<Konva.Group | null>(null);
  const callbacks = useRef({ onSelect, onChange, onCanvasChange });
  const selectedRef = useRef(selected);
  const canvasRef = useRef(canvas);
  const fitRef = useRef<() => void>(() => undefined);
  const zoomRef = useRef<(factor: number) => void>(() => undefined);
  const panRef = useRef<(dx: number, dy: number) => void>(() => undefined);

  useLayoutEffect(() => {
    callbacks.current = { onSelect, onChange, onCanvasChange };
  }, [onSelect, onChange, onCanvasChange]);

  // Tải ảnh nền; đổi độ rõ thì chỉnh node có sẵn, không dựng lại.
  useEffect(() => {
    if (!url) {
      setImage(null);
      return;
    }
    let alive = true;
    const element = new Image();
    element.onload = () => {
      if (alive) setImage(element);
    };
    element.src = url;
    return () => {
      alive = false;
    };
  }, [url]);
  useEffect(() => {
    opacityRef.current = background?.opacity ?? 0.5;
    imageNodeRef.current?.opacity(opacityRef.current);
    layerRef.current?.batchDraw();
  }, [background?.opacity]);

  // Stage một lần: phóng/dời khung nhìn, bấm nền để bỏ chọn.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const stage = new Konva.Stage({
      container: host,
      width: host.clientWidth,
      height: host.clientHeight,
      draggable: true,
    });
    const layer = new Konva.Layer();
    stage.add(layer);
    stageRef.current = stage;
    layerRef.current = layer;

    const fit = () => {
      const { width, height } = canvasRef.current;
      const pad = 16;
      const scale = Math.min(
        (stage.width() - pad * 2) / width,
        (stage.height() - pad * 2) / height,
      );
      if (!(scale > 0)) return;
      stage.scale({ x: scale, y: scale });
      stage.position({
        x: (stage.width() - width * scale) / 2,
        y: (stage.height() - height * scale) / 2,
      });
      resizeHandles();
      layer.batchDraw();
    };
    fitRef.current = fit;

    // Chấm đỉnh polygon giữ cỡ trên màn hình khi phóng.
    const resizeHandles = () => {
      const r = HANDLE_RADIUS / stage.scaleX();
      handlesRef.current?.getChildren().forEach((node) => {
        if (node instanceof Konva.Circle) {
          node.radius(r);
          node.strokeWidth(2 / stage.scaleX());
        }
      });
      const side = CANVAS_HANDLE / stage.scaleX();
      layer.find(".canvas-handle").forEach((node) => {
        if (!(node instanceof Konva.Rect)) return;
        const kind = node.getAttr("kind") as CanvasHandleKind;
        node.size(handleSize(kind, side, canvasRef.current));
        node.offset({ x: node.width() / 2, y: node.height() / 2 });
      });
    };

    // Nút phóng/dời: phóng quanh tâm khung nhìn, dời theo điểm ảnh màn hình.
    zoomRef.current = (factor) => {
      const old = stage.scaleX();
      const next = Math.min(MAX_ZOOM, Math.max(0.01, old * factor));
      const center = { x: stage.width() / 2, y: stage.height() / 2 };
      const world = { x: (center.x - stage.x()) / old, y: (center.y - stage.y()) / old };
      stage.scale({ x: next, y: next });
      stage.position({ x: center.x - world.x * next, y: center.y - world.y * next });
      resizeHandles();
      layer.batchDraw();
    };
    panRef.current = (dx, dy) => {
      stage.position({ x: stage.x() + dx, y: stage.y() + dy });
      layer.batchDraw();
    };

    stage.on("wheel", (e) => {
      e.evt.preventDefault();
      const pointer = stage.getPointerPosition();
      if (!pointer) return;
      const old = stage.scaleX();
      const next = Math.min(MAX_ZOOM, Math.max(0.01, old * (e.evt.deltaY > 0 ? 1 / 1.15 : 1.15)));
      const world = { x: (pointer.x - stage.x()) / old, y: (pointer.y - stage.y()) / old };
      stage.scale({ x: next, y: next });
      stage.position({ x: pointer.x - world.x * next, y: pointer.y - world.y * next });
      resizeHandles();
      layer.batchDraw();
    });
    stage.on("mousedown touchstart", (e) => {
      if (e.target === stage || e.target.name() === "area") callbacks.current.onSelect(null);
    });

    const resize = new ResizeObserver(() => {
      stage.size({ width: host.clientWidth, height: host.clientHeight });
      fit();
    });
    resize.observe(host);
    fit();
    return () => {
      resize.disconnect();
      stage.destroy();
      stageRef.current = null;
      layerRef.current = null;
    };
  }, []);

  // Đổi cỡ canvas: vừa khung nhìn lại.
  useEffect(() => {
    canvasRef.current = canvas;
    fitRef.current();
  }, [canvas]);

  // Dựng lại các hình khi vị trí, ghế xem trước hoặc màu đổi.
  useEffect(() => {
    const stage = stageRef.current;
    const layer = layerRef.current;
    if (!stage || !layer) return;
    layer.destroyChildren();
    const area = new Konva.Rect({
      name: "area",
      x: 0,
      y: 0,
      width: canvas.width,
      height: canvas.height,
      fill: AREA_COLOR,
      stroke: MAP_COLORS.label,
      strokeWidth: 1,
      strokeScaleEnabled: false,
      dash: [6, 4],
    });
    layer.add(area);
    imageNodeRef.current = null;
    if (image && image.naturalWidth > 0 && image.naturalHeight > 0) {
      const fit = Math.min(canvas.width / image.naturalWidth, canvas.height / image.naturalHeight);
      const width = image.naturalWidth * fit;
      const height = image.naturalHeight * fit;
      const node = new Konva.Image({
        image,
        x: (canvas.width - width) / 2,
        y: (canvas.height - height) / 2,
        width,
        height,
        opacity: opacityRef.current,
        listening: false,
      });
      imageNodeRef.current = node;
      layer.add(node);
    }

    if (grid !== null && !readOnly) layer.add(gridNode(canvas, grid));

    // Sân khấu dưới cùng, rồi khu đứng, rồi Khu (Khu thường nhỏ, nằm trên để dễ bấm).
    const order = { stage: 0, ga: 1, khu: 2 } as const;
    const sorted = [...items].sort((a, b) => order[a.role] - order[b.role]);
    const built: Built[] = sorted.map((item) => {
      const placed = shapeFromPlacement(item.placement, 1);
      const fill =
        item.role === "stage"
          ? MAP_COLORS.stage
          : item.role === "ga"
            ? (item.fill ?? MAP_COLORS.label)
            : KHU_FILL;
      const group = new Konva.Group({ draggable: !readOnly, name: item.id });
      const shape = shapeNode(placed, {
        fill,
        stroke: MAP_COLORS.label,
        strokeEnabled: item.role === "khu",
        strokeWidth: 1.5,
        strokeScaleEnabled: false,
      });
      group.add(shape);

      if (item.role === "khu" && item.seats && geometry) {
        group.add(seatsNode(geometry, item.seats, classColors));
      }
      const textFill =
        item.role === "stage"
          ? MAP_COLORS.stageText
          : item.role === "ga"
            ? textOn(item.fill ?? MAP_COLORS.label)
            : "#e4e4e7";
      const text = labelNode(labelled(placed, item.role), item.label, textFill);
      text.listening(false);
      if (item.role === "khu") text.opacity(0.85);
      group.add(text);

      group.on("mousedown touchstart", () => callbacks.current.onSelect(item.id));
      // Giữ khung (trước xoay) trong canvas khi kéo.
      const box = placementBox(item.placement);
      group.dragBoundFunc(function (this: Konva.Node, pos) {
        const scale = stage.scaleX();
        const minX = -box.x;
        const maxX = canvasRef.current.width - box.x - box.width;
        const minY = -box.y;
        const maxY = canvasRef.current.height - box.y - box.height;
        const local = { x: (pos.x - stage.x()) / scale, y: (pos.y - stage.y()) / scale };
        return {
          x:
            stage.x() + Math.min(maxX, Math.max(minX, snap(box.x + local.x, grid) - box.x)) * scale,
          y:
            stage.y() + Math.min(maxY, Math.max(minY, snap(box.y + local.y, grid) - box.y)) * scale,
        };
      });
      group.on("dragend", () => {
        const dx = group.x();
        const dy = group.y();
        if (dx === 0 && dy === 0) return;
        callbacks.current.onChange(item.id, movePlacement(item.placement, dx, dy));
      });
      shape.on("transformstart", () => {
        // Ghế xem trước không co theo tay nắm: ẩn đến khi thả, dựng lại theo hình mới.
        group.getChildren().forEach((child) => {
          if (child !== shape) child.visible(false);
        });
      });
      shape.on("transformend", () => {
        callbacks.current.onChange(item.id, transformed(item.placement, shape));
      });
      layer.add(group);
      return { id: item.id, group, shape, item };
    });
    builtRef.current = built;
    if (!readOnly && callbacks.current.onCanvasChange) {
      addCanvasHandles(stage, layer, area, canvas, items, grid, (size) =>
        callbacks.current.onCanvasChange?.(size),
      );
    }

    const transformer: Konva.Transformer = new Konva.Transformer({
      rotateEnabled: true,
      flipEnabled: false,
      keepRatio: false,
      ignoreStroke: true,
      rotationSnaps: [0, 45, 90, 135, 180, 225, 270, 315],
      rotationSnapTolerance: 4,
      borderStroke: SELECT_COLOR,
      anchorStroke: SELECT_COLOR,
      anchorFill: "#ffffff",
      anchorSize: 10,
      // Chỉ bắt dính khi đổi cỡ hình chưa xoay: cạnh của hình xoay không song song với lưới.
      anchorDragBoundFunc: (_old, pos) => {
        const node = transformer.nodes()[0];
        if (grid === null || transformer.getActiveAnchor() === "rotater" || node?.rotation()) {
          return pos;
        }
        const scale = stage.scaleX();
        return {
          x: stage.x() + snap((pos.x - stage.x()) / scale, grid) * scale,
          y: stage.y() + snap((pos.y - stage.y()) / scale, grid) * scale,
        };
      },
      boundBoxFunc: (oldBox, newBox) => {
        const min = MIN_SIZE * stage.scaleX();
        return Math.abs(newBox.width) < min || Math.abs(newBox.height) < min ? oldBox : newBox;
      },
    });
    const handles = new Konva.Group();
    layer.add(transformer, handles);
    transformerRef.current = transformer;
    handlesRef.current = handles;
    applySelection();
    layer.batchDraw();
    // applySelection đọc ref nên không cần nằm trong deps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canvas, items, geometry, classColors, readOnly, image, grid, overlapping]);

  /** Viền xanh, tay nắm và chấm đỉnh cho hình đang chọn; không dựng lại các hình. */
  function applySelection() {
    const stage = stageRef.current;
    const transformer = transformerRef.current;
    const handles = handlesRef.current;
    if (!stage || !transformer || !handles) return;
    handles.destroyChildren();
    const current = builtRef.current.find((b) => b.id === selectedRef.current);
    handles.position({ x: 0, y: 0 });
    for (const b of builtRef.current) {
      const on = b === current;
      b.group.off("dragmove.handles");
      const clash = overlapping.has(b.id);
      b.shape.stroke(on ? SELECT_COLOR : clash ? OVERLAP_COLOR : MAP_COLORS.label);
      b.shape.strokeEnabled(on || clash || b.item.role === "khu");
      b.shape.strokeWidth(on ? 3 : clash ? 2 : 1.5);
      b.shape.dash(clash ? [8, 5] : []);
    }
    if (!current || readOnly) {
      transformer.nodes([]);
      stage.batchDraw();
      return;
    }
    current.group.moveToTop();
    transformer.nodes([current.shape]);
    transformer.moveToTop();
    handles.moveToTop();

    const placement = current.item.placement;
    if (!("x" in placement)) {
      const line = current.shape as Konva.Line;
      placement.shape.polygon.forEach(([x, y], index) => {
        const dot = new Konva.Circle({
          x,
          y,
          radius: HANDLE_RADIUS / stage.scaleX(),
          fill: "#ffffff",
          stroke: SELECT_COLOR,
          strokeWidth: 2 / stage.scaleX(),
          draggable: true,
        });
        dot.dragBoundFunc((pos) => {
          const scale = stage.scaleX();
          const { width, height } = canvasRef.current;
          return {
            x:
              stage.x() +
              Math.min(width, Math.max(0, snap((pos.x - stage.x()) / scale, grid))) * scale,
            y:
              stage.y() +
              Math.min(height, Math.max(0, snap((pos.y - stage.y()) / scale, grid))) * scale,
          };
        });
        dot.on("dragmove", () => {
          const points = [...line.points()];
          points[index * 2] = dot.x();
          points[index * 2 + 1] = dot.y();
          line.points(points);
        });
        dot.on("dragend", () => {
          const points = placement.shape.polygon.map(
            (p, i) => (i === index ? [dot.x(), dot.y()] : p) as [number, number],
          );
          callbacks.current.onChange(current.id, { shape: { polygon: points } });
        });
        dot.on("dblclick dbltap", () => {
          if (placement.shape.polygon.length <= 3) return;
          callbacks.current.onChange(current.id, {
            shape: { polygon: placement.shape.polygon.filter((_, i) => i !== index) },
          });
        });
        handles.add(dot);
      });
      // Kéo cả hình thì chấm đỉnh đi theo.
      current.group.on("dragmove.handles", () => {
        handles.position(current.group.position());
      });
    }
    stage.batchDraw();
  }

  useEffect(() => {
    selectedRef.current = selected;
    applySelection();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  const host = (
    <div
      ref={hostRef}
      role="img"
      aria-label={label}
      className={controls ? "size-full" : className}
      style={{ background: MAP_COLORS.background, touchAction: "none" }}
    />
  );
  if (!controls) return host;
  const PAN = 80;
  const tools = [
    { label: "Phóng to", icon: ZoomIn, run: () => zoomRef.current(1.25), area: "[grid-area:in]" },
    { label: "Thu nhỏ", icon: ZoomOut, run: () => zoomRef.current(0.8), area: "[grid-area:out]" },
    { label: "Vừa khung", icon: Maximize2, run: () => fitRef.current(), area: "[grid-area:fit]" },
    { label: "Dời lên", icon: ArrowUp, run: () => panRef.current(0, PAN), area: "[grid-area:up]" },
    {
      label: "Dời xuống",
      icon: ArrowDown,
      run: () => panRef.current(0, -PAN),
      area: "[grid-area:down]",
    },
    {
      label: "Dời sang trái",
      icon: ArrowLeft,
      run: () => panRef.current(PAN, 0),
      area: "[grid-area:left]",
    },
    {
      label: "Dời sang phải",
      icon: ArrowRight,
      run: () => panRef.current(-PAN, 0),
      area: "[grid-area:right]",
    },
  ];
  return (
    <div className={`relative ${className ?? ""}`}>
      {host}
      <div
        role="group"
        aria-label="Điều khiển khung nhìn"
        className="absolute right-3 bottom-3 grid grid-cols-[repeat(3,2.5rem)] grid-rows-[repeat(3,2.5rem)] gap-1 [grid-template-areas:'out_up_in'_'left_fit_right'_'._down_.']"
      >
        {tools.map(({ label: name, icon: Icon, run, area }) => (
          <button
            key={name}
            type="button"
            title={name}
            aria-label={name}
            onClick={run}
            className={`${area} inline-flex cursor-pointer items-center justify-center rounded-[0.625rem] border border-white/20 bg-[#1c1c20]/90 text-[#f4f4f5] outline-none transition-colors hover:bg-[#3f3f46] focus-visible:ring-[3px] focus-visible:ring-[#a7e8c5]`}
          >
            <Icon aria-hidden="true" className="size-[1.125rem]" />
          </button>
        ))}
      </div>
    </div>
  );
}

type CanvasHandleKind = "right" | "bottom" | "corner";

/** Tay nắm cạnh là thanh dài, tay nắm góc là ô vuông. */
function handleSize(kind: CanvasHandleKind, side: number, canvas: SeatMapCanvasSize) {
  if (kind === "right") return { width: side, height: Math.min(side * 4, canvas.height / 2) };
  if (kind === "bottom") return { width: Math.min(side * 4, canvas.width / 2), height: side };
  return { width: side, height: side };
}

/**
 * Tay nắm đổi cỡ nơi tổ chức (canvas): cạnh phải, cạnh dưới, góc dưới phải. Khung không co nhỏ hơn
 * phần đã đặt để không hình nào bị đẩy đi; thả tay mới báo cỡ mới.
 */
function addCanvasHandles(
  stage: Konva.Stage,
  layer: Konva.Layer,
  area: Konva.Rect,
  canvas: SeatMapCanvasSize,
  items: readonly PlacementItem[],
  grid: number | null,
  onResize: (size: SeatMapCanvasSize) => void,
) {
  const content = items.reduce(
    (acc, item) => {
      const box = placementBox(item.placement);
      return {
        width: Math.max(acc.width, box.x + box.width),
        height: Math.max(acc.height, box.y + box.height),
      };
    },
    { width: MIN_CANVAS_SIZE, height: MIN_CANVAS_SIZE },
  );
  const fitWidth = (x: number) =>
    Math.min(CANVAS_LIMIT, Math.max(Math.ceil(content.width), Math.round(snap(x, grid))));
  const fitHeight = (y: number) =>
    Math.min(CANVAS_LIMIT, Math.max(Math.ceil(content.height), Math.round(snap(y, grid))));

  const sizeLabel = new Konva.Text({
    name: "canvas-size",
    fill: "#ffffff",
    fontStyle: "bold",
    listening: false,
    visible: false,
  });
  const position = (kind: CanvasHandleKind, width: number, height: number) =>
    kind === "right"
      ? { x: width, y: height / 2 }
      : kind === "bottom"
        ? { x: width / 2, y: height }
        : { x: width, y: height };
  const kinds: CanvasHandleKind[] = ["right", "bottom", "corner"];
  const nodes = kinds.map((kind) => {
    const side = CANVAS_HANDLE / stage.scaleX();
    const size = handleSize(kind, side, canvas);
    const node = new Konva.Rect({
      name: "canvas-handle",
      ...position(kind, canvas.width, canvas.height),
      ...size,
      offset: { x: size.width / 2, y: size.height / 2 },
      fill: MAP_COLORS.held,
      stroke: "#ffffff",
      strokeWidth: 1.5,
      strokeScaleEnabled: false,
      cornerRadius: 3,
      draggable: true,
    });
    node.setAttr("kind", kind);
    const cursor = kind === "right" ? "ew-resize" : kind === "bottom" ? "ns-resize" : "nwse-resize";
    node.on("mouseenter", () => {
      stage.container().style.cursor = cursor;
    });
    node.on("mouseleave", () => {
      stage.container().style.cursor = "";
    });
    return { kind, node };
  });

  const live = { width: canvas.width, height: canvas.height };
  const update = () => {
    area.size(live);
    for (const { kind, node } of nodes) node.position(position(kind, live.width, live.height));
    const scale = stage.scaleX();
    sizeLabel.fontSize(13 / scale);
    sizeLabel.text(`${live.width} × ${live.height}`);
    sizeLabel.position({ x: live.width + 10 / scale, y: live.height + 6 / scale });
    sizeLabel.visible(true);
    layer.batchDraw();
  };
  for (const { kind, node } of nodes) {
    // Giữ tay nắm trên cạnh của nó: cạnh phải chỉ đi ngang, cạnh dưới chỉ đi dọc.
    node.dragBoundFunc((pos) => {
      const scale = stage.scaleX();
      const local = { x: (pos.x - stage.x()) / scale, y: (pos.y - stage.y()) / scale };
      const width = kind === "bottom" ? live.width : fitWidth(local.x);
      const height = kind === "right" ? live.height : fitHeight(local.y);
      const at = position(kind, width, height);
      return { x: stage.x() + at.x * scale, y: stage.y() + at.y * scale };
    });
    node.on("dragmove", () => {
      if (kind !== "bottom") live.width = fitWidth(node.x());
      if (kind !== "right") live.height = fitHeight(node.y());
      update();
    });
    node.on("dragend", () => {
      sizeLabel.visible(false);
      if (live.width !== canvas.width || live.height !== canvas.height) onResize({ ...live });
    });
  }
  layer.add(sizeLabel, ...nodes.map(({ node }) => node));
}

/** Lưới bắt dính: một Shape vẽ mọi vạch, nét giữ 1px khi phóng. */
function gridNode(canvas: SeatMapCanvasSize, step: number): Konva.Shape {
  return new Konva.Shape({
    listening: false,
    perfectDrawEnabled: false,
    stroke: GRID_COLOR,
    strokeWidth: 1,
    strokeScaleEnabled: false,
    sceneFunc: (ctx, shape) => {
      ctx.beginPath();
      for (let x = step; x < canvas.width; x += step) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, canvas.height);
      }
      for (let y = step; y < canvas.height; y += step) {
        ctx.moveTo(0, y);
        ctx.lineTo(canvas.width, y);
      }
      ctx.strokeShape(shape);
    },
  });
}

/** Ghế xem trước của một Khu: một Shape tự vẽ cả lô, đổi từ điểm thế giới về đơn vị canvas. */
function seatsNode(
  geometry: SeatMapGeometry,
  range: { start: number; end: number },
  classColors: ReadonlyMap<string, string>,
): Konva.Shape {
  const k = 1 / geometry.scale;
  return new Konva.Shape({
    listening: false,
    perfectDrawEnabled: false,
    scaleX: k,
    scaleY: k,
    sceneFunc: (ctx) => {
      const c = ctx._context;
      for (let i = range.start; i < range.end; i += 1) {
        const seat = geometry.seats[i];
        if (!seat) continue;
        c.fillStyle = classColors.get(seat.ticketClassId) ?? MAP_COLORS.label;
        c.beginPath();
        c.arc(seat.x, seat.y, SEAT_RADIUS, 0, Math.PI * 2);
        c.fill();
      }
    },
  });
}

function labelled(shape: PlacedShape, role: PlacementItem["role"]) {
  const bounds = shapeBounds(shape);
  const width = bounds.maxX - bounds.minX;
  const height = bounds.maxY - bounds.minY;
  const labelWidth = width * 0.8;
  const max = role === "khu" ? 28 : 48;
  return {
    shape,
    center: shapeCenter(shape),
    labelWidth,
    fontSize: Math.max(8, Math.min(max, height / 3, labelWidth / 6)),
    bounds,
  };
}

/** Đọc kết quả tay nắm: khung theo tâm + cỡ + góc; polygon lấy đỉnh qua phép biến đổi của node. */
function transformed(placement: Placement, node: Konva.Shape): Placement {
  if ("x" in placement) {
    const width =
      node instanceof Konva.Ellipse
        ? node.radiusX() * 2 * node.scaleX()
        : node.width() * node.scaleX();
    const height =
      node instanceof Konva.Ellipse
        ? node.radiusY() * 2 * node.scaleY()
        : node.height() * node.scaleY();
    return {
      shape: placement.shape,
      x: node.x() - width / 2,
      y: node.y() - height / 2,
      width,
      height,
      rotation: node.rotation(),
    };
  }
  const transform = node.getTransform();
  return {
    shape: {
      polygon: placement.shape.polygon.map(([x, y]) => {
        const p = transform.point({ x, y });
        return [p.x, p.y];
      }),
    },
  };
}
