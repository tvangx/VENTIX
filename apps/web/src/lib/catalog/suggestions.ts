import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { eventApi } from "@/lib/api";

// Gợi ý sự kiện theo từ khóa cho các ô tìm kiếm (đầu trang, bộ lọc merch): catalog tìm phía server.

/** Số ký tự tối thiểu trước khi hỏi catalog. */
export const MIN_CHARS = 2;
const DEBOUNCE_MS = 250;

/** Giá trị sau khi ngừng thay đổi `ms` mili giây. */
export function useDebounced(value: string, ms: number): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), ms);
    return () => window.clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

/** Gợi ý sự kiện theo từ khóa (từ 2 ký tự, chờ 250ms), tối đa `max` kết quả. */
export function useEventSuggestions(q: string, max: number) {
  const term = useDebounced(q.trim(), DEBOUNCE_MS);
  return useQuery({
    queryKey: ["catalog", "suggest", term, max],
    enabled: term.length >= MIN_CHARS,
    staleTime: 60_000,
    queryFn: async ({ signal }) =>
      (
        await eventApi.get("/v1/events", { query: { q: term, sort: "start_at" }, signal })
      ).items.slice(0, max),
  });
}
