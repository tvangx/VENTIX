import { useState, type ReactNode } from "react";
import { PAGE_SIZES, Pagination, type PageSize } from "./pagination";

/**
 * Phân trang cho danh sách đã tải đủ về máy (API cursor thì dùng `usePages` + `Pager`). Đổi bộ lọc
 * (`resetKey`) hoặc số dòng thì về trang 1; danh sách ngắn hơn một trang nhỏ nhất thì không hiện thanh.
 */
export function PagedList<T>({
  items,
  label,
  resetKey = "",
  defaultSize = 10,
  children,
}: {
  items: readonly T[];
  /** Tên danh sách, ví dụ "nhân viên" (đọc là "Phân trang nhân viên"). */
  label: string;
  resetKey?: string;
  defaultSize?: PageSize;
  children: (visible: T[]) => ReactNode;
}) {
  const [size, setSize] = useState<PageSize>(defaultSize);
  const key = `${resetKey}|${size}`;
  const [state, setState] = useState({ key, page: 1 });
  const totalPages = Math.max(1, Math.ceil(items.length / size));
  // Danh sách ngắn lại (vừa xóa dòng cuối của trang cuối) thì lùi về trang còn dữ liệu.
  const page = state.key === key ? Math.min(state.page, totalPages) : 1;
  return (
    <>
      {children(items.slice((page - 1) * size, page * size))}
      {items.length > PAGE_SIZES[0] ? (
        <Pagination
          label={`Phân trang ${label}`}
          page={page}
          totalPages={totalPages}
          pageSize={size}
          onPageChange={(next) => setState({ key, page: next })}
          onPageSizeChange={setSize}
          className="w-full"
        />
      ) : null}
    </>
  );
}
