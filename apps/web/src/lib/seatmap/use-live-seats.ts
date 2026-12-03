import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { bookingApi, type BookingSchemas } from "@/lib/api";
import { useAccount } from "@/lib/auth/account";
import { admissionHeaders, useAdmission } from "@/lib/booking/admission";
import { openEventStream } from "@/lib/http/event-stream";
import type { SeatMapLayout } from "./layout";
import {
  applyDeltas,
  DeltaSchema,
  fromSnapshot,
  SnapshotSchema,
  type LiveStatus,
} from "./live-status";
import { indexSeatIds, usePublicSeats } from "./seat-ids";
import type { SeatStatus } from "./selection";

type Holds = BookingSchemas["schemas"]["CurrentHoldResponseDto"];
type Change = "hold" | "release";

const RECONNECT_MIN_MS = 1000;
const RECONNECT_MAX_MS = 15_000;

/** `off`: chưa đăng nhập hoặc chưa mở bán. `ready`: giữ ghế được và trạng thái đang cập nhật. */
export type LivePhase = "off" | "queue" | "loading" | "ready" | "reconnecting" | "error";

interface LiveSeatsOptions {
  eventId: string;
  layout: SeatMapLayout;
  version: number | undefined;
  enabled: boolean;
  /** Ghế đang giữ bị mất ngoài ý muốn (hết hạn, bị thu hồi), theo khóa vị trí. */
  onLost: (keys: string[]) => void;
}

/**
 * Trạng thái ghế realtime và ghế người dùng đang giữ. Booking là nguồn sự thật: "ghế đã chọn"
 * chính là ghế đang giữ, nên tải lại trang vẫn còn.
 */
