import { lazy, Suspense, useEffect, useState, useSyncExternalStore } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Camera } from "@/components/scan/camera";
import { Button } from "@/components/ui/button";
import { ApiError, fetchRevocations } from "../lib/api";
import { checkIn } from "../lib/check-in";
import { applyRevocations, checkInLive } from "../lib/online";
import {
  downloadPackage,
  formatMinutes,
  refreshDelay,
  serverNow,
  type TicketPackage,
} from "../lib/ticket-package";
import type { Scans } from "../lib/use-scans";
import type { Session, Vault } from "../lib/vault";
import { ErrorText, Screen, Title } from "./layout";
import { ScanResult } from "./scan-result";
import { SignInForm } from "./sign-in-page";
import { SyncPage } from "./sync-page";

const DemoPanel =
  import.meta.env.VITE_API_MOCKING === "true" ? lazy(() => import("../mocks/demo-panel")) : null;

const RETRY_MS = 15_000;

function subscribeOnline(onChange: () => void) {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

/** Server từ chối hẳn: cổng không còn được phân công hoặc sự kiện bị hủy. */
function isRevoked(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 403 || error.code === "EVENT_CANCELLED");
}

/** Gói vé của cổng, tự tải lại định kỳ khi có mạng. */
function usePackage(vault: Vault, { gate, pkg }: Session) {
  const queryClient = useQueryClient();
  const queryKey = ["package", gate.id];
  return useQuery<TicketPackage | null>({
    queryKey,
    initialData: pkg ?? undefined,
    refetchOnReconnect: "always",
    refetchInterval: ({ state: { data, status } }) =>
      data && status === "success" ? refreshDelay(data) : RETRY_MS,
    queryFn: async () => {
      try {
        const next = await downloadPackage(gate);
        await vault.save({ gate, pkg: next });
        return next;
      } catch (error) {
        if (isRevoked(error)) {
          await vault.save({ gate, pkg: null });
          queryClient.setQueryData(queryKey, null);
        }
        throw error;
      }
    },
  });
}

const REVOCATION_POLL_MS = 120_000;

/**
 * Kéo danh sách vé bị thu hồi khi có mạng (ngay lúc có mạng lại và định kỳ), bỏ các vé đó khỏi gói
 * vé trên máy để soát ngoại tuyến không cho vé đã hoàn tiền / đổi chủ vào cửa.
 */
function useRevocations(
  vault: Vault,
  session: Session,
  pkg: TicketPackage | null | undefined,
  online: boolean,
) {
  const queryClient = useQueryClient();
  const deviceId = pkg?.device.device_id;
  return useQuery({
    queryKey: ["revocations", session.gate.id, deviceId],
    enabled: online && Boolean(deviceId),
    refetchOnReconnect: "always",
    refetchInterval: REVOCATION_POLL_MS,
    queryFn: async () => {
      const change = await fetchRevocations(deviceId ?? "");
      const current = queryClient.getQueryData<TicketPackage | null>(["package", session.gate.id]);
      if (!current) return { removed: 0, at: new Date().toISOString() };
      const next = applyRevocations(current, change);
      if (next.removed > 0) {
        await vault.save({ gate: session.gate, pkg: next.pkg });
        queryClient.setQueryData(["package", session.gate.id], next.pkg);
      }
      return { removed: next.removed, at: new Date().toISOString() };
    },
  });
}

