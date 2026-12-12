import { Alert } from "@/components/ui/alert";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { LayoutGrid, List } from "lucide-react";
import { CategoryChips } from "@/components/ai/category-chips";
import { CATEGORY_EVENTS_K } from "@/lib/ai/queries";
import { SearchBox } from "@/components/search/search-box";
import { Dropdown } from "@/components/ui/dropdown";
import { StageBeams } from "@/components/brand/stage-beams";
import { Button } from "@/components/ui/button";
import {
  DEFAULT_PAGE_SIZE,
  PAGE_SIZES,
  Pagination,
  type PageSize,
} from "@/components/ui/pagination";
import { cn } from "@/lib/utils";
import { useMediaQuery } from "@/lib/use-media-query";
import {
  DEFAULT_FILTERS,
  filtersToSearch,
  hasActiveFilters,
  MAX_QUERY_LENGTH,
  parseFilters,
  SORTS,
  type ExploreFilters,
  type ExploreSort,
} from "@/lib/catalog/filters";
import { useCatalogList } from "@/lib/catalog/queries";
import { EventListRow, EventTicketCard } from "./event-card";
import { FilterBar } from "./filter-bar";

type View = "grid" | "list";

/** Trang Khám phá (V-105 `Explore-D`/`Explore-M`): tìm kiếm, lọc, sắp xếp. Dạng lưới tải thêm theo cursor, dạng danh sách phân trang. */
export function ExplorePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const filters = parseFilters(searchParams);
  const [view, setView] = useState<View>("grid");
  // Màn hẹp luôn là danh sách như wireframe Explore-M.
  const wide = useMediaQuery("(min-width: 768px)");
  const shownView: View = wide ? view : "list";
  const list = useCatalogList(filters);

  const update = (next: Partial<ExploreFilters>) => {
    setSearchParams(filtersToSearch({ ...filters, ...next }), { replace: true });
  };

  const items = list.data?.pages.flatMap((page) => page.items) ?? [];
  const loading = list.isPending;
  const failed = list.isError && items.length === 0;
  const { hasNextPage, isFetching, isFetchNextPageError, isPlaceholderData, fetchNextPage } = list;

  // Dạng danh sách cắt trang trên các sự kiện đã tải; đổi bộ lọc hoặc số dòng thì về trang 1.
  const paged = shownView === "list";
  const [pageSize, setPageSize] = useState<PageSize>(DEFAULT_PAGE_SIZE);
  const pagingKey = `${filtersToSearch(filters).toString()}|${pageSize}`;
  const [paging, setPaging] = useState({ key: pagingKey, page: 1 });
  const wantedPage = paging.key === pagingKey ? paging.page : 1;
  const totalPages = hasNextPage ? undefined : Math.max(1, Math.ceil(items.length / pageSize));
  const page = Math.min(wantedPage, totalPages ?? wantedPage);
  const shownItems = paged ? items.slice((page - 1) * pageSize, page * pageSize) : items;

  // Một trang có thể cần nhiều lượt cursor (API trả 20 sự kiện mỗi lượt): tải tới khi đủ trang đang xem.
  const needMore = paged && hasNextPage && !isPlaceholderData && items.length < page * pageSize;
  const loadedCount = items.length;
  useEffect(() => {
    if (needMore && !isFetching && !isFetchNextPageError) void fetchNextPage();
    // `loadedCount`: lượt tải xong quá nhanh thì các cờ trên không đổi giá trị giữa hai lần render.
  }, [needMore, loadedCount, isFetching, isFetchNextPageError, fetchNextPage]);

  const resultsRef = useRef<HTMLDivElement>(null);
  const goTo = (target: number) => {
    setPaging({ key: pagingKey, page: target });
    resultsRef.current?.scrollIntoView?.({ block: "start" });
  };

  const categoryUnavailable = list.data?.pages[0]?.categoryUnavailable ?? false;
  const categoryTruncated = list.data?.pages[0]?.categoryTruncated ?? false;

  return (
    <>
      <section className="relative overflow-x-clip bg-stage text-stage-foreground">
        <StageBeams />
        <div className="relative mx-auto flex max-w-page flex-col gap-6 px-4 pt-8 pb-12 md:px-8 md:pt-14 md:pb-16 lg:flex-row lg:items-end lg:justify-between xl:px-16">
          <h1 className="m-0 text-[2.5rem] leading-[0.86] font-extrabold tracking-[-0.055em] whitespace-nowrap md:text-[3.75rem] xl:text-[4.5rem]">
            Khám phá
            {/* Dòng phụ là khối riêng có leading riêng: không kế thừa leading 0.86 của chữ lớn. */}
            <span className="mt-2 block font-serif text-[1.75rem] leading-tight font-medium tracking-[-0.02em] whitespace-normal text-stage-emphasis italic md:text-[2.5rem] xl:text-[2.75rem]">
              những đêm đang chờ bạn
            </span>
          </h1>
          <SearchBox
            key={filters.q}
            initial={filters.q}
            maxLength={MAX_QUERY_LENGTH}
            placeholder="Tên sự kiện, địa điểm"
            onSearch={(q) => update({ q })}
            className="lg:max-w-[35rem]"
          />
        </div>
      </section>

      <div className="mx-auto flex max-w-page flex-col gap-8 px-4 py-8 md:px-8 md:py-12 xl:px-16">
        <CategoryChips value={filters.category} onChange={(category) => update({ category })} />
        <FilterBar
          filters={filters}
          onChange={update}
          onReset={() => setSearchParams(filtersToSearch(DEFAULT_FILTERS), { replace: true })}
        />

        <h2 className="sr-only">Kết quả</h2>
        <div
          ref={resultsRef}
          className="flex scroll-mt-24 flex-wrap items-end justify-between gap-4"
        >
          <p role="status" className="m-0">
            {loading ? (
              <span className="text-lg">Đang tìm…</span>
            ) : failed ? null : (
              <>
                <b className="text-[2.5rem] font-extrabold tracking-[-0.05em] md:text-[2.5rem]">
                  {items.length}
                  {list.hasNextPage ? "+" : ""}
                </b>{" "}
                <span className="font-serif text-xl italic md:text-2xl">
                  {filters.q ? `đêm khớp “${filters.q}”` : "đêm khớp bộ lọc"}
                </span>
              </>
            )}
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <SortSelect value={filters.sort} onChange={(sort) => update({ sort })} />
            <div
              role="group"
              aria-label="Kiểu xem"
              className="hidden rounded-full border-2 border-foreground/20 bg-card p-1 md:flex"
            >
              {(["grid", "list"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={view === mode}
                  onClick={() => setView(mode)}
                  className={cn(
                    "inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-4 text-sm font-bold outline-none transition-colors focus-visible:ring-4 focus-visible:ring-ring",
                    view === mode
                      ? "bg-secondary text-secondary-foreground"
                      : "hover:bg-accent hover:text-accent-foreground",
                  )}
                >
                  {mode === "grid" ? (
                    <LayoutGrid aria-hidden="true" className="size-4" />
                  ) : (
                    <List aria-hidden="true" className="size-4" />
                  )}
                  {mode === "grid" ? "Lưới" : "Danh sách"}
                </button>
              ))}
            </div>
          </div>
        </div>

        {categoryUnavailable ? (
          <Alert tone="warning">
            Lọc theo thể loại tạm thời không dùng được; đang hiện sự kiện của mọi thể loại.
          </Alert>
        ) : null}
        {categoryTruncated ? (
          <Alert tone="info">
            Thể loại này có nhiều sự kiện; đang hiện tối đa {CATEGORY_EVENTS_K} sự kiện, hãy thêm bộ
            lọc để thu hẹp.
          </Alert>
        ) : null}

        {failed ? (
          <Alert
            action={
              <Button type="button" variant="paper" size="sm" onClick={() => void list.refetch()}>
                Thử lại
              </Button>
            }
          >
            Lỗi: chưa tải được danh sách sự kiện.
          </Alert>
        ) : null}

        {!loading && !failed && items.length === 0 ? (
          <div className="flex flex-col items-start gap-4 bg-card p-6 text-card-foreground md:p-10 rounded-[1.125rem]">
            <p className="m-0 text-2xl font-extrabold tracking-[-0.03em]">
              Chưa có đêm nào khớp{" "}
              <span className="font-serif font-medium text-emphasis italic">bộ lọc này</span>
            </p>
            <p className="m-0">Thử bỏ bớt bộ lọc hoặc tìm bằng từ khóa khác.</p>
            {hasActiveFilters(filters) ? (
              <Button
                type="button"
                variant="secondary"
                onClick={() => setSearchParams(filtersToSearch(DEFAULT_FILTERS), { replace: true })}
              >
                Xóa bộ lọc
              </Button>
            ) : null}
          </div>
        ) : null}

        {shownItems.length > 0 ? (
          <div
            data-testid="catalog-results"
            aria-busy={list.isFetching}
            className={
              shownView === "grid"
                ? "grid grid-cols-1 gap-x-8 gap-y-10 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 min-[137.5rem]:grid-cols-5"
                : "flex flex-col gap-3"
            }
          >
            {shownItems.map((card, index) =>
              shownView === "grid" ? (
                <EventTicketCard key={card.id} card={card} index={index} />
              ) : (
                <EventListRow key={card.id} card={card} />
              ),
            )}
          </div>
        ) : null}

        {paged && needMore && !isFetchNextPageError ? (
          <p className="m-0">Đang tải thêm sự kiện…</p>
        ) : null}
        {paged && isFetchNextPageError ? (
          <Alert
            action={
              <Button type="button" variant="paper" size="sm" onClick={() => void fetchNextPage()}>
                Thử lại
              </Button>
            }
          >
            Lỗi: chưa tải được trang này.
          </Alert>
        ) : null}
        {paged && (hasNextPage || items.length > PAGE_SIZES[0]) ? (
          <Pagination
            label="Phân trang sự kiện"
            page={page}
            totalPages={totalPages}
            hasNext={hasNextPage}
            busy={needMore || isPlaceholderData}
            pageSize={pageSize}
            onPageChange={goTo}
            onPageSizeChange={setPageSize}
          />
        ) : null}

        {!paged && list.hasNextPage ? (
          <div className="flex flex-col items-center gap-3">
            <Button
              type="button"
              variant="secondary"
              size="lg"
              disabled={list.isFetchingNextPage}
              onClick={() => void list.fetchNextPage()}
            >
              {list.isFetchingNextPage ? "Đang tải…" : "Xem thêm"}
            </Button>
            {list.isFetchNextPageError ? (
              <Alert>Lỗi: chưa tải được trang tiếp theo. Bấm “Xem thêm” để thử lại.</Alert>
            ) : null}
          </div>
        ) : null}
      </div>
    </>
  );
}

function SortSelect({
  value,
  onChange,
}: {
  value: ExploreSort;
  onChange: (sort: ExploreSort) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <span id="sort-label" className="text-[0.9375rem] font-semibold">
        Sắp xếp
      </span>
      <Dropdown
        labelledBy="sort-label"
        value={value}
        options={(Object.keys(SORTS) as ExploreSort[]).map((sort) => ({
          value: sort,
          label: SORTS[sort],
        }))}
        onChange={onChange}
      />
    </div>
  );
}
