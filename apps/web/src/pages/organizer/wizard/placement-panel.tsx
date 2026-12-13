import { useState } from "react";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import type { PlacementItem } from "@/components/seat-map/placement-editor";
import { parseIntegerInput } from "@/lib/organizer/forms";
import { gridStep } from "@/lib/organizer/placement-checks";
import {
  addVertex,
  applyPreset,
  CANVAS_MAX,
  convertShape,
  flipPlacement,
  PRESETS,
  presetPoints,
  rotatePlacement,
  placementBox,
  POLYGON_MAX,
  POLYGON_MIN,
  removeVertex,
  resizeCanvas,
  setBox,
  setPlacement,
  shapeKind,
  toggleStage,
  type PlacementId,
  type PlacementState,
  type ShapeKind,
} from "@/lib/organizer/seat-map-placement";
import { cn } from "@/lib/utils";

// Bảng chỉnh vị trí cạnh trình kéo thả: khung sơ đồ, sân khấu, kiểu hình và số đo của phần đang
// chọn. Mọi thao tác kéo thả đều làm được ở đây bằng bàn phím (ô số, nút).
// Ảnh nền (#106 phần 3): Organizer chọn ảnh sơ đồ tự vẽ để vẽ theo. Ảnh hiện ngay (object URL),
// đồng thời được tải lên server; có `imageKey` thì được lưu cùng sơ đồ trong `layout.background`.

/** Ảnh nền để vẽ theo. */
export interface BackgroundImage {
  url: string;
  name: string;
  width: number;
  height: number;
  /** 0.1–1. */
  opacity: number;
  /** File vừa chọn, chờ tải lên. */
  file?: File;
  /** Có sau khi server nhận ảnh: lưu được cùng sơ đồ. */
  imageKey?: string;
  status?: "uploading" | "saved" | "error";
}

const IMAGE_TYPES = "image/png,image/jpeg,image/webp";
const IMAGE_MAX_BYTES = 15 * 1024 * 1024;

const input =
  "h-10 w-full min-w-0 rounded-[0.625rem] border-0 border-b-[3px] border-input bg-field px-2.5 text-[0.9375rem] text-foreground outline-none focus-visible:border-link focus-visible:ring-[3px] focus-visible:ring-ring/40 disabled:opacity-60";

const SHAPES: { kind: ShapeKind; label: string }[] = [
  { kind: "rect", label: "Chữ nhật" },
  { kind: "ellipse", label: "Elip" },
  { kind: "polygon", label: "Đa giác" },
];

const OVERLAPS_SHOWN = 5;

function itemName(item: PlacementItem): string {
  if (item.role === "stage") return "Sân khấu";
  return item.role === "ga" ? `Khu đứng ${item.label}` : `Khu ${item.label}`;
}

