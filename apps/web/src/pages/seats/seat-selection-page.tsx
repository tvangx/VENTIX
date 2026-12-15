import { Alert } from "@/components/ui/alert";
import {
  forwardRef,
  lazy,
  Suspense,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Eye, Maximize2, Minus, Plus, X } from "lucide-react";
import {
  SeatMapCanvas,
  type SeatArea,
  type SeatMapHandle,
} from "@/components/seat-map/seat-map-canvas";
import type {
  StadiumHover,
  StadiumViewerHandle,
  StadiumViewerProps,
} from "@/components/seat-map/stadium-viewer";
import { Button } from "@/components/ui/button";
import { toProblem } from "@/lib/api";
import { useNeedsPhone, verifyPhonePath } from "@/lib/auth/phone";
import { loginPathFor } from "@/lib/auth/redirect";
import { useAuthStore } from "@/lib/http/auth-store";
import { cn } from "@/lib/utils";
import { formatClock, formatDayMonth, formatTime, formatVnd } from "@/lib/catalog/format";
import { useEventDetail, useNow } from "@/lib/catalog/queries";
import { saleStateOf, tierTones, type CatalogDetail, type TierTone } from "@/lib/catalog/sale";
import {
  CAMP_NOU_GOLD,
  CAMP_NOU_SEATS,
  campNouSeat,
  MAP_COLORS,
  TIER_COLORS,
} from "@/lib/seatmap/colors";
import { buildGeometry, seatKey, seatName, type SeatPoint } from "@/lib/seatmap/geometry";
import { parseLayout, type SeatMapLayout } from "@/lib/seatmap/layout";
import { toggleSeat, TOGGLE_MESSAGES } from "@/lib/seatmap/selection";
import {
  countSeats,
  standColor,
  standKey,
  standRows,
  standsByMesh,
  supportsWebgl,
  type StandRef,
} from "@/lib/seatmap/stadium";
import { stadiumModel, type StadiumModel } from "@/lib/seatmap/stadium-models";
import { useLiveSeats, type LivePhase } from "@/lib/seatmap/use-live-seats";

// three.js nặng nên chỉ tải khi sự kiện có mô hình 3D. Tải lỗi thì coi như không có 3D.
const StadiumViewer = lazy(() =>
  import("@/components/seat-map/stadium-viewer").catch(() => ({ default: StadiumUnavailable })),
);

const TONE_CLASS: Record<TierTone, string> = {
  1: "bg-tier-1 text-tier-1-foreground",
  2: "bg-tier-2 text-tier-2-foreground",
  3: "bg-tier-3 text-tier-3-foreground",
  4: "bg-tier-4 text-tier-4-foreground",
};
const TOAST_MS = 6000;
const NO_AREA: SeatArea = { zone: null, block: null };
const PHASE_MESSAGES: Record<Exclude<LivePhase, "off" | "ready">, string> = {
  queue: "Đang chờ tới lượt chọn ghế…",
  loading: "Đang tải trạng thái ghế…",
  reconnecting: "Mất kết nối, đang nối lại. Trạng thái ghế có thể chưa mới nhất.",
  error: "Lỗi: chưa tải được trạng thái ghế.",
};

/** Trang chọn ghế (V-105 `Seat-D`/`Seat-M`): bấm ghế là giữ ngay, trạng thái ghế realtime. */
export function SeatSelectionPage() {
  const { id = "" } = useParams();
  const detail = useEventDetail(id);

  if (detail.isPending) {
    return (
      <p role="status" className="mx-auto max-w-page px-4 py-16 text-lg md:px-8 xl:px-16">
        Đang tải sơ đồ ghế…
      </p>
    );
  }
  if (detail.isError) {
    const status = toProblem(detail.error)?.status;
    return (
      <Notice
        title={status === 404 || status === 400 ? "Không tìm thấy" : "Lỗi tải"}
        message={
          status === 404 || status === 400
            ? "Lỗi: sự kiện không tồn tại hoặc chưa được công khai."
            : "Lỗi: chưa tải được sơ đồ ghế. Thử lại sau ít phút."
        }
        back={{ to: "/explore", label: "Xem sự kiện khác" }}
        onRetry={status === 404 || status === 400 ? undefined : () => void detail.refetch()}
      />
    );
  }
  const event = detail.data;
  const layout = parseLayout(event.seat_map?.layout);
  if (!layout) {
    const standing = event.ticket_classes.every((tc) => tc.kind === "GA");
    return (
      <Notice
        title={standing ? "Không cần" : "Chưa có"}
        emphasis={standing ? "chọn ghế" : "sơ đồ ghế"}
        message={
          standing
            ? "Sự kiện này bán vé đứng, không cần chọn ghế."
            : "Sự kiện này chưa có sơ đồ ghế. Quay lại sau nhé."
        }
        back={{ to: `/events/${event.id}`, label: "Về trang sự kiện" }}
      />
    );
  }
  return <SeatSelection event={event} layout={layout} />;
}

