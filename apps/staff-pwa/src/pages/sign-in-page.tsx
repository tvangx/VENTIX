import { useMutation } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { ApiError, login } from "../lib/api";
import { Vault } from "../lib/vault";
import { ErrorText, Screen, Title } from "./layout";
import { PinField } from "./pin-field";

export function SignInPage({ onSignIn }: { onSignIn: (vault: Vault) => void }) {
  return (
    <Screen>
      <Title accent="vé">Soát</Title>
      <SignInForm newPin onSignIn={async (pin) => onSignIn(await Vault.create(pin))} />
    </Screen>
  );
}

/** `newPin`: đặt PIN cho máy này. Đăng nhập lại giữa ca thì giữ PIN cũ. */
export function SignInForm({
  newPin = false,
  onSignIn,
}: {
  newPin?: boolean;
  onSignIn: (pin: string) => unknown;
}) {
  const signIn = useMutation({
    mutationFn: async (form: FormData) => {
      await login(String(form.get("email")), String(form.get("password")));
      await onSignIn(String(form.get("pin")));
    },
  });
  const rejected = signIn.error instanceof ApiError && signIn.error.status === 401;
  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        signIn.mutate(new FormData(event.currentTarget));
      }}
    >
      <Field label="Email" name="email" type="email" autoComplete="username" required />
      <Field
        label="Mật khẩu"
        name="password"
        type="password"
        autoComplete="current-password"
        error={rejected ? "Email hoặc mật khẩu không đúng." : undefined}
        required
      />
      {newPin ? (
        <PinField label="Đặt mã PIN" hint="6 chữ số, dùng để mở app khi không có mạng." />
      ) : null}
      {rejected ? null : <ErrorText error={signIn.error} />}
      <Button type="submit" size="lg" disabled={signIn.isPending}>
        Đăng nhập
      </Button>
    </form>
  );
}
