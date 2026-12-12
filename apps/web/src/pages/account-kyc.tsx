import { useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { BadgeCheck, Mail } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { formatClock } from "@/lib/catalog/format";
import { useNow } from "@/lib/catalog/queries";
import {
  ID_NUMBER_RE,
  isKycDisabled,
  kycErrorMessage,
  OTP_RE,
  startGoogleLink,
  useKycChallenge,
  useKycStatus,
  useKycVerify,
} from "@/lib/auth/kyc";
import { QueryState } from "./admin/admin-layout";
import { TextField } from "./organizer/wizard/form-parts";

// Xác thực danh tính (CCCD + mã OTP qua email) và liên kết Google trên trang tài khoản. Một số sự kiện
// chỉ bán cho tài khoản đã xác thực và giới hạn số vé theo mỗi người.

export function KycPanel() {
  const status = useKycStatus();
  return (
    <Panel
      title="Xác thực danh tính"
      description="Một số sự kiện yêu cầu xác thực CCCD trước khi mua và giới hạn số vé mỗi người."
    >
      {isKycDisabled(status.error) ? (
        <Alert>Tính năng xác thực danh tính hiện chưa mở.</Alert>
      ) : (
        <QueryState query={status}>
          {(s) =>
            s.verified ? (
              <p className="m-0 inline-flex items-center gap-2 text-lg font-bold">
                <BadgeCheck aria-hidden="true" className="size-6 text-emphasis" />
                Tài khoản đã được xác thực
              </p>
            ) : (
              <KycFlow />
            )
          }
        </QueryState>
      )}
    </Panel>
  );
}

function KycFlow() {
  const challenge = useKycChallenge();
  const verify = useKycVerify();
  const now = useNow(1000);
  const [idNumber, setIdNumber] = useState("");
  const [fullName, setFullName] = useState("");
  const [code, setCode] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const sent = challenge.data;
  const left = sent ? Date.parse(sent.expires_at) - now : 0;

  const send = (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (!ID_NUMBER_RE.test(idNumber.trim())) found.idNumber = "Số CCCD gồm đúng 12 chữ số";
    if (fullName.trim().length < 2) found.fullName = "Nhập họ tên như trên CCCD";
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    challenge.mutate({ id_number: idNumber.trim(), full_name: fullName.trim() });
  };

  const confirm = (event: FormEvent) => {
    event.preventDefault();
    if (!sent) return;
    if (!OTP_RE.test(code.trim())) {
      setErrors({ code: "Mã gồm 6 chữ số" });
      return;
    }
    setErrors({});
    verify.mutate(
      { challenge_id: sent.challenge_id, code: code.trim() },
      {
        // Xác thực xong thì bỏ số CCCD khỏi bộ nhớ của form.
        onSuccess: () => {
          setIdNumber("");
          setFullName("");
        },
      },
    );
  };

  if (sent && left > 0) {
    return (
      <form noValidate onSubmit={confirm} className="flex max-w-md flex-col gap-4">
        <p className="m-0 inline-flex items-start gap-2">
          <Mail aria-hidden="true" className="mt-1 size-4 shrink-0" />
          <span>
            Đã gửi mã 6 số tới email của bạn. Mã còn hiệu lực{" "}
            <b className="tabular-nums">{formatClock(left)}</b>.
          </span>
        </p>
        <TextField
          label="Mã xác thực"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          error={errors.code}
        />
        {verify.isError ? <Alert>{kycErrorMessage(verify.error)}</Alert> : null}
        <div className="flex flex-wrap gap-3">
          <Button type="submit" disabled={verify.isPending}>
            {verify.isPending ? "Đang xác thực…" : "Xác thực"}
          </Button>
          <Button type="button" variant="ghost" onClick={() => challenge.reset()}>
            Gửi lại mã
          </Button>
        </div>
      </form>
    );
  }

  return (
    <form noValidate onSubmit={send} className="flex max-w-md flex-col gap-4">
      {sent ? <Alert tone="warning">Mã đã hết hạn. Gửi lại để nhận mã mới.</Alert> : null}
      <TextField
        label="Số CCCD"
        inputMode="numeric"
        autoComplete="off"
        maxLength={12}
        value={idNumber}
        onChange={(e) => setIdNumber(e.target.value)}
        error={errors.idNumber}
        hint="Chỉ dùng để xác thực; hệ thống lưu dạng mã hóa một chiều."
      />
      <TextField
        label="Họ và tên"
        autoComplete="name"
        maxLength={200}
        value={fullName}
        onChange={(e) => setFullName(e.target.value)}
        error={errors.fullName}
      />
      {challenge.isError ? <Alert>{kycErrorMessage(challenge.error)}</Alert> : null}
      <Button type="submit" className="self-start" disabled={challenge.isPending}>
        {challenge.isPending ? "Đang gửi mã…" : "Gửi mã xác thực qua email"}
      </Button>
    </form>
  );
}

export function GoogleLinkPanel() {
  const link = useMutation({ mutationFn: startGoogleLink });
  return (
    <Panel
      title="Đăng nhập bằng Google"
      description="Liên kết tài khoản Google để lần sau đăng nhập nhanh hơn (cho tài khoản đăng ký bằng email)."
    >
      <Button
        type="button"
        variant="outline"
        className="self-start"
        disabled={link.isPending}
        onClick={() => link.mutate()}
      >
        {link.isPending ? "Đang mở Google…" : "Liên kết tài khoản Google"}
      </Button>
      {link.isError ? <Alert>Lỗi: chưa mở được đăng nhập Google. Thử lại nhé.</Alert> : null}
    </Panel>
  );
}
