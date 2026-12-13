import { Button } from "@/components/ui/button";
import { useBackButton } from "../lib/native";
import type { Scans } from "../lib/use-scans";
import type { Scan } from "../lib/vault";
import { ErrorText, Screen, Title } from "./layout";

export function SyncPage({ scans, onBack }: { scans: Scans; onBack: () => void }) {
  useBackButton(onBack);
  const { total, pending, conflicts } = scans;
  return (
    <Screen>
      <Title accent="lượt quét">Đồng bộ</Title>
      <div className="flex flex-col gap-3 rounded-[22px] bg-card p-5">
        <p className="m-0 flex items-baseline justify-between gap-3">
          Đã gửi lên máy chủ
          <b className="text-3xl">
            {total - pending} / {total}
          </b>
        </p>
        <span className="font-serif italic">Tự gửi khi có mạng và app đang mở.</span>
      </div>
      <ErrorText error={pending > 0 ? scans.error : null} />
      {conflicts.length > 0 ? (
        <section className="flex flex-col gap-4">
          <h2 className="m-0 text-2xl font-extrabold">Cần xử lý · {conflicts.length}</h2>
          <ul className="m-0 flex list-none flex-col gap-3 p-0">
            {conflicts.map((scan) => (
              <Conflict key={scan.scan_id} scan={scan} />
            ))}
          </ul>
        </section>
      ) : null}
      <div className="mt-auto grid grid-cols-2 gap-2">
        <Button
          type="button"
          className="px-3"
          disabled={scans.syncing || pending === 0}
          onClick={() => void scans.syncNow()}
        >
          Gửi ngay
        </Button>
        <Button type="button" variant="outline" className="px-3" onClick={onBack}>
          Về màn quét
        </Button>
      </div>
    </Screen>
  );
}

function Conflict({ scan }: { scan: Scan }) {
  const duplicate = scan.result === "DUPLICATE";
  const time = new Date(scan.scanned_at).toLocaleTimeString("vi-VN");
  return (
    <li
      className={`p-4 ${duplicate ? "bg-tier-3 text-tier-3-foreground" : "bg-foreground text-background"}`}
    >
      <b className="text-xl">{duplicate ? "Một vé vào hai lần" : "Vé không còn hiệu lực"}</b>
      <p className="m-0 mt-1">
        Vé {scan.ticket_id.slice(-8).toUpperCase()}, máy này cho vào lúc {time}.{" "}
        {duplicate
          ? "Vé đã được soát ở máy khác."
          : "Vé đã hoàn tiền, đổi chủ hoặc sự kiện bị hủy trước khi đồng bộ."}
      </p>
    </li>
  );
}
