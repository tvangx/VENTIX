import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { listGates, type Gate } from "../lib/api";
import { useBackButton } from "../lib/native";
import { ErrorText, Screen, Title } from "./layout";

export function GatesPage({
  onPick,
  onBack,
  onSignOut,
}: {
  onPick: (gate: Gate) => void;
  onBack: () => void;
  onSignOut: () => void;
}) {
  useBackButton(onBack);
  const gates = useQuery({ queryKey: ["gates"], queryFn: listGates });
  return (
    <Screen>
      <Title accent="soát vé">Chọn cổng</Title>
      {gates.isPending ? (
        <p role="status" className="m-0">
          Đang tải cổng…
        </p>
      ) : null}
      {gates.data?.length === 0 ? (
        <p className="m-0">Bạn chưa được phân công cổng nào. Hãy báo ban tổ chức.</p>
      ) : null}
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {gates.data?.map((gate) => (
          <li key={gate.id}>
            <button
              type="button"
              className="w-full cursor-pointer bg-tier-1 px-5 py-4 text-left text-tier-1-foreground"
              onClick={() => onPick(gate)}
            >
              <b className="text-2xl">{gate.name}</b>
              <br />
              {gate.event_title}
            </button>
          </li>
        ))}
      </ul>
      <ErrorText error={gates.error} />
      {gates.isError ? (
        <Button type="button" onClick={() => void gates.refetch()}>
          Thử lại
        </Button>
      ) : null}
      <div className="mt-auto grid grid-cols-2 gap-2">
        <Button type="button" variant="outline" onClick={onBack}>
          Đổi chức năng
        </Button>
        <Button type="button" variant="outline" onClick={onSignOut}>
          Đăng xuất
        </Button>
      </div>
    </Screen>
  );
}
