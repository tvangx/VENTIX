import { useEffect, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ChevronRight, Search } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Badge, EmptyState } from "@/components/ui/panel";
import { DEFAULT_PAGE_SIZE, Pagination, type PageSize } from "@/components/ui/pagination";
import {
  ROLE_LABELS,
  STATUS_LABELS,
  USER_ROLES,
  USER_STATUSES,
  rolesOfUser,
  useAdminUsers,
  type AdminUser,
  type UserFilters,
  type UserRole,
  type UserStatus,
} from "@/lib/admin-users";
import { formatDate } from "@/lib/catalog/format";
import { useDebounced } from "@/lib/catalog/suggestions";
import { AdminPage } from "./admin-layout";

// Danh sách người dùng hệ thống: tìm theo email, lọc theo vai trò và trạng thái, phân trang cursor
// (10/20/50 dòng, trước/sau; API không trả tổng số nên không có số trang). Bộ lọc nằm trên URL để chia
// sẻ và giữ khi tải lại.

function isRole(value: string | null): value is UserRole {
  return value !== null && (USER_ROLES as readonly string[]).includes(value);
}
function isStatus(value: string | null): value is UserStatus {
  return value !== null && (USER_STATUSES as readonly string[]).includes(value);
}

export function AdminUsersPage() {
  const [params, setParams] = useSearchParams();
  const roleParam = params.get("role");
  const statusParam = params.get("status");
  const filters: UserFilters = {
    q: params.get("q") ?? "",
    role: isRole(roleParam) ? roleParam : "",
    status: isStatus(statusParam) ? statusParam : "",
  };
  const [text, setText] = useState(filters.q);
  const update = (key: keyof UserFilters, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  // Gõ xong 300ms mới tìm để không gọi server theo từng phím. Đồng bộ lên URL trong effect (chạy với
  // params mới nhất) để không ghi đè bộ lọc khác vừa đổi trong lúc chờ.
  const debounced = useDebounced(text.trim(), 300);
  useEffect(() => {
    if (debounced === (params.get("q") ?? "")) return;
    const next = new URLSearchParams(params);
    if (debounced) next.set("q", debounced);
    else next.delete("q");
    setParams(next, { replace: true });
  }, [debounced, params, setParams]);

  // Cursor của từng trang đã đi qua (trang 1 không có cursor); đổi bộ lọc hoặc số dòng thì về trang 1.
  const [pageSize, setPageSize] = useState<PageSize>(DEFAULT_PAGE_SIZE);
  const pagingKey = `${filters.q}|${filters.role}|${filters.status}|${pageSize}`;
  const [paging, setPaging] = useState({
    key: pagingKey,
    cursors: [undefined] as (string | undefined)[],
  });
  const cursors = paging.key === pagingKey ? paging.cursors : [undefined];
  const page = cursors.length;

  const users = useAdminUsers(filters, { limit: pageSize, cursor: cursors.at(-1) });
  const rows = users.data?.data ?? [];
  const nextCursor = users.data?.next_cursor ?? null;
  const goTo = (target: number) => {
    if (target < page) setPaging({ key: pagingKey, cursors: cursors.slice(0, target) });
    else if (target === page + 1 && nextCursor)
      setPaging({ key: pagingKey, cursors: [...cursors, nextCursor] });
  };

  return (
    <AdminPage title="Người" emphasis="dùng">
      <div
        role="group"
        aria-label="Bộ lọc người dùng"
        className="flex flex-col gap-3 lg:flex-row lg:items-end"
      >
        <label className="relative block w-full lg:max-w-md">
          <span className="sr-only">Tìm theo email</span>
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <input
            type="search"
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder="Tìm theo email"
            maxLength={254}
            className="h-11 w-full rounded-full border-2 border-foreground/15 bg-card pr-4 pl-10 text-base outline-none transition-colors hover:border-emphasis focus-visible:border-emphasis focus-visible:ring-4 focus-visible:ring-ring/40"
          />
        </label>
        <FilterSelect
          label="Vai trò"
          value={filters.role}
          onChange={(value) => update("role", value)}
          options={USER_ROLES.map((role) => [role, ROLE_LABELS[role]])}
          all="Mọi vai trò"
        />
        <FilterSelect
          label="Trạng thái"
          value={filters.status}
          onChange={(value) => update("status", value)}
          options={USER_STATUSES.map((status) => [status, STATUS_LABELS[status]])}
          all="Mọi trạng thái"
        />
      </div>

      {users.isError ? (
        <Alert action={<Button onClick={() => void users.refetch()}>Thử lại</Button>}>
          Lỗi: chưa tải được danh sách người dùng.
        </Alert>
      ) : users.isPending ? (
        <p role="status" className="m-0">
          Đang tải…
        </p>
      ) : rows.length === 0 && page === 1 ? (
        <EmptyState>Không có người dùng nào khớp bộ lọc.</EmptyState>
      ) : (
        <>
          <ul
            aria-label="Người dùng"
            className="m-0 flex list-none flex-col divide-y divide-foreground/10 overflow-hidden rounded-[1.125rem] border border-foreground/12 bg-card p-0 text-card-foreground"
          >
            {rows.map((user) => (
              <li key={user.id}>
                <UserRow user={user} />
              </li>
            ))}
          </ul>
          <Pagination
            label="Phân trang người dùng"
            page={page}
            hasNext={nextCursor !== null}
            busy={users.isPlaceholderData}
            pageSize={pageSize}
            onPageChange={goTo}
            onPageSizeChange={setPageSize}
          />
        </>
      )}
    </AdminPage>
  );
}

function UserRow({ user }: { user: AdminUser }) {
  return (
    <Link
      to={`/admin/users/${user.id}`}
      className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-4 py-3.5 text-foreground no-underline outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/60 focus-visible:ring-inset lg:grid-cols-[minmax(0,2fr)_minmax(0,2fr)_9rem_10rem_auto]"
    >
      <span className="flex min-w-0 flex-col">
        <b className="truncate">{user.email}</b>
        <span className="text-sm text-muted-foreground">
          Tạo {formatDate(user.created_at)}
          {user.providers.includes("google") ? " · Google" : ""}
        </span>
      </span>
      <ChevronRight aria-hidden="true" className="size-5 text-muted-foreground lg:order-last" />
      <span className="col-span-2 flex flex-wrap gap-1.5 lg:col-span-1">
        {rolesOfUser(user).map((role) => (
          <Badge key={role} tone={role === "ADMIN" ? "strong" : "neutral"}>
            {ROLE_LABELS[role]}
          </Badge>
        ))}
      </span>
      <span className="col-span-2 lg:col-span-1">
        <StatusBadge status={user.status} />
      </span>
      <span className="col-span-2 text-sm text-muted-foreground lg:col-span-1">
        {user.last_login_at ? `Đăng nhập ${formatDate(user.last_login_at)}` : "Chưa đăng nhập"}
      </span>
    </Link>
  );
}

export function StatusBadge({ status }: { status: UserStatus }) {
  return status === "LOCKED" ? (
    <span className="inline-flex h-7 items-center gap-1.5 rounded-full bg-destructive-soft px-3 text-[0.8125rem] font-bold text-destructive">
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      {STATUS_LABELS.LOCKED}
    </span>
  ) : (
    <Badge tone="positive">{STATUS_LABELS.ACTIVE}</Badge>
  );
}

function FilterSelect({
  label,
  value,
  onChange,
  options,
  all,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly (readonly [string, string])[];
  all: string;
}): ReactNode {
  return (
    <label className="flex flex-col gap-1.5 text-sm font-semibold">
      {label}
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-11 w-full rounded-full lg:w-auto lg:min-w-[11rem] border-2 border-foreground/15 bg-card px-4 text-base font-semibold outline-none hover:border-emphasis focus-visible:border-emphasis focus-visible:ring-4 focus-visible:ring-ring/40"
      >
        <option value="">{all}</option>
        {options.map(([key, text]) => (
          <option key={key} value={key}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}
