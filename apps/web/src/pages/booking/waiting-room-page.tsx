import { useState, type ReactNode } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { toProblem } from "@/lib/api";
import { isAdmitted, useAdmission, type Admission } from "@/lib/booking/admission";
import { formatClock } from "@/lib/catalog/format";
import { useEventDetail, useNow } from "@/lib/catalog/queries";
import { purchaseStep, saleStateOf, type CatalogDetail } from "@/lib/catalog/sale";

const PERSON_COLORS = ["bg-[#f4f4f5]", "bg-[#11804a]", "bg-[#2dc275]"];
const PERSON_HEIGHTS = ["h-8", "h-11", "h-9", "h-12"];

/** Phòng chờ (V-105 `Queue-D`/`Queue-M`): vị trí trong hàng, tới lượt thì vào mua vé. */
export function WaitingRoomPage() {
  const { id = "" } = useParams();
  const detail = useEventDetail(id);
  const admission = useAdmission(id, detail.isSuccess);

  if (detail.isPending) return <Frame title="Đang tải" emphasis="phòng chờ…" />;
  if (detail.isError) {
    const status = toProblem(detail.error)?.status;
    const missing = status === 404 || status === 400;
    return (
      <Frame
        title={missing ? "Không tìm thấy" : "Lỗi tải"}
        emphasis="sự kiện này"
        message={
          missing
            ? "Lỗi: sự kiện không tồn tại hoặc chưa được công khai."
            : "Lỗi: chưa tải được thông tin sự kiện. Thử lại sau ít phút."
        }
      >
        {missing ? (
          <Button asChild>
            <Link to="/explore">Xem sự kiện khác</Link>
          </Button>
        ) : (
          <Button type="button" onClick={() => void detail.refetch()}>
            Thử lại
          </Button>
        )}
      </Frame>
    );
  }

  const event = detail.data;
  const { data } = admission;
  const retry = () => void admission.refetch();
  if (admission.isError && !admission.isFetching && !isAdmitted(data)) {
    const closed = toProblem(admission.error)?.code === "EVENT_NOT_ON_SALE";
    return (
      <Frame
        event={event}
        title={closed ? "Chưa mở" : "Lỗi vào"}
        emphasis={closed ? "bán vé" : "phòng chờ"}
        message={
          closed
            ? "Sự kiện hiện không có đợt bán nào đang mở."
            : "Lỗi: chưa vào được phòng chờ. Thử lại nhé."
        }
      >
        {closed ? null : (
          <Button type="button" onClick={retry}>
            Thử lại
          </Button>
        )}
      </Frame>
    );
  }
  if (data?.status === "disabled") {
    return <Navigate to={`/events/${event.id}/${purchaseStep(event).to}`} replace />;
  }
  if (data?.status === "admitted" && data.expires_at) {
    return (
      <Admitted
        event={event}
        expiresAt={Date.parse(data.expires_at)}
        rejoining={admission.isFetching}
        onRejoin={retry}
      />
    );
  }
  if (data?.status === "waiting" && data.position !== null) {
    return <Waiting event={event} admission={data} position={data.position} />;
  }
  return <Frame event={event} title="Đang vào" emphasis="hàng chờ…" />;
}

function Waiting({
  event,
  admission,
  position,
}: {
  event: CatalogDetail;
  admission: Admission;
  position: number;
}) {
  const [start] = useState(position);
  const progress = start > 0 ? Math.max(1 - position / start, 0) : 1;
  const limit = saleStateOf(event.sale_phases, useNow(30_000)).phase?.per_user_limit;
  return (
    <Frame event={event}>
      <div className="flex w-full flex-wrap items-end gap-x-12 gap-y-4">
        <h1 className="m-0 flex-[999_1_32.5rem] font-serif text-[1.75rem] font-medium text-[#2dc275] italic md:text-[2.5rem]">
          Bạn đang đứng thứ{" "}
          <span className="block font-sans text-[clamp(5.5rem,20vw,17.5rem)] leading-[0.85] font-extrabold tracking-[-0.065em] text-[#f4f4f5] not-italic tabular-nums">
            {(position + 1).toLocaleString("vi-VN")}
          </span>
        </h1>
        <p className="m-0 flex-[1_1_18.75rem] text-[1.0625rem] leading-normal md:pb-5 md:text-[1.3125rem]">
          {admission.reconnecting ? (
            <b>Mất kết nối, đang nối lại. Bạn vẫn giữ chỗ trong hàng.</b>
          ) : (
            <>
              Ước tính còn <b>{waitLabel(admission.estimated_wait_sec ?? 0)}</b>, có thể lâu hơn khi
              đông người. Giữ trang này mở, không cần tải lại.
            </>
          )}
        </p>
      </div>

      <div
        aria-hidden="true"
        className="relative h-[6.875rem] w-full overflow-hidden rounded-[1.25rem] bg-[#27272a] md:h-[10.625rem] md:rounded-[1.5rem]"
      >
        <div className="absolute inset-y-0 right-24 left-4 flex items-center gap-2 overflow-hidden md:right-48 md:left-6 md:gap-3">
          {Array.from({ length: 48 }, (_, i) => (
            <span
              key={i}
              className={`w-2.5 shrink-0 rounded-t-[0.4375rem] rounded-b-[0.1875rem] opacity-45 md:w-3.5 ${PERSON_COLORS[i % 3]} ${PERSON_HEIGHTS[i % 4]}`}
            />
          ))}
        </div>
        <div className="absolute inset-y-0 right-28 left-4 md:right-56 md:left-6">
          <div
            className="absolute top-1/2 flex -translate-1/2 flex-col items-center gap-1 transition-[left] duration-700 motion-reduce:transition-none"
            style={{ left: `${8 + progress * 84}%` }}
          >
            <span className="rounded-full bg-[#a7e8c5] px-3 py-0.5 text-sm font-extrabold text-[#1c1c20]">
              Bạn
            </span>
            <svg viewBox="0 0 100 100" className="size-9 md:size-14">
              <polygon
                fill="#a7e8c5"
                points="50,0 61,35 98,35 68,57 79,92 50,70 21,92 32,57 2,35 39,35"
              />
            </svg>
          </div>
        </div>
        <div className="absolute inset-y-0 right-0 flex w-[5.25rem] items-center justify-center bg-[#f4f4f5] pl-3 text-center text-sm font-extrabold text-[#1c1c20] [clip-path:polygon(16%_0,100%_0,100%_100%,16%_100%,0_50%)] md:w-[10.625rem] md:text-[1.375rem]">
          Sân khấu
        </div>
      </div>

      <ul className="m-0 grid w-full list-none grid-cols-1 gap-4 p-0 sm:grid-cols-3">
        {limit ? (
          <Note title={`Tối đa ${limit} vé`} className="rotate-1 bg-[#f4f4f5] text-[#1c1c20]">
            Giới hạn của đợt mở bán
          </Note>
        ) : null}
        <Note title="Giữ ghế 10 phút" className="-rotate-1 bg-[#11804a] text-white">
          Tính từ lúc bạn chọn ghế
        </Note>
        <Note title="Một tab là đủ" className="rotate-1 bg-[#2dc275] text-[#1c1c20]">
          Mở thêm tab không lên nhanh hơn
        </Note>
      </ul>
    </Frame>
  );
}

