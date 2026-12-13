import { useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { BadgeCheck, MessageSquareText } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/form-fields";
import { OTP_RE } from "@/lib/auth/kyc";
import {
  normalizePhone,
  phoneErrorMessage,
  phoneVerificationEnabled,
  usePhoneChallenge,
  usePhoneStatus,
  usePhoneVerify,
} from "@/lib/auth/phone";
import { safeNextPath } from "@/lib/auth/redirect";
import { formatClock } from "@/lib/catalog/format";
import { useNow } from "@/lib/catalog/queries";
import { QueryState } from "./admin/admin-layout";

/** Xác thực số điện thoại (một lần duy nhất) trước khi mua vé; xong thì quay lại trang đang mua dở. */
export function VerifyPhonePage() {
  const [params] = useSearchParams();
  const next = safeNextPath(params.get("next"));
  const status = usePhoneStatus();
  if (!phoneVerificationEnabled()) return <Navigate to={next} replace />;
  return (
    <section className="mx-auto flex max-w-page flex-col gap-6 px-4 py-12 md:px-8 md:py-20 xl:px-16">
      <h1 className="m-0 text-4xl leading-[0.9] font-extrabold tracking-[-0.04em] md:text-5xl">
        Xác thực <span className="font-serif font-medium text-emphasis italic">số điện thoại</span>
      </h1>
      <p className="m-0 max-w-[56ch] text-lg">
        Cần xác thực trước khi mua vé. Bạn chỉ phải làm một lần cho tài khoản này.
      </p>
      <QueryState query={status}>
        {(phone) =>
          phone.verified ? (
            <div className="flex flex-col items-start gap-5">
              <p className="m-0 inline-flex items-center gap-2 text-lg font-bold">
                <BadgeCheck aria-hidden="true" className="size-6 text-emphasis" />
                Đã xác thực số {phone.phone_masked}
              </p>
              <Button asChild size="lg">
                <Link to={next}>{next === "/" ? "Về trang chủ" : "Tiếp tục mua vé"}</Link>
              </Button>
            </div>
          ) : (
            <PhoneFlow next={next} />
          )
        }
      </QueryState>
    </section>
  );
}

function PhoneFlow({ next }: { next: string }) {
  const navigate = useNavigate();
  const challenge = usePhoneChallenge();
  const verify = usePhoneVerify();
  const now = useNow(1000);
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string>();
  const sent = challenge.data;
  const left = sent ? Date.parse(sent.expires_at) - now : 0;

  const send = (event: FormEvent) => {
    event.preventDefault();
    const number = normalizePhone(phone);
    setError(number ? undefined : "Nhập số di động Việt Nam, ví dụ 0901234567");
    if (!number) return;
    verify.reset();
    setCode("");
    challenge.mutate(number);
  };

  const confirm = (event: FormEvent) => {
    event.preventDefault();
    if (!sent) return;
    const valid = OTP_RE.test(code.trim());
    setError(valid ? undefined : "Mã gồm 6 chữ số");
    if (!valid) return;
    verify.mutate(
      { challenge_id: sent.challenge_id, code: code.trim() },
      { onSuccess: () => navigate(next, { replace: true }) },
    );
  };

  if (sent && left > 0) {
    return (
      <form noValidate onSubmit={confirm} className="flex max-w-md flex-col gap-4">
        <p className="m-0 inline-flex items-start gap-2">
          <MessageSquareText aria-hidden="true" className="mt-1 size-4 shrink-0" />
          <span>
            Đã gửi mã 6 số tới {phone}. Mã còn hiệu lực{" "}
            <b className="tabular-nums">{formatClock(left)}</b>.
          </span>
        </p>
        <TextField
          label="Mã xác thực"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          required
          value={code}
          onChange={(e) => setCode(e.target.value)}
          error={error}
        />
        {verify.isError ? <Alert>{phoneErrorMessage(verify.error)}</Alert> : null}
        <div className="flex flex-wrap gap-3">
          <Button type="submit" disabled={verify.isPending}>
            {verify.isPending ? "Đang xác thực…" : "Xác thực"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setError(undefined);
              challenge.reset();
            }}
          >
            Đổi số hoặc gửi lại mã
          </Button>
        </div>
      </form>
    );
  }

  return (
    <form noValidate onSubmit={send} className="flex max-w-md flex-col gap-4">
      {sent ? <Alert tone="warning">Mã đã hết hạn. Gửi lại để nhận mã mới.</Alert> : null}
      <TextField
        label="Số điện thoại"
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        maxLength={20}
        placeholder="0901234567"
        required
        value={phone}
        onChange={(e) => setPhone(e.target.value)}
        error={error}
        hint="Mỗi số chỉ dùng cho một tài khoản."
      />
      {challenge.isError ? <Alert>{phoneErrorMessage(challenge.error)}</Alert> : null}
      <Button type="submit" size="lg" className="self-start" disabled={challenge.isPending}>
        {challenge.isPending ? "Đang gửi mã…" : "Gửi mã xác thực"}
      </Button>
    </form>
  );
}
