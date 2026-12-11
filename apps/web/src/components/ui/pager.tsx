import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { InfiniteData, UseInfiniteQueryResult } from "@tanstack/react-query";
import { Button } from "./button";

/**
 * Phân trang trên API cursor: hiện từng trang một (Trang trước / Trang sau) thay cho "Xem thêm".
 * Trang đã tải được giữ lại nên quay về không gọi lại server. Đổi bộ lọc (`resetKey`) thì về trang 1.
 */
export function usePages<P extends { items: readonly unknown[] }>(
  query: UseInfiniteQueryResult<InfiniteData<P>>,
  resetKey = "",
) {
  const [state, setState] = useState({ key: resetKey, index: 0 });
  const loaded = query.data?.pages ?? [];
  const index = state.key === resetKey ? Math.min(state.index, Math.max(0, loaded.length - 1)) : 0;
  const go = (next: number) => setState({ key: resetKey, index: next });
  const hasNext = index + 1 < loaded.length || Boolean(query.hasNextPage);
  return {
    items: (loaded[index]?.items ?? []) as P["items"],
    page: index + 1,
    hasPrev: index > 0,
    hasNext,
    loading: query.isFetchingNextPage,
    prev: () => go(Math.max(0, index - 1)),
    next: async () => {
      if (index + 1 >= loaded.length) {
        const result = await query.fetchNextPage();
        if (result.isError) return;
      }
      go(index + 1);
    },
  };
}

export function Pager({ pages, label }: { pages: ReturnType<typeof usePages>; label: string }) {
  if (!pages.hasPrev && !pages.hasNext) return null;
  return (
    <nav aria-label={`Phân trang ${label}`} className="flex items-center justify-center gap-3">
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={!pages.hasPrev}
        onClick={pages.prev}
      >
        <ChevronLeft aria-hidden="true" />
        Trang trước
      </Button>
      <span aria-live="polite" className="min-w-[5rem] text-center text-sm font-semibold">
        Trang {pages.page}
      </span>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={!pages.hasNext || pages.loading}
        onClick={() => void pages.next()}
      >
        {pages.loading ? "Đang tải…" : "Trang sau"}
        <ChevronRight aria-hidden="true" />
      </Button>
    </nav>
  );
}

/** Mã rút gọn (8 ký tự đầu) để đối chiếu; mã đầy đủ hiện khi rê chuột và đọc được bằng trình đọc màn hình. */
export function ShortId({ id }: { id: string }) {
  return (
    <span title={id} className="font-mono text-xs text-muted-foreground">
      <span aria-hidden="true">#{id.slice(0, 8)}</span>
      <span className="sr-only">Mã {id}</span>
    </span>
  );
}
