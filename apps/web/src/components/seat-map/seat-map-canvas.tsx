import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
} from "react";
import Konva from "konva";
import {
  SEAT_RADIUS,
  seatName,
  type Bounds,
  type SeatMapGeometry,
  type SeatPoint,
} from "@/lib/seatmap/geometry";
import { MAP_COLORS, textOn } from "@/lib/seatmap/colors";
import { SeatIndex } from "@/lib/seatmap/hit-test";
import { FONT, labelNode, shapeNode } from "./konva-shapes";
import type { SeatStatus } from "@/lib/seatmap/selection";

// Sơ đồ ghế trên canvas (Konva). 10k ghế nếu mỗi ghế là một node thì kéo/zoom chậm, nên mỗi block
// là MỘT Konva.Shape tự vẽ cả lô ghế (`sceneFunc`), tắt hit graph; bấm ghế tra bằng lưới không gian.
// Bảng sơ đồ luôn nền tối như wireframe V-105 `Seat-D`, ở cả hai theme.

const MIN_SCALE_FACTOR = 0.8;
const MAX_SCALE = 6;
/** Dưới mức phóng này vẽ ô vuông thay hình tròn (nhanh hơn, ở cỡ này mắt không phân biệt được). */
const DETAIL_SCALE = 0.6;
/** Từ mức phóng này ghế đủ lớn để ghi mã ghế bên trong. */
const SEAT_NAME_SCALE = 2.2;
/** Bấm lệch tối đa bao nhiêu pixel màn hình vẫn tính là trúng ghế (vùng chạm ≥ 44px trên mobile). */
const TAP_SLOP_PX = 14;
export interface SeatMapHandle {
  zoomBy: (factor: number) => void;
  fit: () => void;
  focus: (bounds: Bounds) => void;
}

/** Phần sơ đồ đang mở: chưa chọn block, đã chọn block, hoặc đã chọn cả khu (mới chọn được ghế). */
export interface SeatArea {
  zone: number | null;
  block: number | null;
}

interface SeatMapCanvasProps {
  geometry: SeatMapGeometry;
  /** Bỏ trống: hiện đều cả sơ đồ, không ghi tên block/khu (xem trước của ban tổ chức). */
  area?: SeatArea;
  /** Màu theo hạng vé (ticket_class_id → màu). */
  classColors: ReadonlyMap<string, string>;
  statuses: ReadonlyMap<string, SeatStatus>;
  selected: ReadonlySet<string>;
  onSeatPress: (key: string) => void;
  /** Tên phần trung tâm; sân bóng thì là "Sân cỏ". */
  stageLabel?: string;
  /** Mô tả cho trình đọc màn hình (canvas không đọc được). */
  label: string;
  className?: string;
}

