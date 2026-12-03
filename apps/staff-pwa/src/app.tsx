import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { logout } from "./lib/api";
import { Vault, type Session } from "./lib/vault";
import { GatesPage } from "./pages/gates-page";
import { ScanPage } from "./pages/scan-page";
import { SignInPage } from "./pages/sign-in-page";
import { UnlockPage } from "./pages/unlock-page";

export function App() {
  const queryClient = useQueryClient();
  const locked = useQuery({ queryKey: ["locked"], queryFn: () => Vault.exists() });
  const [vault, setVault] = useState<Vault | null>(null);
  const [session, setSession] = useState<Session | null>(null);

  const signOut = async () => {
    const question = "Đăng xuất sẽ xóa gói vé và mọi lượt quét trên máy này. Tiếp tục?";
    if (!window.confirm(question)) return;
    await Vault.destroy();
    await logout().catch(() => undefined);
    setVault(null);
    setSession(null);
    queryClient.clear();
    await locked.refetch();
  };

  if (locked.isPending) return null;
  if (!vault && locked.data) {
    return (
      <UnlockPage
        onUnlock={(opened) => {
          setVault(opened.vault);
          setSession(opened.session);
        }}
        onSignOut={() => void signOut()}
      />
    );
  }
  if (!vault) return <SignInPage onSignIn={setVault} />;
  if (!session) {
    return (
      <GatesPage
        onPick={(gate) => setSession({ gate, pkg: null })}
        onSignOut={() => void signOut()}
      />
    );
  }
  return (
    <ScanPage
      key={session.gate.id}
      vault={vault}
      session={session}
      onChangeGate={() => setSession(null)}
    />
  );
}