export function PlacementPanel({
  state,
  items,
  selected,
  readOnly,
  onSelect,
  onState,
  onReset,
  background,
  onBackground,
  snapToGrid,
  onSnapToGrid,
  overlaps,
  className,
}: {
  state: PlacementState;
  items: PlacementItem[];
  selected: PlacementId | null;
  readOnly: boolean;
  onSelect: (id: PlacementId | null) => void;
  onState: (next: PlacementState) => void;
  onReset: () => void;
  background: BackgroundImage | null;
  onBackground: (next: BackgroundImage | null) => void;
  snapToGrid: boolean;
  onSnapToGrid: (on: boolean) => void;
  overlaps: [PlacementItem, PlacementItem][];
  className?: string;
}) {
  const canvas = state.frame.canvas;
  const item = items.find((i) => i.id === selected) ?? null;
  if (!canvas) return null;
  const change = (id: PlacementId, fn: Parameters<typeof setPlacement>[2]) =>
    onState(setPlacement(state, id, fn));

  return (
    <div
      className={cn("flex flex-col gap-4 bg-card p-4 rounded-[1.125rem]", className)}
      role="group"
      aria-label="Chỉnh vị trí"
    >
      <label className="flex flex-col gap-1 text-sm font-semibold">
        Phần đang chọn
        <select
          className={cn(input, "cursor-pointer")}
          value={selected ?? ""}
          onChange={(e) => onSelect((e.target.value || null) as PlacementId | null)}
        >
          <option value="">Chưa chọn (bấm một hình trên sơ đồ)</option>
          {items.map((i) => (
            <option key={i.id} value={i.id}>
              {itemName(i)}
            </option>
          ))}
        </select>
      </label>

      {item && !readOnly ? (
        <ItemFields
          key={item.id}
          item={item}
          onChange={(placement) => change(item.id, placement)}
          onShape={(kind) => change(item.id, convertShape(item.placement, kind, canvas))}
          onPreset={(preset) => change(item.id, applyPreset(item.placement, preset, canvas))}
        />
      ) : null}

      <div role="status">
        {overlaps.length > 0 && !readOnly ? (
          <div className="text-[0.9375rem]">
            <p className="m-0 font-bold">
              Có {overlaps.length} cặp hình chồng lên nhau (viền đứt trên sơ đồ). Vẫn lưu được.
            </p>
            <ul className="m-0 mt-1 list-disc pl-5">
              {overlaps.slice(0, OVERLAPS_SHOWN).map(([a, b]) => (
                <li key={`${a.id}|${b.id}`}>
                  {itemName(a)} và {itemName(b)}
                </li>
              ))}
              {overlaps.length > OVERLAPS_SHOWN ? (
                <li>và {overlaps.length - OVERLAPS_SHOWN} cặp khác</li>
              ) : null}
            </ul>
          </div>
        ) : null}
      </div>

      {/* Ít dùng: gom lại, gập được, để công cụ của phần đang chọn nằm ngay dưới sơ đồ. */}
      <details className="group flex flex-col gap-4 border-t border-foreground/10 pt-3">
        <summary className="cursor-pointer list-none text-[0.9375rem] font-bold">
          <span className="inline-block transition-transform group-open:rotate-90">›</span> Khung,
          lưới và ảnh nền
        </summary>
        <div className="mt-3 flex flex-col gap-4">
          <div className="flex flex-wrap items-end gap-3">
            <NumberField
              label="Khung rộng"
              value={canvas.width}
              min={1}
              max={CANVAS_MAX}
              disabled={readOnly}
              onCommit={(width) => onState(resizeCanvas(state, { ...canvas, width }))}
            />
            <NumberField
              label="Khung cao"
              value={canvas.height}
              min={1}
              max={CANVAS_MAX}
              disabled={readOnly}
              onCommit={(height) => onState(resizeCanvas(state, { ...canvas, height }))}
            />
            {readOnly ? null : (
              <>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    const next = toggleStage(state);
                    onState(next);
                    onSelect(next.frame.stage ? "stage" : null);
                  }}
                >
                  {state.frame.stage ? "Bỏ sân khấu" : "Thêm sân khấu"}
                </Button>
                <Button type="button" variant="outline" onClick={onReset}>
                  Xếp lại từ đầu
                </Button>
              </>
            )}
          </div>

          {readOnly ? null : (
            <label className="flex cursor-pointer items-center gap-2 text-[0.9375rem] font-semibold">
              <input
                type="checkbox"
                className="size-5 accent-primary"
                checked={snapToGrid}
                onChange={(e) => onSnapToGrid(e.target.checked)}
              />
              Bắt dính lưới ({gridStep(canvas)} đơn vị)
            </label>
          )}

          {readOnly ? null : (
            <BackgroundFields
              background={background}
              onBackground={onBackground}
              onFitCanvas={(image) =>
                onState(
                  resizeCanvas(state, {
                    width: canvas.width,
                    height: Math.min(CANVAS_MAX, (canvas.width * image.height) / image.width),
                  }),
                )
              }
            />
          )}
        </div>
      </details>
    </div>
  );
}

