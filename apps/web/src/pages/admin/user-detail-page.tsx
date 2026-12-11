import { useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { ChevronLeft, Lock, LockOpen } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Badge, InfoGrid, Panel } from "@/components/ui/panel";
import { toProblem } from "@/lib/api";
import { useMe } from "@/lib/auth/auth-api";
import {
  ROLE_LABELS,
  rolesOfUser,
  useAdminUser,
  useSetUserLock,
  type AdminUserDetail,
} from "@/lib/admin-users";
import { formatDateTime } from "@/lib/catalog/format";
import { TextAreaField } from "../organizer/wizard/form-parts";
import { AdminPage, QueryState } from "./admin-layout";
import { StatusBadge } from "./users-page";

const APPLICATION_LABELS: Record<string, string> = {
  PENDING: "Chờ duyệt",
  APPROVED: "Đã duyệt",
  REJECTED: "Bị từ chối",
};

const KYC_LABELS: Record<AdminUserDetail["kyc_status"], string> = {
  NONE: "Chưa xác minh",
  PENDING: "Đang chờ xác minh",
  VERIFIED: "Đã xác minh",
  REJECTED: "Bị từ chối",
};

export function AdminUserDetailPage() {
  const { id = "" } = useParams();
  const user = useAdminUser(id);
  return (
    <AdminPage title="Tài khoản" emphasis="người dùng">
      <Link
        to="/admin/users"
        className="inline-flex w-fit items-center gap-1 rounded-full text-[0.9375rem] font-bold text-link no-underline outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/60"
      >
        <ChevronLeft aria-hidden="true" className="size-4" />
        Danh sách người dùng
      </Link>
      <QueryState query={user}>
        {(data) => <UserDetail key={data.version} user={data} />}
      </QueryState>
    </AdminPage>
  );
}

function UserDetail({ user }: { user: AdminUserDetail }) {
  const me = useMe();
  const isSelf = me.data?.id === user.id;
  return (
    <>
      <Panel
        title={<span className="break-all">{user.email}</span>}
        actions={<StatusBadge status={user.status} />}
      >
        <InfoGrid
          columns={3}
          items={[
            [
              "Vai trò",
              <span className="flex flex-wrap gap-1.5">
                {rolesOfUser(user).map((role) => (
                  <Badge key={role} tone={role === "ADMIN" ? "strong" : "neutral"}>
                    {ROLE_LABELS[role]}
                  </Badge>
                ))}
              </span>,
            ],
            [
              "Đăng nhập bằng",
              user.providers.map((p) => (p === "google" ? "Google" : "Email")).join(", "),
            ],
            ["Xác minh danh tính", KYC_LABELS[user.kyc_status]],
            ["Ngày tạo", formatDateTime(user.created_at)],
            [
              "Đăng nhập gần nhất",
              user.last_login_at ? formatDateTime(user.last_login_at) : "Chưa đăng nhập",
            ],
            ["Phiên đang mở", user.active_sessions.toLocaleString("vi-VN")],
          ]}
        />
        {user.status === "LOCKED" && (user.lock_reason || user.locked_at) ? (
          <Alert tone="info" title="Tài khoản đang bị khóa">
            {user.locked_at ? `Từ ${formatDateTime(user.locked_at)}. ` : ""}
            {user.lock_reason ? `Lý do: ${user.lock_reason}` : ""}
          </Alert>
        ) : null}
        {user.organizer_applications.length > 0 ? (
          <div className="flex flex-col gap-2">
            <b className="text-sm tracking-[0.06em] text-muted-foreground uppercase">
              Hồ sơ ban tổ chức
            </b>
            <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
              {user.organizer_applications.map((app) => (
                <li key={app.id} className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{app.company_name}</span>
                  <Badge tone={app.status === "APPROVED" ? "positive" : "muted"}>
                    {APPLICATION_LABELS[app.status] ?? app.status}
                  </Badge>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </Panel>
      <LockPanel user={user} isSelf={isSelf} />
    </>
  );
}

const LOCK_ERRORS: Record<string, string> = {
  CANNOT_LOCK_SELF: "Không thể tự khóa tài khoản của mình.",
  LAST_ADMIN: "Không thể khóa Admin cuối cùng của hệ thống.",
  USER_NOT_FOUND: "Không tìm thấy tài khoản này, có thể đã bị xóa.",
  USER_VERSION_CONFLICT: "Tài khoản vừa được Admin khác thay đổi. Dữ liệu đã được tải lại.",
};

function LockPanel({ user, isSelf }: { user: AdminUserDetail; isSelf: boolean }) {
  const setLock = useSetUserLock();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  const lock = user.status === "ACTIVE";

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = reason.trim();
    if (!trimmed) {
      setError("Nhập lý do");
      return;
    }
    setError(undefined);
    setLock.mutate({ id: user.id, lock, reason: trimmed, version: user.version });
  };

  const code = toProblem(setLock.error)?.code ?? "";
  return (
    <Panel
      title={lock ? "Khóa tài khoản" : "Mở khóa tài khoản"}
      description={
        lock
          ? "Người dùng bị đăng xuất khỏi mọi thiết bị và không đăng nhập lại được cho tới khi mở khóa. Vé và đơn đã mua vẫn giữ nguyên."
          : "Người dùng đăng nhập lại được như bình thường."
      }
    >
      {isSelf && lock ? (
        <Alert tone="info">Đây là tài khoản của bạn, không thể tự khóa.</Alert>
      ) : (
        <form noValidate onSubmit={submit} className="flex max-w-xl flex-col gap-4">
          <TextAreaField
            label="Lý do"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            maxLength={255}
            rows={3}
            error={error}
            hint="Lý do được ghi vào nhật ký quản trị."
          />
          {setLock.isError ? (
            <Alert>{LOCK_ERRORS[code] ?? "Lỗi: chưa thực hiện được. Thử lại nhé."}</Alert>
          ) : null}
          <Button
            type="submit"
            variant={lock ? "destructive" : "default"}
            className="self-start"
            disabled={setLock.isPending}
          >
            {lock ? <Lock aria-hidden="true" /> : <LockOpen aria-hidden="true" />}
            {setLock.isPending ? "Đang lưu…" : lock ? "Khóa tài khoản" : "Mở khóa tài khoản"}
          </Button>
        </form>
      )}
    </Panel>
  );
}
