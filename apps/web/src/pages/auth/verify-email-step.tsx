import { MailCheck } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { login, resendEmailCode, verifyEmail } from "@/lib/auth/auth-api";
import { authErrorMessage } from "@/lib/auth/errors";
import type { Credentials } from "@/lib/auth/validation";
import { FormAlert } from "./form-alert";

const RESEND_COOLDOWN_SECONDS = 60;
const CODE_RE = /^[0-9]{6}$/;

/**
 * Bước nhập mã OTP gửi tới email sau khi đăng ký (hoặc khi đăng nhập tài khoản chưa xác minh).
 * Xác minh xong thì đăng nhập luôn bằng thông tin người dùng vừa nhập ở form trước.
 */
export function VerifyEmailStep({ credentials, next }: { credentials: Credentials; next: string }) {
  const navigate = useNavigate();
  const [error, setError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [cooldown, setCooldown] = useState(RESEND_COOLDOWN_SECONDS);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((value) => value - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    const code = String(new FormData(event.currentTarget).get("code") ?? "").trim();
    setFormError(null);
    setNotice(null);
    if (!CODE_RE.test(code)) {
      setError("Nhập đủ 6 chữ số.");
      return;
    }
    setError(undefined);
    setPending(true);
    try {
      await verifyEmail(credentials.email, code);
      await login(credentials);
      navigate(next, { replace: true });
    } catch (caught) {
      setFormError(authErrorMessage(caught));
    } finally {
      setPending(false);
    }
  };

  const onResend = async () => {
    if (cooldown > 0 || pending) return;
    setFormError(null);
    setNotice(null);
    try {
      await resendEmailCode(credentials.email);
      setNotice("Nếu email này đang chờ xác minh, mã mới đã được gửi.");
      setCooldown(RESEND_COOLDOWN_SECONDS);
    } catch (caught) {
      setFormError(authErrorMessage(caught));
    }
  };

  return (
    <form
      noValidate
      onSubmit={onSubmit}
      aria-busy={pending}
      className="flex flex-col gap-[1.125rem]"
    >
      <p className="text-sm text-muted-foreground">
        Chúng tôi đã gửi mã 6 số tới <strong>{credentials.email}</strong>. Nhập mã để hoàn tất đăng
        ký.
      </p>
      <Field
        label="Mã xác minh"
        name="code"
        icon={MailCheck}
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        placeholder="123456"
        error={error}
      />
      <FormAlert message={formError} />
      {notice ? <p role="status">{notice}</p> : null}
      <Button type="submit" size="lg" className="h-[3.875rem] text-lg" disabled={pending}>
        {pending ? "Đang xác minh…" : "Xác minh email →"}
      </Button>
      <Button type="button" variant="ghost" onClick={onResend} disabled={cooldown > 0 || pending}>
        {cooldown > 0 ? `Gửi lại mã sau ${cooldown}s` : "Gửi lại mã"}
      </Button>
    </form>
  );
}
