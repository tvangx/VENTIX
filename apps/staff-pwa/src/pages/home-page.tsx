import { PackageCheck, ScanLine, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Session } from "../lib/vault";
import { Screen, Title } from "./layout";

export type Task = "check-in" | "pickup";

/** Đăng nhập hoặc mở khóa xong thì chọn việc: soát vé ở cổng hoặc phát merch ở quầy. */
export function HomePage({
  session,
  onPick,
  onSignOut,
}: {
  /** Cổng đang soát dở trên máy này. */
  session: Session | null;
  onPick: (task: Task) => void;
  onSignOut: () => void;
}) {
  return (
    <Screen>
      <Title accent="gì?">Bạn làm việc</Title>
      <TaskCard
        icon={ScanLine}
        title="Soát vé"
        detail={session ? `Tiếp tục ở ${session.gate.name}` : "Quét QR vé cho khách vào cổng"}
        className="bg-tier-2 text-tier-2-foreground"
        onClick={() => onPick("check-in")}
      />
      <TaskCard
        icon={PackageCheck}
        title="Phát merch"
        detail="Quét QR nhận merch, xem cần đưa món gì"
        className="bg-tier-1 text-tier-1-foreground"
        onClick={() => onPick("pickup")}
      />
      <Button type="button" variant="outline" className="mt-auto" onClick={onSignOut}>
        Đăng xuất
      </Button>
    </Screen>
  );
}

function TaskCard({
  icon: Icon,
  title,
  detail,
  className,
  onClick,
}: {
  icon: LucideIcon;
  title: string;
  detail: string;
  className: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex w-full cursor-pointer items-center gap-4 px-5 py-7 text-left outline-none focus-visible:ring-4 focus-visible:ring-ring ${className}`}
    >
      <Icon aria-hidden className="size-12 shrink-0" strokeWidth={2} />
      <span>
        <b className="text-3xl font-extrabold tracking-[-0.03em]">{title}</b>
        <br />
        {detail}
      </span>
    </button>
  );
}
