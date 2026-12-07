import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  useEventBundle,
  useOrgEvents,
  useVenues,
  type EventBundle,
  type OrgEvent,
} from "@/lib/organizer/api";
import {
  classesUsed,
  remapLayout,
  suggestMapping,
  type ReuseClass,
} from "@/lib/organizer/seat-map-reuse";
import { parseAnyLayout, type SeatMapLayout } from "@/lib/seatmap/layout";
import { cn } from "@/lib/utils";

// "Dùng lại sơ đồ của sự kiện khác": địa điểm đã tổ chức trước đó thì chép sơ đồ đã lưu (khu, hàng,
// ghế, vị trí, hình dạng), ghép hạng vé cũ sang hạng của sự kiện này rồi sửa tiếp.

const input =
  "h-10 w-full min-w-0 rounded-[0.625rem] border-0 border-b-[3px] border-input bg-field px-2.5 text-[0.9375rem] text-foreground outline-none focus-visible:border-link focus-visible:ring-[3px] focus-visible:ring-ring/40";

const toReuse = (c: { id: string; name: string; kind: string }): ReuseClass => ({
  id: c.id,
  name: c.name,
  kind: c.kind === "GA" ? "GA" : "SEATED",
});

export function ReuseSeatMap({
  organizerId,
  bundle,
  onApply,
}: {
  organizerId: string;
  bundle: EventBundle;
  onApply: (layout: SeatMapLayout) => void;
}) {
  const events = useOrgEvents(organizerId);
  const venues = useVenues(organizerId);
  const [sourceId, setSourceId] = useState("");
  const source = useEventBundle(organizerId, sourceId || undefined);

  const venueName = (id: string) => venues.data?.find((v) => v.id === id)?.name ?? "";
  const others = (events.data ?? []).filter((e) => e.id !== bundle.event.id);
  const sameVenue = others.filter((e) => e.venue_id === bundle.event.venue_id);
  const otherVenue = others.filter((e) => e.venue_id !== bundle.event.venue_id);
  const option = (e: OrgEvent) => (
    <option key={e.id} value={e.id}>
      {e.title}
      {venueName(e.venue_id) ? ` · ${venueName(e.venue_id)}` : ""}
    </option>
  );

  return (
    <details className="rounded-[1.125rem] border-2 border-dashed border-foreground/30">
      <summary className="cursor-pointer rounded-[1rem] px-4 py-3 font-bold outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring">
        Dùng lại sơ đồ của sự kiện khác
      </summary>
      <div role="group" aria-label="Dùng lại sơ đồ" className="flex flex-col gap-3 px-4 pb-4">
        <p className="m-0 text-[0.9375rem]">
          Địa điểm đã tổ chức trước đó thì chép sơ đồ đã lưu của sự kiện đó: khu, hàng, số ghế, vị
          trí và hình dạng. Ghép hạng vé cũ sang hạng của sự kiện này rồi sửa tiếp. Sơ đồ đang sửa
          sẽ bị thay; chỉ lưu khi bấm “Lưu sơ đồ”.
        </p>
        {events.isPending ? (
          <p className="m-0 text-[0.9375rem]">Đang tải danh sách sự kiện…</p>
        ) : others.length === 0 ? (
          <p className="m-0 text-[0.9375rem]">Chưa có sự kiện nào khác để dùng lại.</p>
        ) : (
          <label className="flex flex-col gap-1 text-sm font-semibold">
            Sự kiện nguồn
            <select
              className={cn(input, "cursor-pointer")}
              value={sourceId}
              onChange={(e) => setSourceId(e.target.value)}
            >
              <option value="">Chọn sự kiện</option>
              {sameVenue.length > 0 ? (
                <optgroup label="Cùng địa điểm">{sameVenue.map(option)}</optgroup>
              ) : null}
              {otherVenue.length > 0 ? (
                <optgroup label="Địa điểm khác">{otherVenue.map(option)}</optgroup>
              ) : null}
            </select>
          </label>
        )}
        {sourceId && source.isPending ? (
          <p className="m-0 text-[0.9375rem]">Đang tải sơ đồ…</p>
        ) : null}
        {sourceId && source.isError ? (
          <p className="m-0 text-sm font-bold">Không tải được sự kiện này.</p>
        ) : null}
        {source.data && source.data.event.id === sourceId ? (
          <SourceMapping
            key={sourceId}
            source={source.data}
            targetClasses={bundle.ticketClasses.map(toReuse)}
            onApply={onApply}
          />
        ) : null}
      </div>
    </details>
  );
}

function SourceMapping({
  source,
  targetClasses,
  onApply,
}: {
  source: EventBundle;
  targetClasses: ReuseClass[];
  onApply: (layout: SeatMapLayout) => void;
}) {
  const layout = source.seatMap ? parseAnyLayout(source.seatMap.layout) : null;
  const used = layout ? classesUsed(layout, source.ticketClasses.map(toReuse)) : [];
  const [mapping, setMapping] = useState(() => suggestMapping(used, targetClasses));
  if (!layout) {
    return <p className="m-0 text-[0.9375rem]">Sự kiện này chưa có sơ đồ đã lưu.</p>;
  }
  const seats = layout.zones.reduce(
    (sum, z) => sum + z.blocks.reduce((s, b) => s + b.rows.reduce((r, row) => r + row.seats, 0), 0),
    0,
  );
  return (
    <div className="flex flex-col gap-3">
      <p className="m-0 text-[0.9375rem]">
        Sơ đồ phiên bản {source.seatMap?.version}: {layout.zones.length} block,{" "}
        {seats.toLocaleString("vi-VN")} ghế, {(layout.ga_areas ?? []).length} khu đứng
        {layout.canvas ? ", có vị trí và hình dạng" : ""}.
      </p>
      {used.map((c) => {
        const choices = targetClasses.filter((t) => t.kind === c.kind);
        return (
          <label key={c.id} className="flex flex-col gap-1 text-sm font-semibold">
            Hạng “{c.name}” ({c.kind === "GA" ? "vé đứng" : "vé ghế"}) dùng cho
            <select
              className={cn(input, "cursor-pointer")}
              value={mapping.get(c.id) ?? ""}
              onChange={(e) => setMapping((m) => new Map(m).set(c.id, e.target.value || null))}
            >
              <option value="">Bỏ qua</option>
              {choices.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
        );
      })}
      <div>
        <Button type="button" size="sm" onClick={() => onApply(remapLayout(layout, mapping))}>
          Dùng sơ đồ này
        </Button>
      </div>
    </div>
  );
}
