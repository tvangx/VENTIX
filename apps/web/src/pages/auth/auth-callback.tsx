import { Alert } from "@/components/ui/alert";
import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { authCodeMessage } from "@/lib/auth/errors";
import { takeRememberedNext } from "@/lib/auth/redirect";
import { restoreSession } from "@/lib/auth/session";
import { useAuthStore } from "@/lib/http/auth-store";

/**
 * Identity đặt refresh cookie rồi đưa về /auth/callback?provider=google (không có token trên URL).
 * Trang này chỉ cần đổi cookie lấy access token (chung luồng khôi phục phiên, single-flight)
 * rồi quay về trang người dùng đang xem trước khi đi Google.
 */
export function AuthCallbackPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  // Identity báo lỗi (ví dụ USER_LOCKED) bằng `?error=<CODE>` và không đặt cookie phiên.
  const errorCode = params.get("error");
  const status = useAuthStore((state) => state.status);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (errorCode) return;
    let active = true;
    void restoreSession().then(() => {
      if (!active) return;
      if (useAuthStore.getState().status === "authenticated") {
        navigate(takeRememberedNext(), { replace: true });
      } else {
        setFailed(true);
      }
    });
    return () => {
      active = false;
    };
  }, [navigate, errorCode]);

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-5 bg-stage p-6 text-center text-stage-foreground">
      {errorCode || failed || status === "anonymous" ? (
        <>
          <h1 className="m-0 text-3xl font-extrabold tracking-tight">Chưa đăng nhập được</h1>
          <Alert className="max-w-[40ch]">
            {(errorCode && authCodeMessage(errorCode)) ??
              "Phiên đăng nhập Google không hoàn tất hoặc đã hết hạn. Hãy thử lại."}
          </Alert>
          <Button asChild variant="paper">
            <Link to="/login">Về trang đăng nhập</Link>
          </Button>
        </>
      ) : (
        <p role="status" className="m-0 text-lg">
          Đang hoàn tất đăng nhập…
        </p>
      )}
    </main>
  );
}
