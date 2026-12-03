import Konva from "konva";
import type { LabelledShape, Shape } from "@/lib/seatmap/geometry";

// Hình Konva dùng chung cho sơ đồ xem (seat-map-canvas) và trình kéo thả vị trí (placement-editor).

export const FONT = "Bricolage Grotesque, system-ui, sans-serif";

/** Node Konva cho một hình của geometry (đã có tọa độ thế giới). */
export function shapeNode(shape: Shape, style: Konva.ShapeConfig): Konva.Shape {
  switch (shape.kind) {
    case "arc":
      // Konva.Arc đo góc theo chiều kim đồng hồ từ trục x; góc của geometry đo từ trục thẳng lên.
      return new Konva.Arc({
        ...style,
        x: 0,
        y: 0,
        innerRadius: shape.innerRadius,
        outerRadius: shape.outerRadius,
        rotation: -90 + (shape.startAngle * 180) / Math.PI,
        angle: ((shape.endAngle - shape.startAngle) * 180) / Math.PI,
      });
    case "rect":
      // Xoay quanh tâm khung (hợp đồng #113), Konva mặc định xoay quanh góc trên-trái: dời gốc.
      return new Konva.Rect({
        ...style,
        x: shape.x + shape.width / 2,
        y: shape.y + shape.height / 2,
        width: shape.width,
        height: shape.height,
        offsetX: shape.width / 2,
        offsetY: shape.height / 2,
        rotation: shape.rotation,
      });
    case "ellipse":
      return new Konva.Ellipse({
        ...style,
        x: shape.x + shape.width / 2,
        y: shape.y + shape.height / 2,
        radiusX: shape.width / 2,
        radiusY: shape.height / 2,
        rotation: shape.rotation,
      });
    case "polygon":
      return new Konva.Line({ ...style, points: shape.points.flat(), closed: true });
  }
}

/** Chữ căn giữa trong hình (tên khu đứng, "Sân khấu"). */
export function labelNode(item: LabelledShape, text: string, fill: string): Konva.Text {
  return new Konva.Text({
    x: item.center.x - item.labelWidth / 2,
    y: item.center.y - item.fontSize * 1.2,
    width: item.labelWidth,
    height: item.fontSize * 2.4,
    align: "center",
    verticalAlign: "middle",
    text,
    fontSize: item.fontSize,
    fontStyle: "800",
    fontFamily: FONT,
    fill,
    wrap: "word",
    ellipsis: true,
  });
}
