import { useState, type FormEvent } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { CircleCheck, CircleX, ScanSearch } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { toProblem } from "@/lib/api";
import {
  NFT_STATUS,
  PUBLIC_STATUS,
  TICKET_ID_RE,
  usePublicTicket,
} from "@/lib/tickets/public-ticket";

// Tra cứu vé công khai (S-503): nhập mã vé hoặc mở /verify/:ticketId. Không cần đăng nhập, không hiện
// thông tin chủ vé. Vé hợp lệ không thay cho mã QR động khi vào cửa.

export function VerifyPage() {
  const { ticketId = "" } = useParams();
  const navigate = useNavigate();
  const [value, setValue] = useState(ticketId);
  const [error, setError] = useState<string>();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const id = value.trim();
    if (!TICKET_ID_RE.test(id)) {
      setError("Mã vé có dạng UUID (36 ký tự), in trên vé điện tử.");
      return;
    }
    setError(undefined);
    navigate(`/verify/${id}`);
  };

  return (
    <div className="mx-auto flex max-w-page flex-col gap-8 px-4 py-10 md:px-8 md:py-16 xl:px-16">
      <div className="flex flex-col gap-3">
        <h1 className="m-0 text-[2.25rem] leading-[0.9] font-extrabold tracking-[-0.05em] md:text-[4.5rem]">
          Tra cứu <span className="font-serif font-medium text-emphasis italic">vé</span>
        </h1>
        <p className="m-0 max-w-[60ch] text-lg">
          Kiểm tra một vé VENTIX còn hiệu lực hay không trước khi mua lại từ người khác. Không hiện
          thông tin của chủ vé.
        </p>
      </div>
      <form
        role="search"
        aria-label="Tra cứu vé"
        noValidate
        onSubmit={submit}
        className="flex max-w-2xl flex-col gap-3 sm:flex-row sm:items-start"
      >
        <div className="flex flex-1 flex-col gap-1.5">
          <label htmlFor="verify-ticket" className="text-sm font-semibold">
            Mã vé
          </label>
          <input
            id="verify-ticket"
            aria-describedby={error ? "verify-ticket-error" : undefined}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="vd. 3f2c1a9e-…"
            autoComplete="off"
            aria-invalid={error ? true : undefined}
            className="h-12 w-full rounded-full border-2 border-foreground/15 bg-card px-5 font-mono text-base outline-none hover:border-emphasis focus-visible:border-emphasis focus-visible:ring-4 focus-visible:ring-ring/40 aria-invalid:border-destructive"
          />
          {error ? (
            <span id="verify-ticket-error" className="text-sm font-bold text-destructive">
              {error}
            </span>
          ) : null}
        </div>
        <Button type="submit" className="sm:mt-[1.6rem]">
          <ScanSearch aria-hidden="true" />
          Tra cứu
        </Button>
      </form>
      {TICKET_ID_RE.test(ticketId) ? <Result ticketId={ticketId} /> : null}
    </div>
  );
}

function Result({ ticketId }: { ticketId: string }) {
  const ticket = usePublicTicket(ticketId);
  if (ticket.isPending) {
    return (
      <p role="status" className="m-0">
        Đang tra cứu…
      </p>
    );
  }
  if (ticket.isError) {
    return toProblem(ticket.error)?.status === 404 ? (
      <Alert title="Không tìm thấy vé">Không có vé nào với mã này. Kiểm tra lại mã trên vé.</Alert>
    ) : (
      <Alert>Lỗi: chưa tra cứu được. Thử lại sau.</Alert>
    );
  }
  const status = PUBLIC_STATUS[ticket.data.status];
  const Icon = ticket.data.active ? CircleCheck : CircleX;
  return (
    <Panel
      title={
        <span className="inline-flex items-center gap-2">
          <Icon
            aria-hidden="true"
            className={ticket.data.active ? "size-7 text-emphasis" : "size-7 text-destructive"}
          />
          {status.label}
        </span>
      }
      description={<span className="font-mono">{ticket.data.ticket_id}</span>}
    >
      <p className="m-0 text-lg">{status.note}</p>
      <p className="m-0 text-[0.9375rem]">
        <b>{NFT_STATUS[ticket.data.nft.status]}</b>
        {ticket.data.nft.token_id ? ` · token #${ticket.data.nft.token_id}` : ""}
        {ticket.data.nft.tx_hash ? (
          <span className="block font-mono text-sm break-all">
            Giao dịch {ticket.data.nft.tx_hash}
          </span>
        ) : null}
        {ticket.data.nft.explorer_url ? (
          <a
            href={ticket.data.nft.explorer_url}
            target="_blank"
            rel="noopener noreferrer"
            className="block font-semibold text-emphasis underline"
          >
            Xem giao dịch trên Polygon Amoy (testnet)
          </a>
        ) : null}
      </p>
      {ticket.data.active ? (
        <Alert tone="info">
          Vé hợp lệ không chứng minh người đang cầm là chủ vé; khi vào cửa vẫn phải trình mã QR động
          trong ứng dụng.
        </Alert>
      ) : null}
    </Panel>
  );
}