export function ScanPage({
  vault,
  session,
  scans,
  onChangeGate,
  onChangeTask,
  onSignOut,
}: {
  vault: Vault;
  session: Session;
  scans: Scans;
  onChangeGate: () => void;
  onChangeTask: () => void;
  onSignOut: () => void;
}) {
  const { gate } = session;
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine);
  const download = usePackage(vault, session);
  const pkg = download.data;
  const [showSync, setShowSync] = useState(false);
  const revocations = useRevocations(vault, session, pkg, online);
  const check = useMutation({
    mutationFn: async (text: string) => {
      if (!pkg) throw new Error("Chưa có gói vé");
      return online ? checkInLive(vault, pkg, text) : checkIn(vault, pkg, text);
    },
    onSuccess: () => scans.reload(),
  });

  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 5000);
    return () => clearInterval(timer);
  }, []);
  const minutesLeft = pkg ? Math.ceil((Date.parse(pkg.expires_at) - serverNow(pkg)) / 60_000) : 0;
  const expired = minutesLeft <= 0;

  // Hết hạn thì xóa mã bí mật của vé khỏi máy (ADR-0015).
  useEffect(() => {
    if (pkg && expired) void vault.save({ gate, pkg: null });
  }, [pkg, expired, vault, gate]);

  const signedOut = download.error instanceof ApiError && download.error.status === 401;

  if (showSync) return <SyncPage scans={scans} onBack={() => setShowSync(false)} />;
  return (
    <Screen>
      <header className="flex items-center justify-between gap-3">
        <span>
          <b className="text-[26px] leading-tight font-extrabold">{gate.name}</b>
          <br />
          <span className="font-serif italic">{gate.event_title}</span>
        </span>
        <b className="rounded-full bg-tier-3 px-3.5 py-2 text-sm whitespace-nowrap text-tier-3-foreground">
          {online ? "Có mạng" : "Mất mạng"}
        </b>
      </header>
      <dl className="m-0 grid grid-cols-2 gap-3.5">
        <Stat
          label="Đã cho vào"
          value={scans.total}
          className="-rotate-1 bg-foreground text-background"
        />
        <Stat
          label="Chờ đồng bộ"
          value={scans.pending}
          className="rotate-1 bg-tier-1 text-tier-1-foreground"
        />
      </dl>
      {expired ? (
        <>
          <Title accent="vé">{download.isFetching ? "Đang tải gói" : "Chưa có gói"}</Title>
          {signedOut ? (
            <SignInForm onSignIn={() => download.refetch()} />
          ) : (
            <>
              <p className="m-0">Cần kết nối mạng để tải gói vé của cổng này.</p>
              <Button
                type="button"
                disabled={download.isFetching}
                onClick={() => void download.refetch()}
              >
                Tải lại gói vé
              </Button>
            </>
          )}
        </>
      ) : (
        <>
          <Title accent="khung">Đưa mã vào</Title>
          <Camera paused={!check.isIdle} onCode={check.mutate} />
          {DemoPanel ? (
            <Suspense>
              <DemoPanel paused={!check.isIdle} onCode={check.mutate} />
            </Suspense>
          ) : null}
          {pkg ? (
            <p className="m-0 text-sm">
              Gói có {pkg.tickets.length} vé, cập nhật lúc{" "}
              {new Date(pkg.issued_at).toLocaleTimeString("vi-VN")}.{" "}
              {online
                ? `Nếu mất mạng vẫn soát được ${formatMinutes(minutesLeft)}.`
                : `Đang soát ngoại tuyến, còn ${formatMinutes(minutesLeft)}.`}
            </p>
          ) : null}
          <p className="m-0 flex flex-wrap items-center gap-2 text-sm">
            {revocations.data
              ? `Đã cập nhật vé bị thu hồi lúc ${new Date(revocations.data.at).toLocaleTimeString("vi-VN")}${revocations.data.removed > 0 ? ` · bỏ ${revocations.data.removed} vé` : ""}.`
              : online
                ? "Chưa cập nhật vé bị thu hồi."
                : "Có mạng lại sẽ tự cập nhật vé bị thu hồi."}
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!online || revocations.isFetching}
              onClick={() => void revocations.refetch()}
            >
              {revocations.isFetching ? "Đang cập nhật…" : "Làm mới vé thu hồi"}
            </Button>
          </p>
        </>
      )}
      <ErrorText error={online ? download.error : null} />
      <div className="mt-auto grid grid-cols-2 gap-2">
        <Button type="button" className="px-3" onClick={() => setShowSync(true)}>
          {scans.conflicts.length > 0 ? `Cần xử lý · ${scans.conflicts.length}` : "Đồng bộ"}
        </Button>
        <Button type="button" variant="outline" className="px-3" onClick={onChangeGate}>
          Đổi cổng
        </Button>
        <Button type="button" variant="outline" className="px-3" onClick={onChangeTask}>
          Đổi chức năng
        </Button>
        <Button type="button" variant="outline" className="px-3" onClick={onSignOut}>
          Đăng xuất
        </Button>
      </div>
      {check.isSuccess || check.isError ? (
        <ScanResult result={check.data} gateName={gate.name} onNext={check.reset} />
      ) : null}
    </Screen>
  );
}

function Stat({ label, value, className }: { label: string; value: number; className: string }) {
  return (
    <div className={`px-4 py-3 ${className}`}>
      <dt className="text-[13px] font-semibold">{label}</dt>
      <dd className="m-0 text-[34px] leading-tight font-extrabold">
        {value.toLocaleString("vi-VN")}
      </dd>
    </div>
  );
}
