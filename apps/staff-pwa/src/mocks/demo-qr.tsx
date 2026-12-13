import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { QRCodeSVG } from "qrcode.react";
import { DEMO_TICKETS, demoQr, type DemoTicket } from "./demo-tickets";
import "../styles.css";

// Trang cho máy tính (`pnpm dev:mock`, mở /staff/demo-qr.html): hiện QR của vé mẫu để camera điện thoại
// quét. Mã đổi mỗi 30 giây như vé thật. Không nằm trong bản build.

function DemoQrPage() {
  const [ticket, setTicket] = useState<DemoTicket>(DEMO_TICKETS[0] as DemoTicket);
  const [text, setText] = useState("");
  useEffect(() => {
    let active = true;
    const update = () => void demoQr(ticket).then((next) => active && setText(next));
    update();
    const timer = setInterval(update, 1000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [ticket]);
  return (
    <main className="mx-auto flex min-h-dvh max-w-3xl flex-col items-center gap-6 p-6">
      <h1 className="m-0 text-3xl font-extrabold">{ticket.label}</h1>
      <div className="bg-white p-6">
        <QRCodeSVG value={text} size={360} />
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        {DEMO_TICKETS.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={item.id === ticket.id}
            className="cursor-pointer rounded-full border-2 border-foreground/25 px-4 py-2 font-semibold aria-pressed:bg-foreground aria-pressed:text-background"
            onClick={() => setTicket(item)}
          >
            {item.label}
          </button>
        ))}
      </div>
    </main>
  );
}

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <DemoQrPage />
  </StrictMode>,
);