function Admitted({
  event,
  expiresAt,
  rejoining,
  onRejoin,
}: {
  event: CatalogDetail;
  expiresAt: number;
  rejoining: boolean;
  onRejoin: () => void;
}) {
  const now = useNow(1000);
  if (now >= expiresAt) {
    return (
      <Frame
        event={event}
        title="Lượt của bạn"
        emphasis="đã hết hạn"
        message="Xếp hàng lại để nhận lượt mới."
      >
        <Button type="button" size="lg" disabled={rejoining} onClick={onRejoin}>
          Xếp hàng lại
        </Button>
      </Frame>
    );
  }
  const step = purchaseStep(event);
  return (
    <Frame
      event={event}
      title="Tới lượt"
      emphasis="bạn rồi!"
      message="Vào mua vé trước khi lượt hết hạn, nếu không bạn phải xếp hàng lại."
    >
      <p role="timer" className="m-0 -rotate-2 bg-[#f4f4f5] px-7 py-5 text-[#1c1c20]">
        <span className="text-[0.9375rem] font-semibold">Lượt vào hết hạn sau</span>
        <b className="block text-7xl leading-none font-extrabold tracking-[-0.05em] tabular-nums">
          {formatClock(expiresAt - now)}
        </b>
      </p>
      <Button asChild size="lg" className="h-16 px-10 text-[1.1875rem]">
        <Link to={`/events/${event.id}/${step.to}`}>{step.label}</Link>
      </Button>
    </Frame>
  );
}

function Frame({
  event,
  title,
  emphasis,
  message,
  children,
}: {
  event?: CatalogDetail;
  title?: string;
  emphasis?: string;
  message?: string;
  children?: ReactNode;
}) {
  return (
    <div className="bg-[#1c1c20] text-[#f4f4f5]">
      <div className="mx-auto flex min-h-[70vh] max-w-[82rem] flex-col items-start gap-8 px-4 py-6 md:px-8 md:py-10 xl:px-16">
        {event ? (
          <div className="flex w-full flex-wrap items-center justify-between gap-3 text-[0.9375rem] font-semibold md:text-[1.0625rem]">
            <span>{event.title}</span>
            <Link
              to={`/events/${event.id}`}
              className="rounded-md underline-offset-4 outline-none hover:underline focus-visible:ring-4 focus-visible:ring-[#2dc275]"
            >
              Về trang sự kiện
            </Link>
          </div>
        ) : null}
        {title ? (
          <h1 className="m-0 text-6xl leading-[0.88] font-extrabold tracking-[-0.055em] md:text-[7.5rem]">
            {title}
            <br />
            <span className="font-serif font-medium text-[#2dc275] italic">{emphasis}</span>
          </h1>
        ) : null}
        {message ? <p className="m-0 max-w-[44ch] text-lg md:text-[1.3125rem]">{message}</p> : null}
        {children}
        {/* Đọc khi đổi trạng thái (tới lượt, hết hạn), không đọc lại vị trí mỗi giây. */}
        <p role="status" className="sr-only">
          {title ? `${title} ${emphasis}` : "Bạn đang trong hàng chờ"}
        </p>
      </div>
    </div>
  );
}

function Note({
  title,
  className,
  children,
}: {
  title: string;
  className: string;
  children: ReactNode;
}) {
  return (
    <li className={`p-4 md:p-5 ${className}`}>
      <b className="text-lg md:text-xl">{title}</b>
      <br />
      <span className="text-[0.9375rem]">{children}</span>
    </li>
  );
}

function waitLabel(seconds: number): string {
  return seconds < 60 ? "dưới 1 phút" : `khoảng ${Math.ceil(seconds / 60)} phút`;
}
