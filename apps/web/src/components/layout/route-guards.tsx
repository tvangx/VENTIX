import { Navigate, Outlet, useLocation, useSearchParams } from "react-router-dom";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { phoneVerificationEnabled, usePhoneStatus, verifyPhonePath } from "@/lib/auth/phone";
import { loginPathFor, safeNextPath } from "@/lib/auth/redirect";
import { useAuthStore } from "@/lib/http/auth-store";

export function SessionPending() {
  return (
    <div role="status" className="flex min-h-[40vh] items-center justify-center p-6 text-lg">
      Đang kiểm tra phiên đăng nhập…
    </div>
  );
}

/** Trang cần đăng nhập: chưa đăng nhập thì sang /login và quay lại đúng trang này sau đó. */
export function RequireAuth() {
  const status = useAuthStore((state) => state.status);
  const location = useLocation();
  if (status === "unknown") return <SessionPending />;
  if (status === "anonymous") {
    return <Navigate to={loginPathFor(`${location.pathname}${location.search}`)} replace />;
  }
  return <Outlet />;
}

/** Trang mua vé (đặt trong RequireAuth): chưa xác thực số điện thoại thì sang trang xác thực trước. */
export function RequirePhone() {
  const phone = usePhoneStatus();
  const location = useLocation();
  if (!phoneVerificationEnabled()) return <Outlet />;
  if (phone.data?.verified) return <Outlet />;
  if (phone.data) {
    return <Navigate to={verifyPhonePath(`${location.pathname}${location.search}`)} replace />;
  }
  if (phone.isPending) return <SessionPending />;
  return (
    <div className="mx-auto max-w-page px-4 py-12 md:px-8 xl:px-16">
      <Alert
        action={
          <Button type="button" variant="paper" size="sm" onClick={() => void phone.refetch()}>
            Thử lại
          </Button>
        }
      >
        Lỗi: chưa kiểm tra được trạng thái xác thực tài khoản.
      </Alert>
    </div>
  );
}

/** Trang đăng nhập/đăng ký: đã đăng nhập thì đi thẳng tới trang `next`. */
export function GuestOnly() {
  const status = useAuthStore((state) => state.status);
  const [params] = useSearchParams();
  if (status === "authenticated") {
    return <Navigate to={safeNextPath(params.get("next"))} replace />;
  }
  return <Outlet />;
}