function SeatSelection({ event, layout }: { event: CatalogDetail; layout: SeatMapLayout }) {
  const geometry = useMemo(() => buildGeometry(layout), [layout]);
  const seatsByKey = useMemo(
    () => new Map(geometry.seats.map((seat) => [seat.key, seat])),
    [geometry],
  );
  const classes = useMemo(
    () => new Map(event.ticket_classes.map((tc) => [tc.id, tc])),
    [event.ticket_classes],
  );
  const tones = useMemo(() => tierTones(event.ticket_classes), [event.ticket_classes]);
  const classColors = useMemo(
    () => new Map([...tones].map(([classId, tone]) => [classId, TIER_COLORS[tone]])),
    [tones],
  );
  const now = useNow(30_000);
  const sale = saleStateOf(event.sale_phases, now);
  const limit = sale.status === "ON_SALE" ? (sale.phase?.per_user_limit ?? 0) : 0;

  const session = useAuthStore((state) => state.status);
  const needsPhone = useNeedsPhone();
  const [message, setMessage] = useState<string | null>(null);
  const seatLabel = (key: string) => {
    const seat = seatsByKey.get(key);
    return seat ? seatName(seat) : "";
  };
  const live = useLiveSeats({
    eventId: event.id,
    layout,
    version: event.seat_map?.version,
    enabled: session === "authenticated" && limit > 0,
    onLost: (keys) =>
      setMessage(`Ghế ${keys.map(seatLabel).join(", ")} không còn được giữ cho bạn.`),
  });
  const { selected, phase } = live;
  const mapRef = useRef<SeatMapHandle>(null);
  const stadiumRef = useRef<StadiumViewerHandle>(null);
  const stadium = useStadium(layout);
  const show3d = stadium.model !== null;
  const [stadiumReady, setStadiumReady] = useState(false);
  const [hovered, setHovered] = useState<StadiumHover | null>(null);
  /** Đang "ngồi thử" trong mô hình 3D tại ghế ở bộ chọn hàng/ghế. */
  const [sitting, setSitting] = useState(false);
  const seatRows = useMemo(() => standRows(geometry), [geometry]);
  // Ba bước: block → khu → ghế. Chỉ có một lựa chọn thì chọn sẵn.
  const [area, setArea] = useState<SeatArea>(() =>
    layout.zones.length === 1 ? areaOfZone(layout, 0) : NO_AREA,
  );
  const openArea = (next: SeatArea) => {
    setArea(next);
    setMessage(null);
    setSitting(false);
    const bounds =
      next.block !== null
        ? geometry.blocks.find((b) => b.zone === next.zone && b.block === next.block)?.bounds
        : geometry.zones.find((z) => z.index === next.zone)?.bounds;
    if (bounds) mapRef.current?.focus(bounds);
    else mapRef.current?.fit();
  };
  const selectedSet = useMemo(() => new Set(selected), [selected]);

  const stats = useMemo(() => countSeats(geometry, live.statuses), [geometry, live.statuses]);
  // Chưa đăng nhập hoặc chưa mở bán thì chưa biết ghế nào còn trống: tô đủ màu hạng vé.
  const statsKnown = phase === "ready" || phase === "reconnecting";
  const standColors = useMemo(
    () =>
      new Map(
        geometry.blocks.map((block) => {
          const key = standKey(block);
          const seat = campNouSeat(block.zone);
          const stat = statsKnown ? stats.get(key) : undefined;
          return [key, stat ? standColor(seat, stat) : seat];
        }),
      ),
    [geometry, stats, statsKnown],
  );
  const standNames = useMemo(
    () => new Map(geometry.blocks.map((block) => [standKey(block), block.name])),
    [geometry],
  );
  const standInfo = (stand: StandRef) => {
    const block = geometry.blocks.find((item) => standKey(item) === standKey(stand));
    const tc = classes.get(geometry.seats[block?.start ?? -1]?.ticketClassId ?? "");
    const stat = stats.get(standKey(stand));
    return [
      `Khu ${block?.name ?? ""}`,
      tc ? `${tc.name} ${formatVnd(tc.price_vnd)}` : null,
      statsKnown && stat
        ? stat.free > 0
          ? `còn ${stat.free}/${stat.total} ghế`
          : "hết ghế"
        : null,
    ]
      .filter(Boolean)
      .join(" · ");
  };
  const open: StandRef | null =
    area.zone !== null && area.block !== null ? { zone: area.zone, block: area.block } : null;
  const canSit =
    open !== null && [...stadium.stands.values()].some((s) => standKey(s) === standKey(open));
  // Ghế đang xem ở bộ chọn hàng/ghế và ở chế độ ngồi thử; mở khu mới thì là ghế giữa khu.
  const [pick, setPick] = useState<string | null>(null);
  const openBlock = open && geometry.blocks.find((item) => standKey(item) === standKey(open));
  const picking = useMemo(() => {
    if (!openBlock) return null;
    const seats = geometry.seats.slice(openBlock.start, openBlock.end);
    const middle = seats.filter((seat) => seat.row === Math.floor((seats.at(-1)?.row ?? 0) / 2));
    return seats.find((seat) => seat.key === pick) ?? middle[Math.floor(middle.length / 2)] ?? null;
  }, [geometry, openBlock, pick]);
  const seatAt = sitting && picking ? picking.key : null;
  /** Trạng thái ghế bằng chữ; chưa biết ghế nào trống thì không nói. */
  const seatStatus = (seat: SeatPoint) => {
    const status = live.statuses.get(seat.key);
    if (selectedSet.has(seat.key)) return "ghế của bạn";
    if (!statsKnown) return null;
    return status === "sold" ? "đã bán" : status === "held" ? "có người đang giữ" : "còn trống";
  };
  const seatInfo = (seat: SeatPoint) => {
    const tc = classes.get(seat.ticketClassId);
    return [
      `ghế ${seatName(seat)}`,
      `Khu ${standNames.get(standKey(seat)) ?? ""}`,
      tc ? `${tc.name} ${formatVnd(tc.price_vnd)}` : null,
      seatStatus(seat),
    ]
      .filter(Boolean)
      .join(" · ");
  };
  const drop3d = () => {
    stadium.disable();
    setSitting(false);
    setMessage("Không hiển thị được mô hình 3D trên máy này, đã chuyển sang sơ đồ 2D.");
  };

  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(null), TOAST_MS);
    return () => clearTimeout(timer);
  }, [message]);

  const activeMap = () => (show3d ? stadiumRef.current : mapRef.current);

  /** Bấm trên sơ đồ: ngoài khu đang mở thì mở block/khu đó, chưa chọn ghế. */
  const pressMap = (key: string) => {
    const seat = seatsByKey.get(key);
    if (!seat) return;
    if (seat.zone !== area.zone) openArea(areaOfZone(layout, seat.zone));
    else if (seat.block !== area.block) openArea({ zone: seat.zone, block: seat.block });
    else {
      setPick(key);
      press(key);
    }
  };

  /** Bấm ghế trên mô hình 3D: đang ngồi thử thì chuyển chỗ, không thì chọn ghế như sơ đồ 2D. */
  const pressStadiumSeat = (key: string) => {
    const seat = seatsByKey.get(key);
    if (!sitting || !seat) return pressMap(key);
    setArea({ zone: seat.zone, block: seat.block });
    setPick(key);
  };

  const press = (key: string) => {
    if (limit > 0 && session !== "authenticated") {
      setMessage("Đăng nhập để chọn và giữ ghế.");
      return;
    }
    if (needsPhone) {
      setMessage("Xác thực số điện thoại để chọn và giữ ghế.");
      return;
    }
    // Mất kết nối realtime vẫn giữ ghế được: booking tự kiểm tra ghế còn trống.
    if (phase === "queue" || phase === "loading" || phase === "error") {
      setMessage(PHASE_MESSAGES[phase]);
      return;
    }
    const result = toggleSeat(selected, key, limit, live.statuses);
    if (!result.ok) {
      setMessage(TOGGLE_MESSAGES[result.reason]);
      return;
    }
    setMessage(null);
    const adding = result.selected.includes(key);
    (adding ? live.hold(key) : live.release(key)).catch((error: unknown) =>
      setMessage(holdErrorMessage(error, seatLabel(key), adding)),
    );
  };

  const picked = selected
    .map((key) => seatsByKey.get(key))
    .filter((seat): seat is SeatPoint => seat !== undefined);
  const total = picked.reduce(
    (sum, seat) => sum + (classes.get(seat.ticketClassId)?.price_vnd ?? 0),
    0,
  );
  const zoneTone = (zone: number): TierTone => {
    const classId = layout.zones[zone]?.blocks[0]?.rows[0]?.ticket_class_id;
    return (classId && tones.get(classId)) || 4;
  };
  const seatPlace = (seat: SeatPoint) => {
    const zone = layout.zones[seat.zone];
    return `${classes.get(seat.ticketClassId)?.name ?? ""} · ${zone?.name ?? ""} · Khu ${
      zone?.blocks[seat.block]?.name ?? ""
    }`;
  };
  // Hạng vé đứng chỉ vào chú thích khi sơ đồ có vẽ khu đứng của hạng đó.
  const drawnGa = new Set(geometry.gaAreas.map((area) => area.ticketClassId));
  const legendClasses = [...event.ticket_classes]
    .filter((tc) => tc.kind === "SEATED" || drawnGa.has(tc.id))
    .sort((a, b) => b.price_vnd - a.price_vnd);

  return (
    <div className="overflow-x-clip bg-[#1c1c20] text-[#f4f4f5]">
      <div className="mx-auto flex max-w-page flex-col gap-6 px-4 py-6 md:px-8 md:py-10 xl:px-16">
        <div className="flex flex-wrap items-center justify-between gap-3 text-[0.9375rem] font-semibold md:text-[1.0625rem]">
          <span>
            {event.title} · {formatDayMonth(event.start_at)} {formatTime(event.start_at)} ·{" "}
            <span className="font-serif font-medium italic">{event.venue.name}</span>
          </span>
          <Link
            to={`/events/${event.id}`}
            className="rounded-md underline-offset-4 outline-none hover:underline focus-visible:ring-4 focus-visible:ring-[#2dc275]"
          >
            Thoát
          </Link>
        </div>

        <div className="flex flex-wrap gap-8 lg:gap-10">
          <div className="flex min-w-0 flex-[999_1_40rem] flex-col gap-4">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <h1 className="m-0 text-4xl leading-[0.88] font-extrabold tracking-[-0.055em] md:text-5xl">
                Chọn <span className="font-serif font-medium text-[#2dc275] italic">chỗ ngồi</span>
              </h1>
              <div
                role="group"
                aria-label="Block"
                className="flex max-w-full gap-2 overflow-x-auto p-1"
              >
                {geometry.zones.map((zone) => (
                  <button
                    key={zone.index}
                    type="button"
                    aria-pressed={area.zone === zone.index}
                    onClick={() => openArea(areaOfZone(layout, zone.index))}
                    className={cn(
                      "h-11 shrink-0 cursor-pointer rounded-full px-4 text-[0.9375rem] font-bold whitespace-nowrap outline-none focus-visible:ring-4 focus-visible:ring-white",
                      TONE_CLASS[zoneTone(zone.index)],
                      area.zone === zone.index && "ring-[3px] ring-[#f4f4f5]",
                    )}
                  >
                    {zone.name} · {zoneClassName(layout, zone.index, classes)}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex min-h-11 flex-wrap items-center gap-x-4 gap-y-2">
              <p className="m-0 text-lg font-bold">
                {area.zone === null
                  ? "Bước 1/3: Chọn block"
                  : area.block === null
                    ? "Bước 2/3: Chọn khu"
                    : "Bước 3/3: Chọn ghế"}
              </p>
              {area.zone !== null ? (
                <div
                  role="group"
                  aria-label="Khu"
                  className="flex max-w-full gap-2 overflow-x-auto p-1"
                >
                  {layout.zones[area.zone]?.blocks.map((block, index) => (
                    <button
                      key={block.name}
                      type="button"
                      aria-pressed={area.block === index}
                      onClick={() => openArea({ zone: area.zone, block: index })}
                      className={cn(
                        "h-11 shrink-0 cursor-pointer rounded-full bg-[#27272a] px-4 text-[0.9375rem] font-bold whitespace-nowrap outline-none focus-visible:ring-4 focus-visible:ring-white",
                        area.block === index && "bg-[#f4f4f5] text-[#1c1c20]",
                      )}
                    >
                      Khu {block.name}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>

            {canSit && picking && !sitting ? (
              <button
                type="button"
                onClick={() => setSitting(true)}
                className="inline-flex h-11 cursor-pointer items-center gap-2 self-start rounded-full bg-[#2dc275] px-4 text-[0.9375rem] font-bold text-[#1c1c20] outline-none focus-visible:ring-4 focus-visible:ring-white"
              >
                <Eye aria-hidden="true" className="size-5" />
                Xem từ ghế {seatName(picking)}
              </button>
            ) : null}

            <div className="relative h-[26.25rem] overflow-hidden rounded-[1.5rem] md:h-[35rem] md:rounded-[1.75rem]">
              {stadium.model ? (
                <Suspense fallback={null}>
                  <StadiumViewer
                    ref={stadiumRef}
                    url={stadium.model.url}
                    stands={stadium.stands}
                    seatRows={seatRows}
                    colors={standColors}
                    statuses={live.statuses}
                    known={statsKnown}
                    selected={selectedSet}
                    names={standNames}
                    zone={area.zone}
                    block={area.block}
                    seatAt={seatAt}
                    onPress={openArea}
                    onSeat={pressStadiumSeat}
                    onHover={setHovered}
                    onReady={() => setStadiumReady(true)}
                    onFail={drop3d}
                    label={`Mô hình 3D của sân, ${geometry.blocks.length} khu. Chọn block và khu bằng các nút phía trên, rồi dùng bộ chọn ghế bên dưới nếu không dùng chuột hoặc cảm ứng.`}
                    className="absolute inset-0"
                  />
                </Suspense>
              ) : (
                <SeatMapCanvas
                  ref={mapRef}
                  geometry={geometry}
                  classColors={classColors}
                  statuses={live.statuses}
                  selected={selectedSet}
                  area={area}
                  onSeatPress={pressMap}
                  stageLabel={stadiumModel(layout.model_3d?.key)?.stageLabel}
                  label={`Sơ đồ ${geometry.seats.length.toLocaleString("vi-VN")} ghế, ${geometry.zones.length} block${
                    geometry.gaAreas.length > 0
                      ? `, khu đứng ${geometry.gaAreas.map((area) => area.name).join(", ")}`
                      : ""
                  }. Chọn block và khu bằng các nút phía trên, rồi dùng bộ chọn ghế bên dưới nếu không dùng chuột hoặc cảm ứng.`}
                  className="size-full"
                />
              )}
              {show3d && stadiumReady && open && !sitting ? (
                <StandBar
                  name={standNames.get(standKey(open)) ?? ""}
                  detail={(() => {
                    const block = geometry.blocks.find((item) => standKey(item) === standKey(open));
                    const tc = classes.get(geometry.seats[block?.start ?? -1]?.ticketClassId ?? "");
                    const stat = stats.get(standKey(open));
                    return [
                      tc?.name,
                      statsKnown && stat
                        ? stat.free > 0
                          ? `còn ${stat.free}/${stat.total} ghế`
                          : "hết ghế"
                        : null,
                      tc ? formatVnd(tc.price_vnd) : null,
                    ]
                      .filter(Boolean)
                      .join(" · ");
                  })()}
                  known={statsKnown}
                  onBack={() => {
                    openArea(NO_AREA);
                    stadiumRef.current?.fit();
                  }}
                />
              ) : null}
              {show3d && !sitting && hovered?.seat && hovered.at ? (
                <SeatTooltip
                  at={hovered.at}
                  title={`Khu ${standNames.get(standKey(hovered.seat)) ?? ""} · Hàng ${hovered.seat.rowLabel} · Ghế ${hovered.seat.seatNo}`}
                  price={(() => {
                    const tc = classes.get(hovered.seat.ticketClassId);
                    return tc ? `${tc.name} · ${formatVnd(tc.price_vnd)}` : null;
                  })()}
                  status={seatStatus(hovered.seat)}
                />
              ) : null}
              {show3d ? (
                <span className="pointer-events-none absolute top-3 left-3 max-w-[calc(100%-5rem)] rounded-[0.875rem] bg-[#1c1c20] px-3 py-1.5 text-xs">
                  {!stadiumReady
                    ? "Đang tải mô hình 3D…"
                    : sitting && picking
                      ? `Tầm nhìn từ ${seatInfo(picking)} · kéo để nhìn quanh, bấm ghế khác để đổi chỗ`
                      : hovered &&
                          !hovered.seat &&
                          (!open || standKey(hovered.stand) !== standKey(open))
                        ? standInfo(hovered.stand)
                        : open
                          ? "Bấm ghế để chọn · kéo để di chuyển"
                          : "Kéo để xoay · lăn chuột hoặc chụm hai ngón để phóng to · bấm khán đài để chọn ghế"}
                </span>
              ) : area.block === null ? (
                <span className="pointer-events-none absolute top-3 left-3 max-w-[calc(100%-5rem)] rounded-[0.875rem] bg-[#1c1c20] px-3 py-1.5 text-xs">
                  Kéo để di chuyển · lăn chuột hoặc chụm hai ngón để phóng to
                </span>
              ) : null}
              {phase !== "off" && phase !== "ready" ? (
                <div className="absolute bottom-3 left-3 flex max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-3 rounded-[0.875rem] bg-[#f4f4f5] px-4 py-2.5 text-[0.9375rem] font-bold text-[#1c1c20]">
                  {PHASE_MESSAGES[phase]}
                  {phase === "queue" ? (
                    <Button asChild size="sm">
                      <Link to={`/events/${event.id}/queue`}>Mở phòng chờ</Link>
                    </Button>
                  ) : null}
                  {phase === "error" ? (
                    <Button type="button" size="sm" onClick={live.retry}>
                      Thử lại
                    </Button>
                  ) : null}
                </div>
              ) : null}
              {sitting ? (
                <Button
                  type="button"
                  size="sm"
                  className="absolute right-3 bottom-3"
                  onClick={() => setSitting(false)}
                >
                  <ArrowLeft aria-hidden="true" className="size-4" />
                  Về chọn ghế
                </Button>
              ) : (
                <div className="absolute top-3 right-3 flex flex-col gap-1.5">
                  <MapButton label="Phóng to" onClick={() => activeMap()?.zoomBy(1.4)}>
                    <Plus aria-hidden="true" className="size-5" />
                  </MapButton>
                  <MapButton label="Thu nhỏ" onClick={() => activeMap()?.zoomBy(1 / 1.4)}>
                    <Minus aria-hidden="true" className="size-5" />
                  </MapButton>
                  <MapButton
                    label="Xem toàn bộ sơ đồ"
                    onClick={() => {
                      openArea(NO_AREA);
                      stadiumRef.current?.fit();
                    }}
                  >
                    <Maximize2 aria-hidden="true" className="size-4" />
                  </MapButton>
                </div>
              )}
            </div>
            {stadium.model ? <ModelCredit credit={stadium.model.credit} /> : null}

            <ul
              aria-label="Chú thích"
              className="m-0 flex list-none flex-wrap items-center gap-x-5 gap-y-2 p-0 text-[0.9375rem]"
            >
              {legendClasses.map((tc) => (
                <li key={tc.id} className="inline-flex items-center gap-2">
                  {/* Ghế 3D tô theo còn trống hay không, không theo hạng vé: chấm màu hạng vé gây nhầm. */}
                  {show3d ? null : <Dot color={classColors.get(tc.id) ?? MAP_COLORS.label} />}
                  {tc.name} · {formatVnd(tc.price_vnd)}
                  {tc.kind === "GA" ? " · vé đứng" : ""}
                </li>
              ))}
              {show3d && statsKnown ? (
                <li className="inline-flex items-center gap-2">
                  <Dot color={CAMP_NOU_GOLD} />
                  Ghế trống
                </li>
              ) : null}
              <li className="inline-flex items-center gap-2">
                <Dot color={MAP_COLORS.selected} />
                Bạn chọn
              </li>
              {show3d ? (
                <li className="inline-flex items-center gap-2">
                  {CAMP_NOU_SEATS.map((color) => (
                    <Dot key={color} color={color} />
                  ))}
                  {statsKnown ? "Đã có người giữ hoặc đã bán" : "Đăng nhập để xem ghế còn trống"}
                </li>
              ) : (
                <>
                  <li className="inline-flex items-center gap-2">
                    <span className="size-3 rounded-full border-[3px] border-[#2dc275]" />
                    Người khác đang giữ
                  </li>
                  <li className="inline-flex items-center gap-2">
                    <Dot color={MAP_COLORS.sold} />
                    Đã bán
                  </li>
                </>
              )}
              {show3d && statsKnown && !open ? (
                <li>Khán đài càng vàng càng nhiều ghế trống</li>
              ) : null}
            </ul>

            {open && picking ? (
              <KeyboardPicker
                rows={layout.zones[open.zone]?.blocks[open.block]?.rows ?? []}
                row={picking.row}
                seatNo={picking.seatNo}
                onChange={(row, seatNo) => setPick(seatKey(open.zone, open.block, row, seatNo))}
                onAdd={() => {
                  const { key } = picking;
                  if (selected.includes(key)) setMessage("Bạn đã chọn ghế này rồi.");
                  else press(key);
                }}
                disabled={limit === 0}
              />
            ) : null}
          </div>

          <aside className="flex flex-[1_1_18.75rem] flex-col gap-5 self-start">
            <section aria-labelledby="your-seats" className="-rotate-1 bg-[#f4f4f5] text-[#1c1c20]">
              <div className="px-6 pt-6 pb-4">
                <h2 id="your-seats" className="m-0 text-3xl font-extrabold tracking-[-0.03em]">
                  Ghế <span className="font-serif font-medium text-[#11804a] italic">của bạn</span>
                </h2>
                <span className="text-[0.9375rem]">
                  {limit > 0
                    ? `${picked.length} / ${limit} ghế · giới hạn của đợt mở bán`
                    : "Chưa mở bán, chưa chọn ghế được"}
                </span>
                {live.expiresAt !== null && picked.length > 0 ? (
                  <HoldCountdown expiresAt={live.expiresAt} />
                ) : null}
              </div>
              <div aria-hidden="true" className="relative h-0">
                <div className="absolute inset-x-5 -top-px border-t-[3px] border-dashed border-[#1c1c20]" />
                <div className="absolute -top-3.5 -left-3.5 size-7 rounded-full bg-[#1c1c20]" />
                <div className="absolute -top-3.5 -right-3.5 size-7 rounded-full bg-[#1c1c20]" />
              </div>
              <div className="flex flex-col gap-3 px-6 pt-5 pb-6">
                {picked.length === 0 ? (
                  <p className="m-0 text-base leading-normal">
                    Chọn block, chọn khu rồi chọn ghế. Ghế được giữ cho bạn ngay khi chọn.
                  </p>
                ) : (
                  <ul aria-label="Ghế đã chọn" className="m-0 flex list-none flex-col gap-2 p-0">
                    {picked.map((seat) => (
                      <li
                        key={seat.key}
                        className="flex items-center justify-between gap-3 rounded-[0.875rem] bg-[#11804a] py-2.5 pr-2 pl-4 text-white"
                      >
                        <span className="min-w-0">
                          <b className="text-2xl font-extrabold">{seatName(seat)}</b>{" "}
                          <span className="text-sm">{seatPlace(seat)}</span>
                          <br />
                          <b className="text-[0.9375rem]">
                            {formatVnd(classes.get(seat.ticketClassId)?.price_vnd ?? 0)}
                          </b>
                        </span>
                        <button
                          type="button"
                          aria-label={`Bỏ ghế ${seatName(seat)}`}
                          onClick={() => press(seat.key)}
                          className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full bg-white/15 outline-none hover:bg-white/25 focus-visible:ring-4 focus-visible:ring-white"
                        >
                          <X aria-hidden="true" className="size-5" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="mt-1 flex items-baseline justify-between">
                  <span>Tạm tính</span>
                  <b
                    className="text-3xl font-extrabold tracking-[-0.03em]"
                    data-testid="seat-total"
                  >
                    {formatVnd(total)}
                  </b>
                </div>
              </div>
            </section>
            {session === "anonymous" && limit > 0 ? (
              <Button asChild size="lg" className="h-16 text-[1.1875rem]">
                <Link to={loginPathFor(`/events/${event.id}/seats`)}>Đăng nhập để chọn ghế</Link>
              </Button>
            ) : needsPhone && limit > 0 ? (
              <Button asChild size="lg" className="attention-pulse h-16 text-[1.1875rem]">
                <Link to={verifyPhonePath(`/events/${event.id}/seats`)}>
                  Xác thực số điện thoại để chọn ghế
                </Link>
              </Button>
            ) : picked.length > 0 && !live.busy ? (
              <Button asChild size="lg" className="h-16 text-[1.1875rem]">
                <Link to={`/events/${event.id}/buy`}>Tiếp tục đặt vé</Link>
              </Button>
            ) : (
              <Button type="button" size="lg" className="h-16 text-[1.1875rem]" disabled>
                Tiếp tục đặt vé
              </Button>
            )}
            {limit > 0 && event.ticket_classes.some((tc) => tc.kind === "GA") ? (
              <Link
                to={`/events/${event.id}/buy`}
                className="self-center rounded-md font-bold underline underline-offset-4 outline-none focus-visible:ring-4 focus-visible:ring-[#2dc275]"
              >
                Chỉ mua vé đứng
              </Link>
            ) : null}
          </aside>
        </div>
      </div>
      {/* Luôn có trong DOM để trình đọc màn hình đọc được khi nội dung đổi. */}
      <p
        role="status"
        className={
          message
            ? "fixed inset-x-4 bottom-4 z-50 m-0 mx-auto max-w-md bg-[#a7e8c5] px-5 py-4 font-bold text-[#1c1c20] shadow-lg"
            : "sr-only"
        }
      >
        {message}
      </p>
    </div>
  );
}

/**
 * Mô hình 3D của sơ đồ. `model` null khi sơ đồ không có mô hình, web không biết mô hình đó, hoặc
 * trình duyệt không có WebGL: khi đó chỉ dùng sơ đồ 2D.
 */
function useStadium(layout: SeatMapLayout): {
  model: StadiumModel | null;
  stands: ReadonlyMap<string, StandRef>;
  disable: () => void;
} {
  const stands = useMemo(() => standsByMesh(layout), [layout]);
  const [webgl, setWebgl] = useState(() => layout.model_3d !== undefined && supportsWebgl());
  const model = webgl && stands.size > 0 ? stadiumModel(layout.model_3d?.key) : null;
  return { model, stands, disable: () => setWebgl(false) };
}

/** Thay cho trình xem 3D khi không tải được gói three.js. */
const StadiumUnavailable = forwardRef<StadiumViewerHandle, StadiumViewerProps>(
  function StadiumUnavailable({ onFail }, _ref) {
    useEffect(() => onFail(), [onFail]);
    return null;
  },
);

function ModelCredit({ credit }: { credit: StadiumModel["credit"] }) {
  const link =
    "rounded-sm underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-[#2dc275]";
  return (
    <p className="m-0 text-xs text-[#a1a1aa]">
      Mô hình 3D:{" "}
      <a href={credit.sourceUrl} target="_blank" rel="noreferrer" className={link}>
        “{credit.title}”
      </a>{" "}
      của {credit.author},{" "}
      <a href={credit.licenseUrl} target="_blank" rel="noreferrer" className={link}>
        {credit.license}
      </a>{" "}
      ({credit.changes}).
    </p>
  );
}

/** Mở một block; block chỉ có một khu thì mở luôn khu đó. */
function areaOfZone(layout: SeatMapLayout, zone: number): SeatArea {
  return { zone, block: layout.zones[zone]?.blocks.length === 1 ? 0 : null };
}

function holdErrorMessage(error: unknown, seat: string, adding: boolean): string {
  if (!adding) return `Lỗi: chưa bỏ được ghế ${seat}. Thử lại nhé.`;
  switch (toProblem(error)?.code) {
    case "SEAT_UNAVAILABLE":
      return `Ghế ${seat} vừa có người khác giữ. Hãy chọn ghế khác.`;
    case "HOLD_LIMIT_EXCEEDED":
      return TOGGLE_MESSAGES.LIMIT_REACHED;
    case "EVENT_NOT_ON_SALE":
      return TOGGLE_MESSAGES.SELECTION_CLOSED;
    case "ADMISSION_REQUIRED":
      return "Lượt chọn ghế của bạn đã hết, đang xin lượt mới.";
    default:
      return `Lỗi: chưa giữ được ghế ${seat}. Thử lại nhé.`;
  }
}

function HoldCountdown({ expiresAt }: { expiresAt: number }) {
  const now = useNow(1000);
  return (
    <p role="timer" className="m-0 mt-2 text-lg font-bold">
      Giữ ghế trong <span className="tabular-nums">{formatClock(expiresAt - now)}</span>
    </p>
  );
}

function zoneClassName(
  layout: SeatMapLayout,
  zone: number,
  classes: ReadonlyMap<string, { name: string }>,
): string {
  const ids = new Set(
    layout.zones[zone]?.blocks.flatMap((block) => block.rows.map((row) => row.ticket_class_id)),
  );
  return [...ids].map((id) => classes.get(id)?.name ?? "").join(", ");
}

/** Bộ chọn ghế trong khu đang mở bằng bàn phím/trình đọc màn hình, thay cho thao tác trên canvas. */
function KeyboardPicker({
  rows,
  row,
  seatNo,
  onChange,
  onAdd,
  disabled,
}: {
  rows: SeatMapLayout["zones"][number]["blocks"][number]["rows"];
  row: number;
  seatNo: number;
  onChange: (row: number, seatNo: number) => void;
  onAdd: () => void;
  disabled: boolean;
}) {
  const ids = { row: useId(), seat: useId() };
  const seatCount = rows[row]?.seats ?? 0;
  const select =
    "h-11 min-w-0 cursor-pointer rounded-[0.75rem] border-0 border-b-4 border-[#f4f4f5] bg-[#27272a] px-3 text-base text-[#f4f4f5] outline-none focus-visible:border-[#2dc275]";
  return (
    <form
      aria-label="Chọn ghế bằng bàn phím"
      className="flex flex-wrap items-end gap-3 rounded-[1.125rem] bg-[#27272a] p-4"
      onSubmit={(e) => {
        e.preventDefault();
        onAdd();
      }}
    >
      <label htmlFor={ids.row} className="flex flex-col gap-1.5 text-sm font-semibold">
        Hàng
        <select
          id={ids.row}
          className={select}
          value={row}
          onChange={(e) => {
            const next = Number(e.target.value);
            onChange(next, Math.min(seatNo, rows[next]?.seats ?? 1));
          }}
        >
          {rows.map((r, i) => (
            <option key={r.label} value={i}>
              {r.label}
            </option>
          ))}
        </select>
      </label>
      <label htmlFor={ids.seat} className="flex flex-col gap-1.5 text-sm font-semibold">
        Ghế số
        <select
          id={ids.seat}
          className={select}
          value={seatNo}
          onChange={(e) => onChange(row, Number(e.target.value))}
        >
          {Array.from({ length: seatCount }, (_, i) => (
            <option key={i + 1} value={i + 1}>
              {i + 1}
            </option>
          ))}
        </select>
      </label>
      <Button type="submit" disabled={disabled}>
        Chọn ghế này
      </Button>
    </form>
  );
}

function MapButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="inline-flex size-11 cursor-pointer items-center justify-center rounded-full bg-[#f4f4f5] text-[#1c1c20] outline-none focus-visible:ring-4 focus-visible:ring-[#2dc275]"
    >
      {children}
    </button>
  );
}

/** Thanh dưới đáy mô hình 3D khi đang mở một khu: tên khu, hạng vé, ghế trống, quay về cả sân. */
function StandBar({
  name,
  detail,
  known,
  onBack,
}: {
  name: string;
  detail: string;
  known: boolean;
  onBack: () => void;
}) {
  return (
    <div className="absolute inset-x-3 bottom-3 z-10 flex flex-wrap items-center gap-x-6 gap-y-2 rounded-[1.125rem] bg-[#1c1c20]/85 px-4 py-3 text-white backdrop-blur-sm">
      <div className="min-w-0">
        <p className="m-0 text-base font-extrabold tracking-wide uppercase">Khu {name}</p>
        {detail ? <p className="m-0 text-xs text-white/70">{detail}</p> : null}
      </div>
      <p className="m-0 inline-flex items-center gap-2 text-xs font-bold tracking-wide uppercase">
        {known ? (
          <>
            <span
              aria-hidden="true"
              className="size-3 rounded-full"
              style={{ background: CAMP_NOU_GOLD }}
            />
            Ghế vàng là ghế còn trống
          </>
        ) : (
          "Đăng nhập để xem ghế còn trống"
        )}
      </p>
      <button
        type="button"
        onClick={onBack}
        className="ml-auto inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-white/25 px-4 text-sm font-bold outline-none hover:bg-white/10 focus-visible:ring-4 focus-visible:ring-white"
      >
        <ArrowLeft aria-hidden="true" className="size-4" />
        Tất cả khu
      </button>
    </div>
  );
}

/** Hộp nhỏ ngay trên ghế đang rê chuột (mô hình 3D): khu, hàng, ghế, hạng vé và trạng thái. */
function SeatTooltip({
  at,
  title,
  price,
  status,
}: {
  at: { x: number; y: number };
  title: string;
  price: string | null;
  status: string | null;
}) {
  // Sát mép trên thì đặt xuống dưới ghế; hai bên không tràn khỏi khung.
  const below = at.y < 72;
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute z-10 w-max max-w-64 rounded-[0.875rem] bg-[#1c1c20]/95 px-3 py-2 text-white shadow-lg"
      style={{
        left: `clamp(8.5rem, ${at.x}px, calc(100% - 8.5rem))`,
        top: at.y,
        transform: below ? "translate(-50%, 14px)" : "translate(-50%, calc(-100% - 10px))",
      }}
    >
      <p className="m-0 text-sm font-bold">{title}</p>
      {price ? <p className="m-0 text-xs text-white/70">{price}</p> : null}
      {status ? (
        <p
          className="m-0 mt-0.5 text-xs font-bold tracking-wide uppercase"
          style={{ color: status === "còn trống" ? CAMP_NOU_GOLD : undefined }}
        >
          {status}
        </p>
      ) : null}
    </div>
  );
}

function Dot({ color }: { color: string }) {
  return <span aria-hidden="true" className="size-4 rounded-full" style={{ background: color }} />;
}

function Notice({
  title,
  emphasis = "sơ đồ ghế",
  message,
  back,
  onRetry,
}: {
  title: string;
  emphasis?: string;
  message: string;
  back: { to: string; label: string };
  onRetry?: () => void;
}) {
  return (
    <section className="mx-auto flex max-w-page flex-col items-start gap-5 px-4 py-16 md:px-8 md:py-24 xl:px-16">
      <h1 className="m-0 text-4xl leading-[0.9] font-extrabold tracking-[-0.04em] md:text-5xl">
        {title}
        <br />
        <span className="font-serif font-medium text-emphasis italic">{emphasis}</span>
      </h1>
      <Alert className="max-w-[50ch]">{message}</Alert>
      <div className="flex flex-wrap gap-3">
        {onRetry ? (
          <Button type="button" onClick={onRetry}>
            Thử lại
          </Button>
        ) : null}
        <Button asChild variant="secondary">
          <Link to={back.to}>{back.label}</Link>
        </Button>
      </div>
    </section>
  );
}