export function useLiveSeats({ eventId, layout, version, enabled, onLost }: LiveSeatsOptions) {
  const queryClient = useQueryClient();
  const account = useAccount();
  const admission = useAdmission(eventId, enabled);
  const admitted = enabled && admission.data !== undefined;
  const token = admission.data?.token;
  const refetchAdmission = admission.refetch;

  const seats = usePublicSeats(eventId, version, enabled);
  const ids = useMemo(() => indexSeatIds(layout, seats.data ?? []), [layout, seats.data]);

  const [live, setLive] = useState<LiveStatus>(new Map());
  /** null: chưa nối lần nào. */
  const [connected, setConnected] = useState<boolean | null>(null);
  /** Giờ server trừ giờ máy, để đếm ngược đúng khi đồng hồ máy sai. */
  const [clockOffset, setClockOffset] = useState(0);

  // Request giữ/nhả chưa xong: hiện kết quả ngay, và không coi ghế đó là "bị mất".
  const changesRef = useRef<ReadonlyMap<string, Change>>(new Map());
  const [changes, setChanges] = useState<ReadonlyMap<string, Change>>(new Map());
  const mark = useCallback((id: string, change: Change | null) => {
    const next = new Map(changesRef.current);
    if (change) next.set(id, change);
    else next.delete(id);
    changesRef.current = next;
    setChanges(next);
  }, []);

  const holdsKey = useMemo(() => ["holds", account, eventId] as const, [account, eventId]);
  const holds = useQuery({
    queryKey: holdsKey,
    enabled,
    staleTime: 0,
    queryFn: async ({ signal }) => {
      const current = await bookingApi.get("/v1/holds", { query: { event_id: eventId }, signal });
      const lost = (queryClient.getQueryData<Holds>(holdsKey)?.seat_ids ?? []).filter(
        (id) => !current.seat_ids.includes(id) && !changesRef.current.has(id),
      );
      if (lost.length > 0) onLost(lost.flatMap((id) => ids.keyOf.get(id) ?? []));
      return current;
    },
    // Hỏi lại ngay sau khi ghế hết hạn sớm nhất.
    refetchInterval: ({ state }) =>
      state.data?.expires_at
        ? Math.max(Date.parse(state.data.expires_at) - Date.now() - clockOffset, 0) + 1500
        : false,
  });

  useEffect(() => {
    if (!admitted) return;
    const abort = new AbortController();
    const { signal } = abort;

    /** Ghế của mình đổi trạng thái mà không do mình thao tác: hỏi lại booking. */
    const checkMine = (gone: (id: string) => boolean) => {
      const mine = queryClient.getQueryData<Holds>(holdsKey)?.seat_ids ?? [];
      if (mine.some((id) => gone(id) && !changesRef.current.has(id))) {
        void queryClient.invalidateQueries({ queryKey: holdsKey });
      }
    };

    const follow = async () => {
      let delay = RECONNECT_MIN_MS;
      while (!signal.aborted) {
        try {
          const stream = openEventStream(`/booking/v1/events/${eventId}/seat-stream`, {
            headers: admissionHeaders(token),
            signal,
          });
          for await (const { event, data } of stream) {
            if (event === "snapshot") {
              const snapshot = SnapshotSchema.parse(JSON.parse(data));
              const next = fromSnapshot(snapshot);
              setLive(next);
              setClockOffset(Date.parse(snapshot.as_of) - Date.now());
              setConnected(true);
              delay = RECONNECT_MIN_MS;
              checkMine((id) => next.get(id) !== "held");
            } else if (event === "delta") {
              const deltas = DeltaSchema.parse(JSON.parse(data));
              setLive((status) => applyDeltas(status, deltas));
              checkMine((id) => deltas.includes(`A:${id}`) || deltas.includes(`S:${id}`));
            }
          }
        } catch (error) {
          if (signal.aborted) return;
          // Lượt vào phòng chờ đã hết hạn: xin lượt mới, effect chạy lại khi có token khác.
          if (isAxiosError(error) && error.response?.status === 403) void refetchAdmission();
        }
        if (signal.aborted) return;
        setConnected(false);
        // Server không phát lại delta đã lỡ; nối lại sẽ nhận snapshot mới. Thêm độ lệch ngẫu nhiên
        // để cả nghìn trình duyệt không nối lại cùng lúc.
        await wait(delay * (0.5 + Math.random() / 2), signal);
        delay = Math.min(delay * 2, RECONNECT_MAX_MS);
      }
    };
    void follow();
    return () => abort.abort();
  }, [admitted, token, eventId, holdsKey, queryClient, refetchAdmission]);

  /**
   * Ghi kết quả giữ/nhả vào cache. Lượt đọc đang chạy có thể mang dữ liệu cũ nên phải hủy, rồi đọc
   * lại nếu `reread` hoặc nếu lượt vừa hủy là cần thiết.
   */
  const updateHolds = async (update: (current: Holds) => Holds, reread: boolean) => {
    const reading = queryClient.isFetching({ queryKey: holdsKey }) > 0;
    await queryClient.cancelQueries({ queryKey: holdsKey });
    queryClient.setQueryData<Holds>(holdsKey, (current) =>
      update(current ?? { seat_ids: [], expires_at: null }),
    );
    if (reading || reread) void queryClient.invalidateQueries({ queryKey: holdsKey });
  };

  /** Ném lỗi của booking (409 ghế đã có người giữ, 422 quá giới hạn...). */
  const hold = async (key: string): Promise<void> => {
    const id = ids.idOf.get(key);
    if (!id) throw new Error("Seat has no UUID in the published seat map");
    if (changesRef.current.has(id)) return;
    mark(id, "hold");
    try {
      const held = await bookingApi.post("/v1/holds", {
        body: { event_id: eventId, seat_ids: [id] },
        headers: admissionHeaders(token),
      });
      await updateHolds(
        (current) => ({
          seat_ids: [...current.seat_ids.filter((item) => item !== id), id],
          // Đếm ngược theo ghế hết hạn sớm nhất.
          expires_at: [current.expires_at ?? held.expires_at, held.expires_at].sort()[0] ?? null,
        }),
        false,
      );
      setLive((status) => applyDeltas(status, [`H:${id}`]));
    } catch (error) {
      if (isAxiosError(error) && error.response?.status === 403) void refetchAdmission();
      throw error;
    } finally {
      mark(id, null);
    }
  };

  const release = async (key: string): Promise<void> => {
    const id = ids.idOf.get(key);
    if (!id || changesRef.current.has(id)) return;
    mark(id, "release");
    try {
      await bookingApi.delete("/v1/holds", { body: { event_id: eventId, seat_ids: [id] } });
      // Đọc lại vì hạn sớm nhất có thể thuộc ghế vừa bỏ.
      await updateHolds((current) => {
        const left = current.seat_ids.filter((item) => item !== id);
        return { seat_ids: left, expires_at: left.length > 0 ? current.expires_at : null };
      }, true);
      setLive((status) => applyDeltas(status, [`A:${id}`]));
    } finally {
      mark(id, null);
    }
  };

  const selected = useMemo(() => {
    const held = (holds.data?.seat_ids ?? []).filter((id) => changes.get(id) !== "release");
    const adding = [...changes].filter(([id, c]) => c === "hold" && !held.includes(id));
    return enabled
      ? [...held, ...adding.map(([id]) => id)].flatMap((id) => ids.keyOf.get(id) ?? [])
      : [];
  }, [enabled, holds.data, changes, ids]);

  const statuses = useMemo(() => {
    const byKey = new Map<string, SeatStatus>();
    for (const [id, status] of live) {
      const key = ids.keyOf.get(id);
      if (key) byKey.set(key, status);
    }
    return byKey;
  }, [live, ids]);

  const failed = [admission, seats, holds].filter((query) => query.isError && !query.data);
  let phase: LivePhase = "ready";
  if (!enabled) phase = "off";
  else if (failed.length > 0) phase = "error";
  else if (!admission.data) phase = "queue";
  else if (!seats.data || !holds.data) phase = "loading";
  else if (!connected) phase = connected === null ? "loading" : "reconnecting";

  return {
    phase,
    statuses,
    selected,
    /** Còn request giữ/nhả ghế chưa xong. */
    busy: changes.size > 0,
    expiresAt: holds.data?.expires_at ? Date.parse(holds.data.expires_at) - clockOffset : null,
    hold,
    release,
    retry: () => failed.forEach((query) => void query.refetch()),
  };
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}
