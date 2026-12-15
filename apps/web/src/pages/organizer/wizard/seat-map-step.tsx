import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { SeatMapCanvas } from "@/components/seat-map/seat-map-canvas";
import { PlacementEditor, type PlacementItem } from "@/components/seat-map/placement-editor";
import { Button } from "@/components/ui/button";
import { DraftNotice } from "@/components/ui/draft-notice";
import { readDraft, removeDraft, useDraftKey, writeDraft } from "@/lib/draft";
import { tierTones } from "@/lib/catalog/sale";
import { useCreateSeatMap, type TicketClass } from "@/lib/organizer/api";
import { isVersionConflict, organizerErrorMessage } from "@/lib/organizer/errors";
import { parseIntegerInput } from "@/lib/organizer/forms";
import { gaClasses, seatedClasses, seatMapMatches } from "@/lib/organizer/readiness";
import {
  buildLayout,
  checkPlans,
  suggestPlan,
  type BlockPlan,
} from "@/lib/organizer/seat-map-builder";
import {
  checkDraft,
  draftFromLayout,
  frameFromLayout,
  gaDraftFrom,
  hasPlacement,
  khuSeats,
  sameLayout,
  withoutPlacement,
  type DraftFrame,
  LABEL_MAX,
  NAME_MAX,
  newKey,
  nextName,
  rowAfter,
  type Draft,
  type DraftBlock,
  type DraftGaArea,
  type DraftKhu,
  type DraftRow,
  type EditorIssue,
  moveItem,
} from "@/lib/organizer/seat-map-editor";
import { findOverlaps, gridStep } from "@/lib/organizer/placement-checks";
import {
  autoPlace,
  gaId,
  khuId,
  resizeCanvas,
  setPlacement,
  type PlacementId,
  type PlacementState,
} from "@/lib/organizer/seat-map-placement";
import { TIER_COLORS } from "@/lib/seatmap/colors";
import { withModel3d } from "@/lib/seatmap/stadium";
import { buildGeometry, type SeatMapGeometry } from "@/lib/seatmap/geometry";
import { parseAnyLayout } from "@/lib/seatmap/layout";
import {
  backgroundPlacement,
  seatMapImageUrl,
  uploadSeatMapImage,
} from "@/lib/organizer/seat-map-image";
import type { SeatStatus } from "@/lib/seatmap/selection";
import { cn } from "@/lib/utils";
import { FormAlert, StepHeading } from "./form-parts";
import { PlacementPanel, type BackgroundImage } from "./placement-panel";
import { ReuseSeatMap } from "./reuse-seat-map";
import type { StepProps } from "./wizard-page";

// Bước sơ đồ: trình chỉnh Block → Khu → hàng (vé có ghế) và khu đứng (vé GA, `ga_areas` của
// issue #98) trong phạm vi hợp đồng layout của event-service.
// "Tạo nhanh" sinh bản nháp ghế đều đặn từ số lượng của từng hạng; sau đó sửa tự do từng phần.
// Vị trí, hình dạng (issue #106): mặc định sơ đồ tự xếp vòng cung; bật "Tự đặt vị trí" thì mọi Khu,
// khu đứng và sân khấu có vị trí riêng, kéo thả/đổi cỡ/xoay/đổi hình trên trình kéo thả.

const NO_STATUS: ReadonlyMap<string, SeatStatus> = new Map();
const NO_SELECTION: ReadonlySet<string> = new Set();
const noop = () => undefined;
/** Sơ đồ có nhiều khu hơn mức này thì khu mở sẵn bị thu gọn để trang nhẹ. */
const OPEN_ALL_MAX = 4;

const input =
  "h-10 w-full min-w-0 rounded-[0.625rem] border-0 border-b-[3px] border-input bg-field px-2.5 pt-[0.1875rem] text-[0.9375rem] text-foreground outline-none focus-visible:border-link focus-visible:ring-[3px] focus-visible:ring-ring/40 aria-invalid:border-dashed aria-invalid:border-destructive disabled:opacity-60";

function quickDraft(classes: TicketClass[]): Draft {
  return draftFromLayout(buildLayout(classes.map((c) => suggestPlan(c.id, c.capacity))));
}

function openKeys(draft: Draft): ReadonlySet<string> {
  const khus = draft.flatMap((b) => b.khus);
  return new Set(khus.length <= OPEN_ALL_MAX ? khus.map((k) => k.key) : []);
}

/** Chưa có hạng vé: chưa làm sơ đồ được, chỉ dẫn quay lại bước Hạng vé. */
export function NoSeatMapStep({
  onNext,
  onBack,
  goTo,
}: StepProps & { goTo: (step: "classes") => void }) {
  return (
    <>
      <StepHeading title="Sơ đồ">
        Sự kiện chưa có hạng vé nên chưa làm sơ đồ được. Quay lại bước Hạng vé để thêm hạng.
      </StepHeading>
      <div className="flex flex-wrap justify-between gap-3">
        <Button type="button" variant="outline" size="lg" onClick={onBack}>
          ← Hạng vé
        </Button>
        <div className="flex flex-wrap gap-3">
          <Button type="button" variant="outline" size="lg" onClick={() => goTo("classes")}>
            Sửa hạng vé
          </Button>
          <Button type="button" size="lg" onClick={onNext}>
            Tiếp →
          </Button>
        </div>
      </div>
    </>
  );
}

