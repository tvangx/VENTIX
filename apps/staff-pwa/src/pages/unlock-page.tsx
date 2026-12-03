import { useMutation } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Vault, type Session } from "../lib/vault";
import { Screen, Title } from "./layout";
import { PinField } from "./pin-field";

export function UnlockPage({
  onUnlock,
  onSignOut,
}: {
  onUnlock: (opened: { vault: Vault; session: Session | null }) => void;
  onSignOut: () => void;
}) {
  const unlock = useMutation({
    mutationFn: (pin: string) => Vault.unlock(pin),
    onSuccess: (opened) => {
      if (opened) onUnlock(opened);
    },
  });
  return (
    <Screen>
      <Title accent="PIN">Nhập mã</Title>
      <form
        className="flex flex-col gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          unlock.mutate(String(new FormData(event.currentTarget).get("pin")));
        }}
      >
        <PinField
          label="Mã PIN của máy này"
          error={unlock.data === null ? "Mã PIN không đúng." : undefined}
        />
        <Button type="submit" size="lg" disabled={unlock.isPending}>
          Mở khóa
        </Button>
      </form>
      <Button type="button" variant="outline" className="mt-auto" onClick={onSignOut}>
        Quên mã PIN, đăng xuất
      </Button>
    </Screen>
  );
}
