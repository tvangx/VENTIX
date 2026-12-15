import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { LockKeyhole, Mail } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { ApiError, login } from "../lib/api";
import { Vault } from "../lib/vault";
import { Wordmark } from "@/components/brand/logo";
import { StageBeams } from "@/components/brand/stage-beams";
import { ThemeToggle } from "@/components/theme/theme-toggle";
import { ErrorText } from "./layout";
import { PIN_LENGTH, PinPad } from "./pin-pad";

/** Cùng ngôn ngữ với trang đăng nhập apps/web: nền sân khấu, chùm đèn, form trên thẻ vé. */
export function SignInPage({ onSignIn }: { onSignIn: (vault: Vault) => void }) {
  return (
    <main className="relative min-h-dvh overflow-hidden bg-stage text-stage-foreground">
      <StageBeams />
      <div className="relative mx-auto flex min-h-dvh w-full max-w-md flex-col gap-6 px-4 pt-5 pb-10">
        <div className="flex items-center justify-between gap-4">
          <Wordmark />
          <ThemeToggle />
        </div>
        <section className="flex flex-col gap-3">
          <h1 className="m-0 mt-4 text-[56px] leading-[0.86] font-extrabold tracking-[-0.06em]">
            Soát
            <br />
            <span className="font-serif font-medium text-stage-emphasis italic">vé</span>
          </h1>
          <p className="m-0 max-w-[32ch] text-lg leading-snug">
            Dành cho nhân viên cổng và quầy merch. Đăng nhập một lần, sau đó mở app bằng mã PIN kể
            cả khi mất mạng.
          </p>
        </section>
        <div className="rotate-1 bg-card text-card-foreground outline-2 outline-card-foreground dark:outline-0">
          <div className="px-[18px] pt-6 pb-6">
            <SignInForm newPin onSignIn={async (pin) => onSignIn(await Vault.create(pin))} />
          </div>
        </div>
      </div>
    </main>
  );
}

type PinStep = { step: "credentials" } | { step: "pin" } | { step: "confirm"; first: string };

/**
 * `newPin`: lần đầu trên máy này, đăng nhập xong thì đặt PIN (nhập 2 lần như điện thoại).
 * Đăng nhập lại giữa ca thì giữ PIN cũ.
 */
export function SignInForm({
  newPin = false,
  onSignIn,
}: {
  newPin?: boolean;
  onSignIn: (pin: string) => unknown;
}) {
  const [stage, setStage] = useState<PinStep>({ step: "credentials" });
  const [pin, setPin] = useState("");
  const [mismatch, setMismatch] = useState(false);
  const signIn = useMutation({
    mutationFn: (form: FormData) => login(String(form.get("email")), String(form.get("password"))),
    onSuccess: () => {
      if (newPin) setStage({ step: "pin" });
      else void onSignIn("");
    },
  });
  const finish = useMutation({ mutationFn: async (value: string) => onSignIn(value) });
  const rejected = signIn.error instanceof ApiError && signIn.error.status === 401;

  if (stage.step !== "credentials") {
    const confirming = stage.step === "confirm";
    return (
      <div className="flex flex-col gap-4">
        <PinPad
          label={confirming ? "Nhập lại mã PIN" : "Đặt mã PIN cho máy này"}
          hint={
            finish.isPending
              ? "Đang mở app…"
              : confirming
                ? "Nhập lại đúng 6 số vừa đặt."
                : "6 chữ số, dùng để mở app kể cả khi mất mạng."
          }
          error={mismatch ? "Hai lần nhập không khớp. Hãy đặt lại." : undefined}
          value={pin}
          disabled={finish.isPending}
          onChange={(next) => {
            if (next.length > 0) setMismatch(false);
            setPin(next);
            if (next.length < PIN_LENGTH) return;
            if (!confirming) {
              setStage({ step: "confirm", first: next });
              setPin("");
            } else if (next === stage.first) {
              finish.mutate(next);
            } else {
              setMismatch(true);
              setStage({ step: "pin" });
              setPin("");
            }
          }}
        />
        <ErrorText error={finish.error} />
      </div>
    );
  }

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        signIn.mutate(new FormData(event.currentTarget));
      }}
    >
      <Field
        label="Email"
        name="email"
        type="email"
        icon={Mail}
        placeholder="ten@congty.vn"
        autoComplete="username"
        required
      />
      <Field
        label="Mật khẩu"
        name="password"
        type="password"
        icon={LockKeyhole}
        autoComplete="current-password"
        error={rejected ? "Email hoặc mật khẩu không đúng." : undefined}
        required
      />
      {rejected ? null : <ErrorText error={signIn.error} />}
      <Button type="submit" size="lg" disabled={signIn.isPending}>
        {signIn.isPending ? "Đang đăng nhập…" : newPin ? "Tiếp tục" : "Đăng nhập"}
      </Button>
    </form>
  );
}
