import { useEffect, useRef, useState, type FormEvent } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { BadgeCheck, MessageSquareText, Smartphone } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/form-fields";
import { Badge, Panel } from "@/components/ui/panel";
import {
  normalizePhone,
  OTP_RE,
  phoneErrorMessage,
  usePhoneChallenge,
  usePhoneStatus,
  usePhoneVerify,
  VERIFY_PHONE_PARAM,
} from "@/lib/auth/phone";
import { safeNextPath } from "@/lib/auth/redirect";
import { formatClock } from "@/lib/catalog/format";
import { useNow } from "@/lib/catalog/queries";
import { cn } from "@/lib/utils";
import { QueryState } from "./admin/admin-layout";

// Xác thực số điện thoại ngay trên trang tài khoản (một lần cho mỗi tài khoản, cần trước khi mua vé).
// Chưa xác thực thì khung nổi bật kèm lời nhắc (nhấp nháy khi bị chặn lúc mua vé); bấm nút mới hiện form. Trang mua vé chuyển tới
// `/account?verify=phone&next=...`: form mở sẵn và xác thực xong thì quay lại trang đang mua dở.

export const PHONE_PANEL_ID = "xac-thuc-so-dien-thoai";

export function PhonePanel() {
  const phone = usePhoneStatus();
  const [params] = useSearchParams();
  const requested = params.get(VERIFY_PHONE_PARAM) === "phone";
  const next = params.has("next") ? safeNextPath(params.get("next")) : null;
  const needs = phone.data?.verified === false;
  const ref = useRef<HTMLDivElement>(null);

  // Được chuyển tới từ trang mua vé: cuộn tới khung xác thực.
  useEffect(() => {
    if (requested && needs) ref.current?.scrollIntoView?.({ block: "center" });
  }, [requested, needs]);

  return (
    <div ref={ref} id={PHONE_PANEL_ID} className="scroll-mt-24">
      <Panel
        title="Số điện thoại"
        description="Xác thực một lần duy nhất trước khi mua vé. Mỗi số chỉ dùng cho một tài khoản."
        className={cn(
          needs && "border-2 border-emphasis",
          // Bị chặn khi mua vé rồi chuyển tới đây: khung nhấp nháy để người dùng thấy ngay.
          needs && (requested ? "attention-pulse" : "ring-4 ring-emphasis/25"),
        )}
        actions={needs ? <Badge tone="strong">Chưa xác thực</Badge> : null}
      >
        <QueryState query={phone}>
          {(status) =>
            status.verified ? (
              <p className="m-0 inline-flex items-center gap-2 text-lg font-bold">
                <BadgeCheck aria-hidden="true" className="size-6 text-emphasis" />
                Đã xác thực số {status.phone_masked}
              </p>
            ) : (
              <Unverified initiallyOpen={requested} next={next} />
            )
          }
        </QueryState>
      </Panel>
    </div>
  );
}

function Unverified({ initiallyOpen, next }: { initiallyOpen: boolean; next: string | null }) {
  const [open, setOpen] = useState(initiallyOpen);
  if (!open) {
    return (
      <div className="flex flex-col items-start gap-4">
        <p className="m-0 font-semibold">
          Tài khoản chưa xác thực số điện thoại nên chưa mua được vé.
        </p>
        <Button type="button" size="lg" onClick={() => setOpen(true)}>
          <Smartphone aria-hidden="true" />
          Xác thực số điện thoại
        </Button>
      </div>
    );
  }
  return <PhoneForm next={next} onCancel={() => setOpen(false)} />;
}

function PhoneForm({ next, onCancel }: { next: string | null; onCancel: () => void }) {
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
      // Đến từ trang mua vé thì quay lại đó; không thì ở lại và khung chuyển sang "Đã xác thực".
      { onSuccess: () => (next ? navigate(next, { replace: true }) : undefined) },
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
      {sent ? <Alert tone="info">Mã đã hết hạn. Gửi lại để nhận mã mới.</Alert> : null}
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
      <div className="flex flex-wrap gap-3">
        <Button type="submit" size="lg" disabled={challenge.isPending}>
          {challenge.isPending ? "Đang kiểm tra…" : "Gửi mã xác thực"}
        </Button>
        <Button type="button" variant="ghost" size="lg" onClick={onCancel}>
          Để sau
        </Button>
      </div>
    </form>
  );
}
