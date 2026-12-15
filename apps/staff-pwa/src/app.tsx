import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { logout } from "./lib/api";
import { useScans } from "./lib/use-scans";
import { Vault, type Session } from "./lib/vault";
import { GatesPage } from "./pages/gates-page";
import { HomePage, type Task } from "./pages/home-page";
import { PickupPage } from "./pages/pickup-page";
import { ScanPage } from "./pages/scan-page";
import { SignInPage } from "./pages/sign-in-page";
import { UnlockPage } from "./pages/unlock-page";

export function App() {
  const queryClient = useQueryClient();
  const locked = useQuery({ queryKey: ["locked"], queryFn: () => Vault.exists() });
  const [vault, setVault] = useState<Vault | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [task, setTask] = useState<Task | null>(null);

  const scans = useScans(vault);

  const signOut = async () => {
    // Gửi nốt lượt quét trước khi xóa; không gửi được thì hỏi lại.
    if (vault) {
      await scans.syncNow();
      const unsent = (await vault.listScans()).filter((scan) => !scan.result).length;
      const question = `Còn ${unsent} lượt quét chưa gửi lên máy chủ và sẽ bị mất. Vẫn đăng xuất?`;
      if (unsent > 0 && !window.confirm(question)) return;
    } else {
      const question = "Các lượt quét chưa gửi lên máy chủ sẽ bị mất. Vẫn đăng xuất?";
      if (!window.confirm(question)) return;
    }
    await Vault.destroy();
    await logout().catch(() => undefined);
    setVault(null);
    setSession(null);
    setTask(null);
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
  if (!task) {
    return <HomePage session={session} onPick={setTask} onSignOut={() => void signOut()} />;
  }
  if (task === "pickup") return <PickupPage onBack={() => setTask(null)} />;
  if (!session) {
    return (
      <GatesPage
        onBack={() => setTask(null)}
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
      scans={scans}
      onChangeGate={() => setSession(null)}
      onChangeTask={() => setTask(null)}
      onSignOut={() => void signOut()}
    />
  );
}
