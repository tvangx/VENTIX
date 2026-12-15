import { DEMO_PICKUPS, demoPickupQr } from "./demo-tickets";

/** Chỉ có ở bản mock: bấm một đơn mẫu để đưa mã của nó vào đúng đường đi của camera. */
export default function DemoPickups({
  paused,
  onCode,
}: {
  paused: boolean;
  onCode: (text: string) => void;
}) {
  return (
    <details className="rounded-[18px] bg-card p-4">
      <summary className="cursor-pointer font-bold">
        Đơn merch mẫu (bản thử, không cần camera)
      </summary>
      <ul className="m-0 mt-3 flex list-none flex-col gap-2 p-0">
        {DEMO_PICKUPS.map((pickup) => (
          <li key={pickup.code}>
            <button
              type="button"
              disabled={paused}
              className="min-h-12 w-full cursor-pointer rounded-[12px] border-2 border-foreground/25 px-3 py-2 text-left text-sm font-semibold active:bg-foreground/10"
              onClick={() => onCode(demoPickupQr(pickup))}
            >
              {pickup.label}
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}
