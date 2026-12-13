import { Alert } from "@/components/ui/alert";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { useMe } from "@/lib/auth/auth-api";
import { authErrorMessage } from "@/lib/auth/errors";
import { phoneVerificationEnabled, usePhoneStatus, verifyPhonePath } from "@/lib/auth/phone";
import { Panel } from "@/components/ui/panel";
import { KycPanel } from "./account-kyc";
import { QueryState } from "./admin/admin-layout";

const ROLE_LABELS: Record<string, string> = {
  USER: "Khách hàng",
  ORGANIZER: "Ban tổ chức",
  STAFF: "Nhân viên soát vé",
  ADMIN: "Quản trị",
};

/** Trang cần đăng nhập: thông tin tài khoản từ /v1/auth/me. */
export function AccountPage() {
  const me = useMe();
  return (
    <section className="mx-auto flex max-w-page flex-col gap-6 px-4 py-12 md:px-8 md:py-20 xl:px-16">
      <h1 className="m-0 text-4xl leading-[0.9] font-extrabold tracking-[-0.04em] md:text-5xl">
        Tài khoản <span className="font-serif font-medium text-emphasis italic">của bạn</span>
      </h1>
      {me.isPending ? <p role="status">Đang tải…</p> : null}
      {me.isError ? (
        <div className="flex flex-col items-start gap-4">
          <Alert>{authErrorMessage(me.error)}</Alert>
          <Button type="button" onClick={() => void me.refetch()}>
            Thử lại
          </Button>
        </div>
      ) : null}
      {me.data ? (
        <dl className="m-0 grid max-w-xl grid-cols-[max-content_minmax(0,1fr)] gap-x-6 gap-y-3 text-lg">
          <dt className="font-semibold">Email</dt>
          <dd className="m-0 break-words">{me.data.email}</dd>
          <dt className="font-semibold">Vai trò</dt>
          <dd className="m-0">
            {me.data.roles.map((role) => ROLE_LABELS[role] ?? role).join(", ")}
          </dd>
          <dt className="font-semibold">Ban tổ chức</dt>
          <dd className="m-0">
            {me.data.memberships.length === 0
              ? "Chưa tham gia"
              : `${me.data.memberships.length} ban tổ chức`}
          </dd>
        </dl>
      ) : null}
      {me.data ? (
        <div className="flex flex-wrap gap-3">
          <Button asChild size="lg">
            <Link to="/organizer/events">
              {me.data.memberships.some((m) => m.role === "ORGANIZER")
                ? "Vào hậu trường ban tổ chức"
                : "Đăng ký ban tổ chức"}
            </Link>
          </Button>
          <Button asChild size="lg" variant="outline">
            <Link to="/account/payouts">Tiền bán vé resale</Link>
          </Button>
          {me.data.roles.includes("ADMIN") ? (
            <Button asChild size="lg" variant="outline">
              <Link to="/admin">Vào trang quản trị</Link>
            </Button>
          ) : null}
        </div>
      ) : null}
      {me.data ? (
        <div className="grid gap-6 lg:grid-cols-2">
          {phoneVerificationEnabled() ? <PhonePanel /> : null}
          <KycPanel />
        </div>
      ) : null}
    </section>
  );
}

function PhonePanel() {
  const phone = usePhoneStatus();
  return (
    <Panel title="Số điện thoại" description="Xác thực một lần duy nhất trước khi mua vé.">
      <QueryState query={phone}>
        {(status) =>
          status.verified ? (
            <p className="m-0 text-lg font-bold">Đã xác thực số {status.phone_masked}</p>
          ) : (
            <Button asChild className="self-start">
              <Link to={verifyPhonePath("/account")}>Xác thực số điện thoại</Link>
            </Button>
          )
        }
      </QueryState>
    </Panel>
  );
}
