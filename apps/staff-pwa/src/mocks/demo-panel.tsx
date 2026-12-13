import { DEMO_TICKETS, demoQr } from "./demo-tickets";

/** Chỉ có ở bản mock: bấm một vé mẫu để đưa mã của nó vào đúng đường đi của camera. */
export default function DemoPanel({
  paused,
  onCode,
}: {
  paused: boolean;
  onCode: (text: string) => void;
}) {
  return (
    <details className="rounded-[18px] bg-card p-4">
      <summary className="cursor-pointer font-bold">Vé mẫu (bản thử, không cần camera)</summary>
      <ul className="m-0 mt-3 grid list-none grid-cols-2 gap-2 p-0">
        {DEMO_TICKETS.map((ticket) => (
          <li key={ticket.id}>
            <button
              type="button"
              disabled={paused}
              className="size-full min-h-12 cursor-pointer rounded-[12px] border-2 border-foreground/25 px-3 py-2 text-left text-sm font-semibold active:bg-foreground/10"
              onClick={() => void demoQr(ticket).then(onCode)}
            >
              {ticket.label}
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}