function ItemFields({
  item,
  onChange,
  onShape,
  onPreset,
}: {
  item: PlacementItem;
  onChange: (placement: PlacementItem["placement"]) => void;
  onShape: (kind: ShapeKind) => void;
  onPreset: (preset: (typeof PRESETS)[number]["id"]) => void;
}) {
  const placement = item.placement;
  const kind = shapeKind(placement);
  const box = placementBox(placement);
  const rotation = "x" in placement ? (placement.rotation ?? 0) : null;
  const points = "x" in placement ? 0 : placement.shape.polygon.length;
  return (
    <div className="flex flex-col gap-3">
      <div role="group" aria-label="Kiểu hình" className="flex flex-wrap gap-2">
        {SHAPES.map((s) => (
          <Button
            key={s.kind}
            type="button"
            size="sm"
            variant={kind === s.kind ? "default" : "outline"}
            aria-pressed={kind === s.kind}
            onClick={() => onShape(s.kind)}
          >
            {s.label}
          </Button>
        ))}
      </div>
      <div role="group" aria-label="Hình mẫu" className="flex flex-col gap-2">
        <span className="text-sm font-semibold">Hình mẫu (vừa khung hiện tại)</span>
        <div className="flex flex-wrap gap-2">
          {PRESETS.map((preset) => (
            <Button
              key={preset.id}
              type="button"
              size="sm"
              variant="outline"
              onClick={() => onPreset(preset.id)}
            >
              <PresetIcon points={presetPoints(preset.id)} />
              {preset.label}
            </Button>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <NumberField
          label="X"
          value={box.x}
          min={0}
          max={CANVAS_MAX}
          onCommit={(x) => onChange(setBox(placement, { x }))}
        />
        <NumberField
          label="Y"
          value={box.y}
          min={0}
          max={CANVAS_MAX}
          onCommit={(y) => onChange(setBox(placement, { y }))}
        />
        <NumberField
          label="Rộng"
          value={box.width}
          min={1}
          max={CANVAS_MAX}
          onCommit={(width) => onChange(setBox(placement, { width }))}
        />
        <NumberField
          label="Cao"
          value={box.height}
          min={1}
          max={CANVAS_MAX}
          onCommit={(height) => onChange(setBox(placement, { height }))}
        />
        {rotation !== null ? (
          <NumberField
            label="Xoay (độ)"
            value={rotation}
            min={-360}
            max={360}
            allowNegative
            onCommit={(value) => onChange(setBox(placement, { rotation: value }))}
          />
        ) : null}
      </div>
      <div role="group" aria-label="Xoay, lật" className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => onChange(rotatePlacement(placement, -90))}
        >
          Xoay trái 90°
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => onChange(rotatePlacement(placement, 90))}
        >
          Xoay phải 90°
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => onChange(flipPlacement(placement, "horizontal"))}
        >
          Lật ngang
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => onChange(flipPlacement(placement, "vertical"))}
        >
          Lật dọc
        </Button>
      </div>
      {kind === "polygon" ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[0.9375rem]">{points} đỉnh</span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={points >= POLYGON_MAX}
            onClick={() => onChange(addVertex(placement))}
          >
            Thêm đỉnh
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={points <= POLYGON_MIN}
            onClick={() => onChange(removeVertex(placement))}
          >
            Bớt đỉnh
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/** Hình minh họa nhỏ của hình mẫu trên nút (trang trí, nhãn chữ đã đủ nghĩa). */
function PresetIcon({ points }: { points: [number, number][] }) {
  return (
    <svg aria-hidden="true" viewBox="-0.08 -0.08 1.16 1.16" className="size-5 shrink-0">
      <polygon
        points={points.map(([x, y]) => `${x},${y}`).join(" ")}
        fill="currentColor"
        fillOpacity={0.25}
        stroke="currentColor"
        strokeWidth={0.07}
        strokeLinejoin="round"
      />
    </svg>
  );
}

function BackgroundFields({
  background,
  onBackground,
  onFitCanvas,
}: {
  background: BackgroundImage | null;
  onBackground: (next: BackgroundImage | null) => void;
  onFitCanvas: (image: BackgroundImage) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const pick = (file: File | undefined) => {
    setError(null);
    if (!file) return;
    if (!IMAGE_TYPES.split(",").includes(file.type)) {
      setError("Chỉ nhận ảnh PNG, JPEG hoặc WebP.");
      return;
    }
    if (file.size > IMAGE_MAX_BYTES) {
      setError("Ảnh tối đa 15 MB.");
      return;
    }
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () =>
      onBackground({
        url,
        name: file.name,
        width: image.naturalWidth,
        height: image.naturalHeight,
        opacity: background?.opacity ?? 0.5,
        file,
        status: "uploading",
      });
    image.onerror = () => {
      URL.revokeObjectURL(url);
      setError("Không đọc được ảnh này.");
    };
    image.src = url;
  };
  return (
    <div role="group" aria-label="Ảnh nền" className="flex flex-col gap-2">
      <span className="text-sm font-semibold">Ảnh sơ đồ làm nền để vẽ theo</span>
      <p className="m-0 text-[0.9375rem]">
        Chọn ảnh sơ đồ địa điểm (ảnh chụp, bản vẽ tay) để hiện mờ dưới sơ đồ, rồi kéo các khu khớp
        theo ảnh. Ảnh được lưu cùng sơ đồ khi bấm Lưu.
      </p>
      {background?.status === "uploading" ? (
        <p role="status" className="m-0 text-sm">
          Đang tải ảnh lên…
        </p>
      ) : background?.status === "error" ? (
        <p role="alert" className="m-0 text-sm font-bold text-destructive">
          Chưa tải được ảnh lên máy chủ; ảnh chỉ hiện trên máy này và sẽ không được lưu. Thử chọn
          lại.
        </p>
      ) : background?.imageKey ? (
        <p className="m-0 text-sm text-muted-foreground">Ảnh đã được tải lên, sẽ lưu cùng sơ đồ.</p>
      ) : null}
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm font-semibold">
          {background ? "Đổi ảnh nền" : "Chọn ảnh nền"}
          <input
            type="file"
            accept={IMAGE_TYPES}
            className="text-[0.9375rem]"
            onChange={(e) => {
              pick(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </label>
        {background ? (
          <>
            <label className="flex w-44 flex-col gap-1 text-sm font-semibold">
              Độ rõ ảnh {Math.round(background.opacity * 100)}%
              <input
                type="range"
                min={10}
                max={100}
                step={5}
                value={Math.round(background.opacity * 100)}
                onChange={(e) =>
                  onBackground({ ...background, opacity: Number(e.target.value) / 100 })
                }
              />
            </label>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => onFitCanvas(background)}
            >
              Khung theo tỉ lệ ảnh
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => onBackground(null)}>
              Bỏ ảnh nền
            </Button>
          </>
        ) : null}
      </div>
      <FieldError>{error}</FieldError>
    </div>
  );
}

/** Ô số gõ tự do, chỉ áp dụng khi rời ô hoặc nhấn Enter (gõ dở không làm hình nhảy). */
function NumberField({
  label,
  value,
  min,
  max,
  allowNegative = false,
  disabled = false,
  onCommit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  allowNegative?: boolean;
  disabled?: boolean;
  onCommit: (value: number) => void;
}) {
  const shown = String(Math.round(value));
  const [text, setText] = useState(shown);
  const [base, setBase] = useState(shown);
  // Giá trị đổi từ ngoài (kéo thả): hiện số mới.
  if (base !== shown) {
    setBase(shown);
    setText(shown);
  }
  const commit = () => {
    const trimmed = text.trim();
    const negative = allowNegative && trimmed.startsWith("-");
    const parsed = parseIntegerInput(negative ? trimmed.slice(1) : trimmed);
    if (parsed === null) {
      setText(shown);
      return;
    }
    const next = Math.min(max, Math.max(min, negative ? -parsed : parsed));
    setText(String(next));
    if (next !== Math.round(value)) onCommit(next);
  };
  return (
    <label className="flex w-28 flex-col gap-1 text-sm font-semibold">
      {label}
      <input
        className={input}
        inputMode="numeric"
        value={text}
        disabled={disabled}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          }
        }}
      />
    </label>
  );
}
