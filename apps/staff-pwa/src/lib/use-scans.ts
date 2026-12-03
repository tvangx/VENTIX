import { useQuery } from "@tanstack/react-query";
import { syncScans } from "./sync";
import type { Vault } from "./vault";

const SYNC_EVERY_MS = 15_000;

/** Các lượt đã cho vào trên máy; tự gửi lên server mỗi khi có mạng. */
export function useScans(vault: Vault | null) {
  const list = useQuery({
    queryKey: ["scans"],
    queryFn: () => vault?.listScans() ?? [],
    enabled: vault !== null,
  });
  const sync = useQuery({
    queryKey: ["sync"],
    enabled: vault !== null,
    refetchInterval: SYNC_EVERY_MS,
    refetchIntervalInBackground: true,
    refetchOnReconnect: "always",
    queryFn: async () => {
      try {
        if (vault) await syncScans(vault);
        return null;
      } finally {
        await list.refetch();
      }
    },
  });
  const scans = list.data ?? [];
  return {
    total: scans.length,
    pending: scans.filter((scan) => !scan.result).length,
    conflicts: scans.filter((scan) => scan.result && scan.result !== "ACCEPTED"),
    syncing: sync.isFetching,
    error: sync.error,
    reload: list.refetch,
    syncNow: () => sync.refetch({ cancelRefetch: false }),
  };
}

export type Scans = ReturnType<typeof useScans>;