export function SeatMapStep({
  organizerId,
  bundle,
  readOnly,
  onNext,
  onBack,
  onConflict,
}: StepProps) {
  const seated = seatedClasses(bundle);
  const standing = gaClasses(bundle);
  const create = useCreateSeatMap(organizerId, bundle.event.id);
  const [apiError, setApiError] = useState<string | null>(null);
  const saved = bundle.seatMap ? parseAnyLayout(bundle.seatMap.layout) : null;
  const fresh = (): PlacementState => ({
    draft:
      saved && (saved.zones.length > 0 || seated.length === 0)
        ? draftFromLayout(saved)
        : quickDraft(seated),
    gaAreas: gaDraftFrom(saved, standing),
    frame: frameFromLayout(saved),
  });
  // Nháp trên máy chỉ dùng lại khi hạng vé và sơ đồ đã lưu vẫn như lúc nhập dở.
  const storageKey = useDraftKey(readOnly ? null : `seat-map:${bundle.event.id}`);
  const draftBase = JSON.stringify([
    bundle.seatMap?.id ?? null,
    bundle.ticketClasses.map((c) => [c.id, c.kind, c.capacity]),
  ]);
  const [start, setStart] = useState(() => {
    const stored = readDraft<{ base: string; state: PlacementState }>(storageKey);
    return stored?.base === draftBase
      ? { state: stored.state, restored: true }
      : { state: fresh(), restored: false };
  });
  const [draft, setDraft] = useState<Draft>(start.state.draft);
  const [gaAreas, setGaAreas] = useState<DraftGaArea[]>(start.state.gaAreas);
  // Khung + sân khấu của sơ đồ đã lưu (issue #106): giữ nguyên khi lưu lại.
  const [frame, setFrame] = useState<DraftFrame>(start.state.frame);
  // Mô hình 3D không sửa ở đây: giữ theo sơ đồ đã lưu hoặc sơ đồ vừa dùng lại (ADR-0039).
  const [model3d, setModel3d] = useState(saved?.model_3d);
  const [open, setOpen] = useState<ReadonlySet<string>>(() => openKeys(draft));
  const [selectedPlace, setSelectedPlace] = useState<PlacementId | null>(null);
  // Trình kéo thả mở trong popup toàn màn hình (không chiếm chỗ trong bước).
  const [editorOpen, setEditorOpen] = useState(false);
  const [snapToGrid, setSnapToGrid] = useState(true);
  // Ảnh nền: bản đã lưu nạp từ layout; ảnh mới hiện ngay (object URL) và được tải lên server để lấy
  // image_key. Đổi/bỏ ảnh hoặc rời bước thì thu hồi object URL.
  const [background, setBackgroundState] = useState<BackgroundImage | null>(() =>
    saved?.background
      ? {
          url: seatMapImageUrl(saved.background.image_key, bundle.seatMap?.background_url),
          name: "Ảnh nền đã lưu",
          width: saved.background.width,
          height: saved.background.height,
          opacity: saved.background.opacity,
          imageKey: saved.background.image_key,
          status: "saved",
        }
      : null,
  );
  const backgroundUrl = useRef<string | null>(null);
  const setBackground = (next: BackgroundImage | null) => {
    if (backgroundUrl.current && backgroundUrl.current !== next?.url) {
      URL.revokeObjectURL(backgroundUrl.current);
    }
    backgroundUrl.current = next?.url.startsWith("blob:") ? next.url : null;
    setBackgroundState(next ? { ...next, file: undefined } : null);
    const file = next?.file;
    if (!next || !file) return;
    // Ảnh vừa chọn: tải lên, chỉ cập nhật nếu người dùng chưa đổi sang ảnh khác.
    uploadSeatMapImage(bundle.event.id, file).then(
      (result) =>
        setBackgroundState((current) =>
          current?.url === next.url
            ? { ...current, imageKey: result.image_key, status: "saved" }
            : current,
        ),
      () =>
        setBackgroundState((current) =>
          current?.url === next.url ? { ...current, status: "error" } : current,
        ),
    );
  };
  useEffect(
    () => () => {
      if (backgroundUrl.current) URL.revokeObjectURL(backgroundUrl.current);
    },
    [],
  );

  const { check, geometry } = useMemo(() => {
    const classes = bundle.ticketClasses
      .filter((c) => c.kind === "SEATED")
      .map((c) => ({ id: c.id, name: c.name, capacity: c.capacity }));
    const result = checkDraft(draft, classes, gaAreas, frame);
    const layout = result.layout;
    return {
      check: result,
      geometry: layout ? buildGeometry(layout) : null,
    };
  }, [draft, gaAreas, frame, bundle.ticketClasses]);
  const placed = hasPlacement(draft, gaAreas, frame);
  /** Bỏ mọi vị trí đã lưu: sơ đồ tự xếp vòng cung (cách gỡ khi khu mới chưa có vị trí). */
  const clearPlacement = () => {
    const next = withoutPlacement(draft, gaAreas);
    setDraft(next.draft);
    setGaAreas(next.gaAreas);
    setFrame({});
    setSelectedPlace(null);
    setEditorOpen(false);
  };
  const placementState: PlacementState = { draft, gaAreas, frame };
  const applyPlacement = (next: PlacementState) => {
    setDraft(next.draft);
    setGaAreas(next.gaAreas);
    setFrame(next.frame);
  };
  /** Đặt vị trí cho các phần chưa có (bật chế độ vị trí, hoặc Khu/khu đứng mới thêm). */
  const placeMissing = () => applyPlacement(autoPlace(placementState));
  const missingPlacement =
    placed &&
    (draft.some((b) => b.khus.some((k) => !k.position)) || gaAreas.some((a) => !a.position));
  const classColors = useMemo(() => {
    const tones = tierTones(bundle.ticketClasses);
    return new Map([...tones].map(([id, tone]) => [id, TIER_COLORS[tone]]));
  }, [bundle.ticketClasses]);

  // Các hình trên trình kéo thả; ghế xem trước lấy từ geometry khi bản nháp hợp lệ.
  const placementItems = useMemo(() => {
    const items: PlacementItem[] = [];
    if (frame.stage) {
      items.push({ id: "stage", role: "stage", label: "Sân khấu", placement: frame.stage });
    }
    draft.forEach((block, bi) =>
      block.khus.forEach((khu, ki) => {
        if (!khu.position) return;
        const seats = geometry?.placed
          ? geometry.blocks.find((g) => g.zone === bi && g.block === ki)
          : undefined;
        items.push({
          id: khuId(khu),
          role: "khu",
          label: khu.name.trim() || `${bi + 1}.${ki + 1}`,
          placement: khu.position,
          ...(seats ? { seats: { start: seats.start, end: seats.end } } : {}),
        });
      }),
    );
    for (const area of gaAreas) {
      if (!area.position) continue;
      const fill = classColors.get(area.ticketClassId);
      items.push({
        id: gaId(area),
        role: "ga",
        label: area.name.trim(),
        placement: area.position,
        ...(fill ? { fill } : {}),
      });
    }
    return items;
  }, [draft, gaAreas, frame, geometry, classColors]);
  const overlaps = useMemo(() => findOverlaps(placementItems), [placementItems]);
  const overlapping = useMemo(() => new Set(overlaps.flat().map((i) => i.id)), [overlaps]);

  // Bản nháp còn lỗi cũng tính là khác bản đã lưu (nút Lưu hiện nhưng tắt).
  // So theo nội dung: jsonb trả khóa theo thứ tự riêng, khác thứ tự bản nháp dựng ra.
  // Layout gửi đi: bản nháp + ảnh nền (nếu đã tải lên và sơ đồ có khung canvas).
  const draftLayout = check.layout ? withModel3d(check.layout, model3d) : null;
  const layoutToSave =
    draftLayout && background?.imageKey && draftLayout.canvas
      ? {
          ...draftLayout,
          background: backgroundPlacement(
            background.imageKey,
            background,
            draftLayout.canvas,
            background.opacity,
          ),
        }
      : draftLayout;
  const unsaved =
    layoutToSave === null || !bundle.seatMap || !sameLayout(layoutToSave, bundle.seatMap.layout);
  useEffect(() => {
    const untouched =
      draft === start.state.draft && gaAreas === start.state.gaAreas && frame === start.state.frame;
    if (!unsaved) {
      removeDraft(storageKey);
    } else if (!untouched) {
      writeDraft(storageKey, { base: draftBase, state: { draft, gaAreas, frame } });
    }
  }, [unsaved, storageKey, draftBase, draft, gaAreas, frame, start]);
  const discardDraft = () => {
    const state = fresh();
    setStart({ state, restored: false });
    applyPlacement(state);
    setSelectedPlace(null);
    removeDraft(storageKey);
  };
  const matches = seatMapMatches(bundle);
  const fallbackClass = seated[0]?.id ?? "";

  // ---------- Sửa bản nháp (bất biến) ----------
  const setBlock = (bi: number, fn: (b: DraftBlock) => DraftBlock) =>
    setDraft((d) => d.map((b, i) => (i === bi ? fn(b) : b)));
  const setKhu = (bi: number, ki: number, fn: (k: DraftKhu) => DraftKhu) =>
    setBlock(bi, (b) => ({ ...b, khus: b.khus.map((k, i) => (i === ki ? fn(k) : k)) }));
  const setRow = (bi: number, ki: number, ri: number, changes: Partial<DraftRow>) =>
    setKhu(bi, ki, (k) => ({
      ...k,
      rows: k.rows.map((r, i) => (i === ri ? { ...r, ...changes } : r)),
    }));
  const toggle = (key: string, value: boolean) =>
    setOpen((s) => {
      if (s.has(key) === value) return s;
      const next = new Set(s);
      if (value) next.add(key);
      else next.delete(key);
      return next;
    });

  const addBlock = () => {
    const name = nextName(
      draft.map((b) => b.name),
      (n) => `Block ${n <= 26 ? String.fromCharCode(64 + n) : n}`,
    );
    const khu: DraftKhu = { key: newKey(), name: `${name.replace(/^Block\s*/, "")}1`, rows: [] };
    khu.rows.push(rowAfter(khu, fallbackClass));
    setDraft((d) => [...d, { key: newKey(), name, khus: [khu] }]);
    toggle(khu.key, true);
  };
  const addKhu = (bi: number) => {
    const block = draft[bi];
    if (!block) return;
    const prefix = block.name.replace(/^Block\s*/i, "").trim();
    const name = nextName(
      block.khus.map((k) => k.name),
      (n) => `${prefix}${n}`,
    );
    // Khu mới chép các hàng của khu cuối để đỡ nhập lại.
    const template = block.khus[block.khus.length - 1];
    const khu: DraftKhu = {
      key: newKey(),
      name,
      rows: (template?.rows ?? []).map((r) => ({ ...r, key: newKey() })),
    };
    if (khu.rows.length === 0) khu.rows.push(rowAfter(khu, fallbackClass));
    setBlock(bi, (b) => ({ ...b, khus: [...b.khus, khu] }));
    toggle(khu.key, true);
  };
  const addRows = (bi: number, ki: number, count: number) =>
    setKhu(bi, ki, (k) => {
      const rows = [...k.rows];
      for (let i = 0; i < count; i += 1) rows.push(rowAfter({ ...k, rows }, fallbackClass));
      return { ...k, rows };
    });

  const save = () => {
    if (!layoutToSave) return;
    setApiError(null);
    create.mutate(layoutToSave, {
      onSuccess: () => setStart((current) => ({ ...current, restored: false })),
      onError: (error) => {
        if (isVersionConflict(error)) onConflict(organizerErrorMessage(error));
        else setApiError(organizerErrorMessage(error));
      },
    });
  };

  const issuesAt = (pred: (i: EditorIssue) => boolean) => check.issues.filter(pred);
  const mapIssues = issuesAt((i) => i.path.level === "map");
  const gaIssue = (ai: number) =>
    check.issues.find((i) => i.path.level === "ga" && i.path.area === ai);

  return (
    // @container: chia cột theo bề rộng thật của khung bước, không theo bề rộng màn hình.
    <div className="@container flex flex-col gap-5">
      <StepHeading title="Sơ đồ">
        {seated.length > 0
          ? "Vé có ghế: sơ đồ gồm các Block, mỗi Block chia thành các Khu, mỗi Khu có các hàng ghế. Mỗi hàng có số ghế và hạng vé riêng. Tổng ghế của mỗi hạng phải bằng số lượng vé của hạng. Block trên cùng gần sân khấu nhất; trong một Block, khu trên cùng ở bên trái. Dùng nút ↑↓ để đổi vị trí. "
          : ""}
        {standing.length > 0
          ? "Vé đứng: mỗi hạng vé đứng là một khu đứng. Đặt tên khu nói rõ vị trí để khán giả biết khu nằm ở đâu."
          : ""}
      </StepHeading>
      <DraftNotice
        drafts={[
          { restored: start.restored && unsaved, clear: discardDraft, discard: discardDraft },
        ]}
      />

      {readOnly ? null : (
        <ReuseSeatMap
          organizerId={organizerId}
          bundle={bundle}
          onApply={(layout) => {
            const next = draftFromLayout(layout);
            setDraft(next);
            setGaAreas(gaDraftFrom(layout, standing));
            setFrame(frameFromLayout(layout));
            setModel3d(layout.model_3d);
            setOpen(openKeys(next));
            setSelectedPlace(null);
          }}
        />
      )}

      {/* Khung rộng: cột trái sửa block/khu, cột phải sơ đồ dính theo khi cuộn để vừa sửa vừa xem. */}
      <div className="grid gap-5 @min-[60rem]:grid-cols-[minmax(0,0.85fr)_minmax(0,1.5fr)] @min-[60rem]:items-start">
        <div className="flex min-w-0 flex-col gap-5">
          {standing.length > 0 ? (
            <section
              aria-label="Khu đứng"
              className="flex flex-col gap-3 bg-card p-4 md:p-5 rounded-[1.125rem]"
            >
              <h3 className="m-0 text-lg font-bold">Khu đứng</h3>
              <p className="m-0 text-[0.9375rem]">
                Ví dụ: “Khu đứng A – sát sân khấu, bên trái”, “Fanzone – giữa sân”. Khu đứng nằm sát
                sân khấu; khu trên cùng của danh sách ở bên trái sơ đồ.
              </p>
              <ul className="m-0 flex list-none flex-col gap-3 p-0">
                {gaAreas.map((area, ai) => {
                  const ticketClass = standing.find((c) => c.id === area.ticketClassId);
                  const issue = gaIssue(ai);
                  return (
                    <li key={area.ticketClassId} className="flex flex-col gap-1">
                      <div className="flex items-end gap-2">
                        <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm font-semibold">
                          <span className="flex items-center gap-2">
                            <span
                              aria-hidden="true"
                              className="size-3 shrink-0 rounded-full"
                              style={{
                                background: classColors.get(area.ticketClassId) ?? "transparent",
                              }}
                            />
                            Khu đứng của hạng {ticketClass?.name ?? ""} ·{" "}
                            {(ticketClass?.capacity ?? 0).toLocaleString("vi-VN")} vé
                          </span>
                          <input
                            className={input}
                            value={area.name}
                            maxLength={NAME_MAX}
                            disabled={readOnly}
                            aria-invalid={issue ? true : undefined}
                            onChange={(e) =>
                              setGaAreas((list) =>
                                list.map((a, i) => (i === ai ? { ...a, name: e.target.value } : a)),
                              )
                            }
                          />
                        </label>
                        {readOnly || gaAreas.length < 2 ? null : (
                          <MoveButtons
                            index={ai}
                            count={gaAreas.length}
                            upLabel={`Đưa khu đứng ${area.name.trim() || ai + 1} sang trái`}
                            downLabel={`Đưa khu đứng ${area.name.trim() || ai + 1} sang phải`}
                            onMove={(step) => setGaAreas((list) => moveItem(list, ai, step))}
                          />
                        )}
                      </div>
                      {issue ? <p className="m-0 text-sm font-bold">{issue.message}</p> : null}
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}

          {seated.length > 0 && standing.length > 0 ? (
            <h3 className="m-0 text-lg font-bold">Khu có ghế</h3>
          ) : null}

          {readOnly || seated.length === 0 ? null : (
            <QuickGenerate
              classes={seated}
              onGenerate={(plans) => {
                // Tạo nhanh là làm lại từ đầu: Khu mới không có vị trí nên bỏ luôn vị trí cũ.
                const next = draftFromLayout(buildLayout(plans));
                setDraft(next);
                setGaAreas((list) => withoutPlacement([], list).gaAreas);
                setFrame({});
                setOpen(openKeys(next));
              }}
            />
          )}

          <ul aria-label="Các block" className="m-0 flex list-none flex-col gap-4 p-0">
            {draft.map((block, bi) => {
              const blockIssues = issuesAt((i) => i.path.level === "block" && i.path.block === bi);
              const label = block.name.trim() || `block ${bi + 1}`;
              return (
                <li key={block.key}>
                  <div
                    role="group"
                    aria-label={label}
                    className="flex flex-col gap-3 bg-card p-4 md:p-5 rounded-[1.125rem]"
                  >
                    <div className="flex flex-wrap items-end gap-3">
                      <label className="flex min-w-0 flex-[1_1_13.75rem] flex-col gap-1 text-sm font-semibold">
                        Tên block
                        <input
                          className={cn(input, "h-11 text-base font-bold")}
                          value={block.name}
                          maxLength={NAME_MAX}
                          disabled={readOnly}
                          aria-invalid={blockIssues.length > 0 || undefined}
                          onChange={(e) => setBlock(bi, (b) => ({ ...b, name: e.target.value }))}
                        />
                      </label>
                      <span className="pb-2 text-[0.9375rem]">
                        {block.khus.length} khu ·{" "}
                        {block.khus.reduce((s, k) => s + khuSeats(k), 0).toLocaleString("vi-VN")}{" "}
                        ghế
                      </span>
                      {readOnly || draft.length < 2 ? null : (
                        <MoveButtons
                          index={bi}
                          count={draft.length}
                          upLabel={`Đưa ${label} lên trước (gần sân khấu hơn)`}
                          downLabel={`Đưa ${label} ra sau (xa sân khấu hơn)`}
                          onMove={(step) => setDraft((d) => moveItem(d, bi, step))}
                        />
                      )}
                      {readOnly ? null : (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => setDraft((d) => d.filter((_, i) => i !== bi))}
                        >
                          Xóa {label}
                        </Button>
                      )}
                    </div>
                    <Issues items={blockIssues} />

                    <ul
                      aria-label={`Các khu của ${label}`}
                      className="m-0 flex list-none flex-col gap-2 p-0"
                    >
                      {block.khus.map((khu, ki) => (
                        <li key={khu.key} className="flex items-start gap-2">
                          <KhuEditor
                            khu={khu}
                            classes={seated}
                            classColors={classColors}
                            readOnly={readOnly}
                            open={open.has(khu.key)}
                            onToggle={(v) => toggle(khu.key, v)}
                            issues={issuesAt(
                              (i) =>
                                (i.path.level === "khu" || i.path.level === "row") &&
                                i.path.block === bi &&
                                i.path.khu === ki,
                            )}
                            onName={(name) => setKhu(bi, ki, (k) => ({ ...k, name }))}
                            onRow={(ri, changes) => setRow(bi, ki, ri, changes)}
                            onRemoveRow={(ri) =>
                              setKhu(bi, ki, (k) => ({
                                ...k,
                                rows: k.rows.filter((_, i) => i !== ri),
                              }))
                            }
                            onAddRows={(n) => addRows(bi, ki, n)}
                            onRemove={() =>
                              setBlock(bi, (b) => ({
                                ...b,
                                khus: b.khus.filter((_, i) => i !== ki),
                              }))
                            }
                          />
                          {readOnly || block.khus.length < 2 ? null : (
                            <MoveButtons
                              index={ki}
                              count={block.khus.length}
                              upLabel={`Đưa khu ${khu.name.trim() || ki + 1} sang trái`}
                              downLabel={`Đưa khu ${khu.name.trim() || ki + 1} sang phải`}
                              onMove={(step) =>
                                setBlock(bi, (b) => ({ ...b, khus: moveItem(b.khus, ki, step) }))
                              }
                            />
                          )}
                        </li>
                      ))}
                    </ul>
                    {readOnly ? null : (
                      <div>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() => addKhu(bi)}
                        >
                          + Thêm khu vào {label}
                        </Button>
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          {readOnly || seated.length === 0 ? null : (
            <div>
              <Button type="button" variant="secondary" onClick={addBlock}>
                + Thêm block
              </Button>
            </div>
          )}

          <div className="flex flex-col gap-2">
            {seated.length > 0 ? (
              <p data-testid="seat-totals" className="m-0 font-semibold">
                Tổng {check.totalSeats.toLocaleString("vi-VN")} ghế
                {seated.map((c) => (
                  <span key={c.id} className="font-normal">
                    {" · "}
                    {c.name} {(check.seatsByClass.get(c.id) ?? 0).toLocaleString("vi-VN")}/
                    {c.capacity.toLocaleString("vi-VN")}
                  </span>
                ))}
              </p>
            ) : null}
            <Issues items={mapIssues} />
          </div>
        </div>
        <div className="@container flex min-w-0 flex-col gap-5 @min-[60rem]:sticky @min-[60rem]:top-4">
          {placed && frame.canvas ? (
            <>
              <section
                aria-label="Vị trí trên sơ đồ"
                data-testid="placement-note"
                className="flex flex-wrap items-center justify-between gap-3 rounded-[1.125rem] bg-card p-4"
              >
                <p className="m-0 min-w-0 flex-[1_1_16rem] text-[0.9375rem]">
                  Sơ đồ có vị trí và hình dạng riêng cho sân khấu và từng khu.
                  {readOnly ? "" : " Mở trình kéo thả để dời, đổi cỡ, xoay hoặc đổi hình."}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" onClick={() => setEditorOpen(true)}>
                    {readOnly ? "Xem vị trí trên sơ đồ" : "Mở trình kéo thả"}
                  </Button>
                  {readOnly ? null : (
                    <>
                      {missingPlacement ? (
                        <Button type="button" variant="secondary" onClick={placeMissing}>
                          Đặt vị trí cho khu mới
                        </Button>
                      ) : null}
                      <Button type="button" variant="outline" onClick={clearPlacement}>
                        Bỏ vị trí, tự xếp lại
                      </Button>
                    </>
                  )}
                </div>
              </section>
              {geometry?.placed ? (
                <div className="relative h-[20rem] overflow-hidden rounded-[1.5rem] md:h-[26.25rem]">
                  <SeatMapCanvas
                    geometry={geometry}
                    classColors={classColors}
                    statuses={NO_STATUS}
                    selected={NO_SELECTION}
                    onSeatPress={noop}
                    label={previewLabel(geometry)}
                    className="size-full"
                  />
                </div>
              ) : null}
              {editorOpen ? (
                <PlacementDialog onClose={() => setEditorOpen(false)}>
                  {readOnly ? null : (
                    <details className="text-[0.9375rem]">
                      <summary className="cursor-pointer">
                        Kéo hình để dời, bấm một hình để đổi hình dạng trong bảng công cụ.{" "}
                        <span className="font-semibold text-link">Cách dùng</span>
                      </summary>
                      <p className="m-0 mt-2">
                        Bấm chọn một hình để đổi cỡ, xoay bằng tay nắm; với đa giác, kéo chấm ở
                        đỉnh, bấm đúp vào chấm để bỏ đỉnh. Kéo tay nắm xanh ở cạnh phải, cạnh dưới
                        hoặc góc khung để đổi kích thước nơi tổ chức. Lăn chuột hoặc dùng các nút ở
                        góc để phóng to, dời khung nhìn.
                      </p>
                    </details>
                  )}
                  {/* Đủ rộng: công cụ nằm cạnh sơ đồ (cao bằng sơ đồ, tự cuộn bên trong); hẹp: ngay dưới. */}
                  <div className="grid min-h-0 flex-1 gap-3 md:grid-cols-[minmax(0,1fr)_18rem]">
                    <div className="relative h-[55dvh] min-h-[16rem] overflow-hidden rounded-[1.5rem] md:h-full">
                      <PlacementEditor
                        canvas={frame.canvas}
                        items={placementItems}
                        geometry={geometry?.placed ? geometry : null}
                        classColors={classColors}
                        selected={selectedPlace}
                        onSelect={setSelectedPlace}
                        onChange={(id, placement) =>
                          applyPlacement(setPlacement(placementState, id, placement))
                        }
                        onCanvasChange={(size) =>
                          applyPlacement(resizeCanvas(placementState, size))
                        }
                        readOnly={readOnly}
                        background={background}
                        grid={snapToGrid ? gridStep(frame.canvas) : null}
                        overlapping={overlapping}
                        label={placementLabel(placementItems)}
                        controls
                        className="size-full"
                      />
                    </div>
                    <PlacementPanel
                      className="md:h-full md:overflow-y-auto"
                      state={placementState}
                      items={placementItems}
                      selected={selectedPlace}
                      readOnly={readOnly}
                      onSelect={setSelectedPlace}
                      onState={applyPlacement}
                      background={background}
                      onBackground={setBackground}
                      snapToGrid={snapToGrid}
                      onSnapToGrid={setSnapToGrid}
                      overlaps={overlaps}
                      onReset={() => {
                        setSelectedPlace(null);
                        applyPlacement(
                          autoPlace({ ...withoutPlacement(draft, gaAreas), frame: {} }),
                        );
                      }}
                    />
                  </div>
                </PlacementDialog>
              ) : null}
            </>
          ) : (
            <>
              {placed ? (
                <div
                  data-testid="placement-note"
                  className="flex flex-wrap items-center justify-between gap-3 bg-card p-4 rounded-[1.125rem]"
                >
                  <p className="m-0 text-[0.9375rem]">
                    Sơ đồ đã lưu có vị trí nhưng thiếu khung sơ đồ. Bỏ vị trí để sơ đồ tự xếp lại.
                  </p>
                  {readOnly ? null : (
                    <Button type="button" variant="outline" onClick={clearPlacement}>
                      Bỏ vị trí, tự xếp lại
                    </Button>
                  )}
                </div>
              ) : readOnly || (seated.length === 0 && standing.length === 0) ? null : (
                <div className="flex flex-wrap items-center justify-between gap-3 bg-card p-4 rounded-[1.125rem]">
                  <p className="m-0 text-[0.9375rem]">
                    Sơ đồ đang tự xếp vòng cung quanh sân khấu. Muốn tự đặt vị trí, hình dạng cho
                    sân khấu và từng khu thì bật chế độ kéo thả.
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      placeMissing();
                      setEditorOpen(true);
                    }}
                  >
                    Tự đặt vị trí (kéo thả)
                  </Button>
                </div>
              )}
              {geometry ? (
                <div className="relative h-[20rem] overflow-hidden rounded-[1.5rem] md:h-[26.25rem]">
                  <SeatMapCanvas
                    geometry={geometry}
                    classColors={classColors}
                    statuses={NO_STATUS}
                    selected={NO_SELECTION}
                    onSeatPress={noop}
                    label={previewLabel(geometry)}
                    className="size-full"
                  />
                </div>
              ) : seated.length > 0 || draft.length > 0 ? (
                <p className="m-0 bg-card px-4 py-6 text-center rounded-[1.125rem]">
                  Sửa hết lỗi để xem trước sơ đồ.
                </p>
              ) : null}
            </>
          )}
        </div>
      </div>

      <p role="status" className="m-0 font-semibold">
        {bundle.seatMap
          ? unsaved
            ? `Có thay đổi chưa lưu. Đang dùng sơ đồ phiên bản ${bundle.seatMap.version}.`
            : `Đã lưu sơ đồ phiên bản ${bundle.seatMap.version}.`
          : "Chưa lưu sơ đồ nào."}
        {bundle.seatMap && !matches && !unsaved
          ? " Sơ đồ đã lưu không còn khớp hạng vé (ghế hoặc khu đứng), sửa rồi lưu lại."
          : ""}
      </p>
      <FormAlert message={apiError} />

      <div className="flex flex-wrap justify-between gap-3">
        <Button type="button" variant="outline" size="lg" onClick={onBack}>
          ← Hạng vé
        </Button>
        <div className="flex flex-wrap gap-3">
          {!readOnly && unsaved ? (
            <Button
              type="button"
              variant="secondary"
              size="lg"
              onClick={save}
              disabled={!check.layout || create.isPending}
            >
              {create.isPending ? "Đang lưu…" : "Lưu sơ đồ"}
            </Button>
          ) : null}
          <Button type="button" size="lg" disabled={!matches || unsaved} onClick={onNext}>
            Tiếp →
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Hai nút đổi chỗ với phần tử kề bên; thứ tự trong layout là vị trí trên sơ đồ. */
function MoveButtons({
  index,
  count,
  upLabel,
  downLabel,
  onMove,
}: {
  index: number;
  count: number;
  upLabel: string;
  downLabel: string;
  onMove: (step: -1 | 1) => void;
}) {
  return (
    <span className="inline-flex shrink-0 gap-1">
      <Button
        type="button"
        size="icon"
        variant="outline"
        aria-label={upLabel}
        title={upLabel}
        disabled={index === 0}
        onClick={() => onMove(-1)}
      >
        <ChevronUp aria-hidden="true" />
      </Button>
      <Button
        type="button"
        size="icon"
        variant="outline"
        aria-label={downLabel}
        title={downLabel}
        disabled={index === count - 1}
        onClick={() => onMove(1)}
      >
        <ChevronDown aria-hidden="true" />
      </Button>
    </span>
  );
}

function previewLabel(geometry: SeatMapGeometry): string {
  const parts = [];
  if (geometry.seats.length > 0) {
    parts.push(
      `${geometry.seats.length.toLocaleString("vi-VN")} ghế, ${geometry.zones.length} block`,
    );
  }
  if (geometry.gaAreas.length > 0) {
    parts.push(`khu đứng ${geometry.gaAreas.map((area) => area.name).join(", ")}`);
  }
  return `Xem trước sơ đồ: ${parts.join("; ")}.`;
}

/** Popup toàn màn hình cho trình kéo thả vị trí: Esc hoặc nút "Xong" để đóng. */
function PlacementDialog({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    // Khóa cuộn trang phía sau trong lúc mở popup.
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
    };
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex bg-black/60 p-2 md:p-5">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Tự đặt vị trí (kéo thả)"
        className="flex min-h-0 w-full flex-col gap-3 overflow-y-auto rounded-[1.5rem] bg-background p-3 text-foreground shadow-2xl md:overflow-hidden md:p-5"
      >
        <div className="flex items-center justify-between gap-3">
          <h3 className="m-0 text-xl font-extrabold tracking-[-0.03em]">Tự đặt vị trí (kéo thả)</h3>
          <Button ref={closeRef} type="button" size="sm" onClick={onClose}>
            Xong
          </Button>
        </div>
        {children}
      </div>
    </div>
  );
}

function placementLabel(items: PlacementItem[]): string {
  const khus = items.filter((i) => i.role === "khu").length;
  const areas = items.filter((i) => i.role === "ga").length;
  const stage = items.some((i) => i.role === "stage") ? "có sân khấu" : "không có sân khấu";
  return `Trình kéo thả vị trí: ${khus} khu ghế, ${areas} khu đứng, ${stage}.`;
}

function Issues({ items }: { items: EditorIssue[] }) {
  if (items.length === 0) return null;
  return (
    <ul className="m-0 flex list-none flex-col gap-1 p-0">
      {items.map((issue, i) => (
        <li key={i} className="font-bold">
          {issue.message}
        </li>
      ))}
    </ul>
  );
}

function KhuEditor({
  khu,
  classes,
  classColors,
  readOnly,
  open,
  onToggle,
  issues,
  onName,
  onRow,
  onRemoveRow,
  onAddRows,
  onRemove,
}: {
  khu: DraftKhu;
  classes: TicketClass[];
  classColors: ReadonlyMap<string, string>;
  readOnly: boolean;
  open: boolean;
  onToggle: (open: boolean) => void;
  issues: EditorIssue[];
  onName: (name: string) => void;
  onRow: (row: number, changes: Partial<DraftRow>) => void;
  onRemoveRow: (row: number) => void;
  onAddRows: (count: number) => void;
  onRemove: () => void;
}) {
  const [addCount, setAddCount] = useState("1");
  const title = khu.name.trim() || "(chưa đặt tên)";
  const rowIssue = (ri: number, field: "label" | "seats" | "class") =>
    issues.find((i) => i.path.level === "row" && i.path.row === ri && i.path.field === field);
  return (
    <details
      open={open}
      onToggle={(e) => onToggle(e.currentTarget.open)}
      className={cn(
        "min-w-0 flex-1 rounded-[1rem] bg-background",
        issues.length > 0 && "outline-2 -outline-offset-2 outline-foreground outline-dashed",
      )}
    >
      <summary className="cursor-pointer rounded-[1rem] px-4 py-3 font-bold outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring">
        Khu {title}
        <span className="font-normal">
          {" "}
          · {khu.rows.length} hàng · {khuSeats(khu).toLocaleString("vi-VN")} ghế
          {issues.length > 0 ? ` · ${issues.length} lỗi` : ""}
        </span>
      </summary>
      {open ? (
        <div role="group" aria-label={`Khu ${title}`} className="flex flex-col gap-3 px-4 pb-4">
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex min-w-0 flex-[1_1_11.25rem] flex-col gap-1 text-sm font-semibold">
              Tên khu
              <input
                className={input}
                value={khu.name}
                maxLength={NAME_MAX}
                disabled={readOnly}
                aria-invalid={issues.some((i) => i.path.level === "khu") || undefined}
                onChange={(e) => onName(e.target.value)}
              />
            </label>
            {readOnly ? null : (
              <Button type="button" size="sm" variant="outline" onClick={onRemove}>
                Xóa khu {title}
              </Button>
            )}
          </div>
          <Issues items={issues.filter((i) => i.path.level === "khu")} />

          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr>
                <th scope="col" className="w-[22%] pb-1 font-semibold">
                  Hàng
                </th>
                <th scope="col" className="w-[22%] pb-1 font-semibold">
                  Số ghế
                </th>
                <th scope="col" className="pb-1 font-semibold">
                  Hạng vé
                </th>
                <th scope="col" className="w-11 pb-1">
                  <span className="sr-only">Xóa</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {khu.rows.map((row, ri) => {
                const errors = [
                  rowIssue(ri, "label"),
                  rowIssue(ri, "seats"),
                  rowIssue(ri, "class"),
                ].filter((x): x is EditorIssue => x !== undefined);
                const name = row.label.trim() || `${ri + 1}`;
                return (
                  <tr key={row.key} className="align-top">
                    <td className="py-1 pr-2">
                      <input
                        aria-label={`Nhãn hàng thứ ${ri + 1}`}
                        className={input}
                        value={row.label}
                        maxLength={LABEL_MAX}
                        disabled={readOnly}
                        aria-invalid={rowIssue(ri, "label") ? true : undefined}
                        onChange={(e) => onRow(ri, { label: e.target.value })}
                      />
                    </td>
                    <td className="py-1 pr-2">
                      <input
                        aria-label={`Số ghế hàng ${name}`}
                        className={input}
                        inputMode="numeric"
                        value={row.seats}
                        disabled={readOnly}
                        aria-invalid={rowIssue(ri, "seats") ? true : undefined}
                        onChange={(e) => onRow(ri, { seats: e.target.value })}
                      />
                    </td>
                    <td className="py-1 pr-2">
                      <div className="flex items-center gap-2">
                        <span
                          aria-hidden="true"
                          className="size-3 shrink-0 rounded-full"
                          style={{
                            background: classColors.get(row.ticketClassId) ?? "transparent",
                          }}
                        />
                        <select
                          aria-label={`Hạng vé hàng ${name}`}
                          className={cn(input, "cursor-pointer")}
                          value={row.ticketClassId}
                          disabled={readOnly}
                          aria-invalid={rowIssue(ri, "class") ? true : undefined}
                          onChange={(e) => onRow(ri, { ticketClassId: e.target.value })}
                        >
                          <option value="">Chọn hạng</option>
                          {classes.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      {errors.map((e, i) => (
                        <p key={i} className="m-0 pt-1 text-sm font-bold">
                          {e.message}
                        </p>
                      ))}
                    </td>
                    <td className="py-1">
                      {readOnly ? null : (
                        <button
                          type="button"
                          aria-label={`Xóa hàng ${name}`}
                          onClick={() => onRemoveRow(ri)}
                          className="size-10 cursor-pointer rounded-full border-2 border-foreground bg-transparent text-base text-foreground outline-none transition-colors hover:border-emphasis hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring"
                        >
                          <X aria-hidden="true" className="mx-auto size-4" />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          {readOnly ? null : (
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex w-28 flex-col gap-1 text-sm font-semibold">
                Số hàng thêm
                <input
                  className={input}
                  inputMode="numeric"
                  value={addCount}
                  onChange={(e) => setAddCount(e.target.value)}
                />
              </label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  const n = parseIntegerInput(addCount) ?? 0;
                  if (n >= 1) onAddRows(Math.min(n, 200));
                }}
              >
                + Thêm hàng vào khu {title}
              </Button>
            </div>
          )}
        </div>
      ) : null}
    </details>
  );
}

type QuickField = "khuCount" | "rowsPerKhu" | "seatsPerRow";
const QUICK_LABEL: Record<QuickField, string> = {
  khuCount: "Số khu",
  rowsPerKhu: "Hàng mỗi khu",
  seatsPerRow: "Ghế mỗi hàng",
};

/** Tạo nhanh bản nháp đều đặn: mỗi hạng một Block, chia đều khu/hàng/ghế (thay bản đang sửa). */
function QuickGenerate({
  classes,
  onGenerate,
}: {
  classes: TicketClass[];
  onGenerate: (plans: BlockPlan[]) => void;
}) {
  const [values, setValues] = useState<Record<string, Record<QuickField, string>>>(() =>
    Object.fromEntries(
      classes.map((c) => {
        const p = suggestPlan(c.id, c.capacity);
        return [
          c.id,
          {
            khuCount: String(p.khuCount),
            rowsPerKhu: String(p.rowsPerKhu),
            seatsPerRow: String(p.seatsPerRow),
          },
        ];
      }),
    ),
  );
  const plans: BlockPlan[] = classes.map((c) => {
    const v = values[c.id];
    const n = (f: QuickField) => parseIntegerInput(v?.[f] ?? "") ?? 0;
    return {
      ticketClassId: c.id,
      khuCount: n("khuCount"),
      rowsPerKhu: n("rowsPerKhu"),
      seatsPerRow: n("seatsPerRow"),
    };
  });
  const issues = checkPlans(
    plans,
    classes.map((c) => ({ id: c.id, name: c.name, capacity: c.capacity })),
  );
  return (
    <details className="rounded-[1.125rem] border-2 border-dashed border-foreground/30">
      <summary className="cursor-pointer rounded-[1rem] px-4 py-3 font-bold outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring">
        Tạo nhanh từ hạng vé
      </summary>
      <div role="group" aria-label="Tạo nhanh" className="flex flex-col gap-3 px-4 pb-4">
        <p className="m-0 text-[0.9375rem]">
          Mỗi hạng có chỗ ngồi thành một Block chia đều. Bấm tạo sẽ thay sơ đồ đang sửa, sau đó sửa
          tiếp từng phần.
        </p>
        {classes.map((c) => (
          <div key={c.id} className="flex flex-wrap items-end gap-2">
            <b className="w-full text-[0.9375rem]">
              {c.name} · {c.capacity.toLocaleString("vi-VN")} vé
            </b>
            {(Object.keys(QUICK_LABEL) as QuickField[]).map((f) => (
              <label key={f} className="flex w-32 flex-col gap-1 text-sm font-semibold">
                {QUICK_LABEL[f]}
                <input
                  className={input}
                  inputMode="numeric"
                  value={values[c.id]?.[f] ?? ""}
                  onChange={(e) =>
                    setValues((v) => ({
                      ...v,
                      [c.id]: {
                        ...(v[c.id] ?? { khuCount: "", rowsPerKhu: "", seatsPerRow: "" }),
                        [f]: e.target.value,
                      },
                    }))
                  }
                />
              </label>
            ))}
          </div>
        ))}
        {issues.length > 0 ? (
          <p className="m-0 font-bold">
            Số khu × hàng × ghế của mỗi hạng phải bằng số vé và trong giới hạn.
          </p>
        ) : null}
        <div>
          <Button
            type="button"
            size="sm"
            disabled={issues.length > 0}
            onClick={() => onGenerate(plans)}
          >
            Tạo sơ đồ nhanh
          </Button>
        </div>
      </div>
    </details>
  );
}