export const SeatMapCanvas = forwardRef<SeatMapHandle, SeatMapCanvasProps>(function SeatMapCanvas(
  {
    geometry,
    area,
    classColors,
    statuses,
    selected,
    onSeatPress,
    stageLabel = "Sân khấu",
    label,
    className,
  },
  ref,
) {
  const hostRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<Konva.Stage | null>(null);
  const layerRef = useRef<Konva.Layer | null>(null);
  const minScaleRef = useRef(0.1);
  // Dữ liệu vẽ đọc qua ref để sceneFunc luôn thấy bản mới mà không phải dựng lại Stage.
  const drawState = useRef({ area, classColors, statuses, selected });
  const pressRef = useRef(onSeatPress);
  const handleRef = useRef<SeatMapHandle | null>(null);
  const gaShapesRef = useRef<
    { area: SeatMapGeometry["gaAreas"][number]; shape: Konva.Shape; text: Konva.Text }[]
  >([]);
  const index = useMemo(() => new SeatIndex(geometry.seats), [geometry]);

  // Đổi trạng thái/lựa chọn/màu: cập nhật dữ liệu vẽ rồi chỉ vẽ lại layer, không dựng lại Stage.
  useLayoutEffect(() => {
    drawState.current = { area, classColors, statuses, selected };
    for (const { area: gaArea, shape, text } of gaShapesRef.current) {
      const color = classColors.get(gaArea.ticketClassId) ?? MAP_COLORS.label;
      shape.fill(color);
      text.fill(textOn(color));
    }
    layerRef.current?.batchDraw();
  }, [area, classColors, statuses, selected]);
  useLayoutEffect(() => {
    pressRef.current = onSeatPress;
  }, [onSeatPress]);

  // Dựng Stage một lần cho mỗi geometry.
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const stage = new Konva.Stage({
      container: host,
      width: host.clientWidth,
      height: host.clientHeight,
      draggable: true,
    });
    const layer = new Konva.Layer({ listening: false });
    stage.add(layer);
    stageRef.current = stage;
    layerRef.current = layer;

    // Sân khấu (chế độ theo vị trí chỉ có khi layout có `stage`).
    if (geometry.stage) {
      layer.add(
        shapeNode(geometry.stage.shape, { fill: MAP_COLORS.stage }),
        labelNode(geometry.stage, stageLabel, MAP_COLORS.stageText),
      );
    }

    // Viền Khu (chế độ theo vị trí): cho thấy hình dạng Khu Organizer đã vẽ, nằm dưới lớp ghế.
    for (const block of geometry.blocks) {
      if (!block.outline) continue;
      layer.add(
        shapeNode(block.outline, {
          stroke: MAP_COLORS.sold,
          strokeWidth: 1.5,
          strokeScaleEnabled: false,
          perfectDrawEnabled: false,
        }),
      );
    }

    // Khu đứng: mỗi khu một hình liền màu hạng vé, tên khu ở giữa.
    const gaShapes = geometry.gaAreas.map((area) => {
      const color = drawState.current.classColors.get(area.ticketClassId) ?? MAP_COLORS.label;
      const shape = shapeNode(area.shape, { fill: color });
      const text = labelNode(area, area.name, textOn(color));
      layer.add(shape, text);
      return { area, shape, text };
    });
    gaShapesRef.current = gaShapes;

    for (const block of geometry.blocks) {
      layer.add(
        new Konva.Shape({
          listening: false,
          perfectDrawEnabled: false,
          sceneFunc: (ctx) => {
            const {
              area: open,
              classColors: colors,
              statuses: status,
              selected: picked,
            } = drawState.current;
            const detailed = stage.scaleX() >= DETAIL_SCALE;
            const c = ctx._context;
            // Làm mờ phần ngoài block/khu đang mở. Konva tự khôi phục context sau mỗi shape.
            const outside =
              !!open &&
              ((open.zone !== null && open.zone !== block.zone) ||
                (open.block !== null && open.block !== block.block));
            c.globalAlpha = outside ? 0.2 : 1;
            const named =
              !!open && open.block !== null && !outside && stage.scaleX() >= SEAT_NAME_SCALE;
            c.font = `700 3.4px ${FONT}`;
            c.textAlign = "center";
            c.textBaseline = "middle";
            for (let i = block.start; i < block.end; i += 1) {
              const seat = geometry.seats[i];
              if (!seat) continue;
              const state = status.get(seat.key);
              const isPicked = picked.has(seat.key);
              if (state === "held" && !isPicked) {
                // Người khác đang giữ: vòng rỗng như wireframe.
                c.beginPath();
                c.arc(seat.x, seat.y, SEAT_RADIUS - 1, 0, Math.PI * 2);
                c.strokeStyle = MAP_COLORS.held;
                c.lineWidth = 1.6;
                c.stroke();
                continue;
              }
              c.fillStyle = isPicked
                ? MAP_COLORS.selected
                : state === "sold"
                  ? MAP_COLORS.sold
                  : (colors.get(seat.ticketClassId) ?? MAP_COLORS.label);
              if (detailed) {
                c.beginPath();
                c.arc(seat.x, seat.y, isPicked ? SEAT_RADIUS + 0.8 : SEAT_RADIUS, 0, Math.PI * 2);
                c.fill();
                if (named && state !== "sold") {
                  c.fillStyle = textOn(String(c.fillStyle));
                  c.fillText(seatName(seat), seat.x, seat.y, SEAT_RADIUS * 1.8);
                }
              } else {
                const s = SEAT_RADIUS * 1.8;
                c.fillRect(seat.x - s / 2, seat.y - s / 2, s, s);
              }
            }
          },
        }),
      );
    }

    // Nhãn hàng: chỉ hiện khi đủ lớn để đọc.
    const labels = new Konva.Group({ visible: false });
    for (const rowLabel of geometry.rowLabels) {
      labels.add(
        new Konva.Text({
          x: rowLabel.x - 10,
          y: rowLabel.y - 5,
          width: 20,
          align: "center",
          text: rowLabel.text,
          fontSize: 8,
          fontStyle: "700",
          fontFamily: FONT,
          fill: MAP_COLORS.label,
        }),
      );
    }
    layer.add(labels);

    // Tên block (bước 1) hoặc khu (bước 2) ngay trên sơ đồ, cỡ chữ cố định theo màn hình.
    const zoneAnchors = geometry.zones.map((zone) => ({
      text: zone.name,
      ...anchorOf(
        geometry.seats.filter((seat) => seat.zone === zone.index),
        zone.bounds,
      ),
    }));
    const blockAnchors = geometry.blocks.map((block) => ({
      text: `Khu ${block.name}`,
      zone: block.zone,
      ...anchorOf(geometry.seats.slice(block.start, block.end), block.bounds),
    }));
    layer.add(
      new Konva.Shape({
        listening: false,
        perfectDrawEnabled: false,
        sceneFunc: (ctx) => {
          const open = drawState.current.area;
          if (!open || open.block !== null) return;
          const c = ctx._context;
          const scale = stage.scaleX();
          const names =
            open.zone === null ? zoneAnchors : blockAnchors.filter((b) => b.zone === open.zone);
          c.font = `700 ${14 / scale}px ${FONT}`;
          c.textAlign = "center";
          c.textBaseline = "middle";
          for (const { text, x, y } of names) {
            const width = c.measureText(text).width + 20 / scale;
            const height = 28 / scale;
            c.fillStyle = MAP_COLORS.stage;
            c.beginPath();
            c.roundRect(x - width / 2, y - height / 2, width, height, height / 2);
            c.fill();
            c.fillStyle = MAP_COLORS.stageText;
            c.fillText(text, x, y);
          }
        },
      }),
    );

    const applyScale = (scale: number, anchor: { x: number; y: number }) => {
      const old = stage.scaleX();
      const next = Math.min(MAX_SCALE, Math.max(minScaleRef.current, scale));
      const world = { x: (anchor.x - stage.x()) / old, y: (anchor.y - stage.y()) / old };
      stage.scale({ x: next, y: next });
      stage.position({ x: anchor.x - world.x * next, y: anchor.y - world.y * next });
      labels.visible(next >= 1.2);
      layer.batchDraw();
    };

    const fitTo = (bounds: Bounds, padding: number) => {
      const w = stage.width();
      const h = stage.height();
      const bw = bounds.maxX - bounds.minX;
      const bh = bounds.maxY - bounds.minY;
      // Khung chưa có chỗ (đang đổi cỡ): tỉ lệ âm làm Konva lỗi và không vẽ lại nữa.
      if (w <= padding * 2 || h <= padding * 2) return stage.scaleX();
      const scale = Math.min((w - padding * 2) / bw, (h - padding * 2) / bh, MAX_SCALE);
      stage.scale({ x: scale, y: scale });
      stage.position({
        x: w / 2 - ((bounds.minX + bounds.maxX) / 2) * scale,
        y: h / 2 - ((bounds.minY + bounds.maxY) / 2) * scale,
      });
      labels.visible(scale >= 1.2);
      layer.batchDraw();
      return scale;
    };

    const fitAll = () => {
      const scale = fitTo(geometry.bounds, 16);
      minScaleRef.current = scale * MIN_SCALE_FACTOR;
    };
    fitAll();
    // Đổi cỡ khung thì giữ nguyên phần đang xem.
    let refit = () => {};

    stage.on("wheel", (e) => {
      e.evt.preventDefault();
      const pointer = stage.getPointerPosition();
      if (!pointer) return;
      const factor = e.evt.deltaY > 0 ? 1 / 1.15 : 1.15;
      applyScale(stage.scaleX() * factor, pointer);
    });

    // Chụm hai ngón để phóng to trên màn hình cảm ứng.
    let pinchDistance = 0;
    stage.on("touchmove", (e) => {
      const [a, b] = e.evt.touches;
      if (!a || !b) return;
      e.evt.preventDefault();
      if (stage.isDragging()) stage.stopDrag();
      const distance = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      const rect = host.getBoundingClientRect();
      const center = {
        x: (a.clientX + b.clientX) / 2 - rect.left,
        y: (a.clientY + b.clientY) / 2 - rect.top,
      };
      if (pinchDistance > 0) applyScale((stage.scaleX() * distance) / pinchDistance, center);
      pinchDistance = distance;
    });
    stage.on("touchend", () => {
      pinchDistance = 0;
    });

    // Bấm (không kéo) mới tính là chọn ghế.
    stage.on("click tap", () => {
      const pointer = stage.getPointerPosition();
      if (!pointer) return;
      const scale = stage.scaleX();
      const world = { x: (pointer.x - stage.x()) / scale, y: (pointer.y - stage.y()) / scale };
      const seat = index.nearest(world.x, world.y, Math.max(SEAT_RADIUS, TAP_SLOP_PX / scale));
      if (seat) pressRef.current(seat.key);
    });

    const resize = new ResizeObserver(() => {
      stage.size({ width: host.clientWidth, height: host.clientHeight });
      fitAll();
      refit();
    });
    resize.observe(host);

    handleRef.current = {
      zoomBy: (factor) =>
        applyScale(stage.scaleX() * factor, { x: stage.width() / 2, y: stage.height() / 2 }),
      fit: () => {
        refit = () => {};
        fitAll();
      },
      focus: (bounds) => {
        refit = () => void fitTo(bounds, 24);
        refit();
      },
    };

    return () => {
      resize.disconnect();
      stage.destroy();
      stageRef.current = null;
      layerRef.current = null;
      gaShapesRef.current = [];
      handleRef.current = null;
    };
  }, [geometry, index, stageLabel]);

  useImperativeHandle(
    ref,
    () => ({
      zoomBy: (factor) => handleRef.current?.zoomBy(factor),
      fit: () => handleRef.current?.fit(),
      focus: (bounds) => handleRef.current?.focus(bounds),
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
});

/** Điểm đặt tên: ghế giữa của hàng giữa (tâm khung của một dải cong có thể rơi ra ngoài dải). */
function anchorOf(seats: SeatPoint[], bounds: Bounds): { x: number; y: number } {
  const middleRow = Math.floor(Math.max(...seats.map((seat) => seat.row)) / 2);
  const centerX = (bounds.minX + bounds.maxX) / 2;
  let best = seats[0];
  for (const seat of seats) {
    if (seat.row !== middleRow) continue;
    if (
      !best ||
      best.row !== middleRow ||
      Math.abs(seat.x - centerX) < Math.abs(best.x - centerX)
    ) {
      best = seat;
    }
  }
  return { x: best?.x ?? centerX, y: best?.y ?? (bounds.minY + bounds.maxY) / 2 };
}
