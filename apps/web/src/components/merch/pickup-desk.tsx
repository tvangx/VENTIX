import { useCallback, useState, type FormEvent, type ReactNode } from "react";
import { useMutation } from "@tanstack/react-query";
import { Camera as CameraIcon, PackageCheck } from "lucide-react";
import { Camera } from "@/components/scan/camera";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { formatDateTime } from "@/lib/catalog/format";
import { localCodeError, pickupErrorMessage, type DeskPickup } from "@/lib/merch/pickups";
import { PickupItems } from "./pickup-items";

export interface PickupDeskApi {
  lookup: (code: string) => Promise<DeskPickup>;
  /** Gửi lại cùng `key` thì máy chủ trả lại kết quả cũ. */
  handOver: (code: string, key: string) => Promise<DeskPickup>;
  /** Mã lỗi nghiệp vụ; undefined khi không gọi được máy chủ. */
  errorCode: (error: unknown) => string | undefined;
}

interface Found {
  code: string;
  key: string;
  pickup: DeskPickup;
  /** Vừa phát xong ở máy này. */
  done: boolean;
}

/**
 * Quầy phát merch, dùng chung cho trang Merch của ban tổ chức và app nhân viên: quét QR hoặc nhập mã,
 * xem các món rồi bấm "Đã phát hàng".
 */
export function PickupDesk({
  api,
  eventId,
  autoCamera = false,
  renderSamples,
}: {
  api: PickupDeskApi;
  /** Chỉ phát đơn của sự kiện này; bỏ trống thì máy chủ kiểm tra theo phân công. */
  eventId?: string;
  /** Mở camera ngay, không cần bấm nút. */
  autoCamera?: boolean;
  /** Mã mẫu của bản mock. */
  renderSamples?: (props: { paused: boolean; onCode: (text: string) => void }) => ReactNode;
}) {
  const [found, setFound] = useState<Found | null>(null);
  const [cameraOpen, setCameraOpen] = useState(autoCamera);

  const lookup = useMutation({
    mutationFn: (code: string) => {
      if (localCodeError(code)) return Promise.reject(new LocalCodeError(code));
      return api.lookup(code);
    },
    onSuccess: (pickup, code) => setFound({ code, key: crypto.randomUUID(), pickup, done: false }),
  });
  const handOver = useMutation({
    mutationFn: async ({ code, key }: Found) => {
      try {
        return { pickup: await api.handOver(code, key), done: true };
      } catch (error) {
        // Quầy khác vừa phát hoặc đơn vừa hoàn tiền: tải lại để thấy trạng thái thật.
        const reason = api.errorCode(error);
        if (reason !== "ALREADY_PICKED_UP" && reason !== "PICKUP_CANCELLED") throw error;
        return { pickup: await api.lookup(code), done: false };
      }
    },
    onSuccess: (result) => setFound((current) => current && { ...current, ...result }),
  });

  const { mutate: search } = lookup;
  const onCode = useCallback((text: string) => search(text), [search]);
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    search(String(new FormData(event.currentTarget).get("code")));
  };
  const next = () => {
    setFound(null);
    lookup.reset();
    handOver.reset();
  };
  const message = (error: unknown) =>
    pickupErrorMessage(
      error instanceof LocalCodeError
        ? (localCodeError(error.text) ?? undefined)
        : api.errorCode(error),
    );

  if (found) {
    const otherEvent = eventId !== undefined && found.pickup.event_id !== eventId;
    return (
      <div className="flex flex-1 flex-col gap-5">
        <PickupStatus pickup={found.pickup} done={found.done} otherEvent={otherEvent} />
        {found.pickup.event_title ? (
          <p className="m-0 font-serif text-lg italic">{found.pickup.event_title}</p>
        ) : null}
        <PickupItems items={found.pickup.items} />
        {handOver.isError ? <Alert>{message(handOver.error)}</Alert> : null}
        <div className="mt-auto flex flex-wrap gap-3">
          {found.pickup.status === "PENDING" && !otherEvent ? (
            <Button
              type="button"
              size="lg"
              className="flex-1"
              disabled={handOver.isPending}
              onClick={() => handOver.mutate(found)}
            >
              <PackageCheck aria-hidden="true" />
              {handOver.isPending ? "Đang ghi…" : "Đã phát hàng"}
            </Button>
          ) : null}
          <Button
            type="button"
            size="lg"
            className="flex-1"
            variant={found.pickup.status === "PENDING" && !otherEvent ? "outline" : "default"}
            disabled={handOver.isPending}
            onClick={next}
          >
            Quét mã khác
          </Button>
        </div>
      </div>
    );
  }

  // Báo lỗi thì dừng quét tới khi bấm "Quét lại", để camera không hỏi máy chủ liên tục cùng một mã.
  const paused = lookup.isPending || lookup.isError;
  return (
    <div className="flex flex-1 flex-col gap-5">
      {cameraOpen ? (
        <Camera paused={paused} onCode={onCode} />
      ) : (
        <Button type="button" className="self-start" onClick={() => setCameraOpen(true)}>
          <CameraIcon aria-hidden="true" />
          Mở camera quét QR
        </Button>
      )}
      {lookup.isPending ? (
        <p role="status" className="m-0 font-semibold">
          Đang tìm đơn…
        </p>
      ) : null}
      {lookup.isError ? (
        <Alert
          action={
            <Button type="button" size="sm" variant="outline" onClick={() => lookup.reset()}>
              Quét lại
            </Button>
          }
        >
          {message(lookup.error)}
        </Alert>
      ) : null}
      {renderSamples?.({ paused, onCode })}
      <form onSubmit={onSubmit} className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <Field
            label="Hoặc nhập mã dưới QR"
            name="code"
            placeholder="7K2QM-9XR4T"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={64}
            required
          />
        </div>
        {/* Lề trên bằng chiều cao nhãn để nút thẳng hàng với ô nhập, kể cả khi có lỗi bên dưới. */}
        <Button type="submit" className="mt-[1.90625rem] h-14" disabled={lookup.isPending}>
          Tìm đơn
        </Button>
      </form>
    </div>
  );
}

class LocalCodeError extends Error {
  constructor(readonly text: string) {
    super("Invalid pickup code");
  }
}

function PickupStatus({
  pickup,
  done,
  otherEvent,
}: {
  pickup: DeskPickup;
  done: boolean;
  otherEvent: boolean;
}) {
  if (done) {
    return (
      <Alert tone="success" role="status" title="Đã phát hàng">
        Đã ghi nhận khách nhận đủ các món dưới đây.
      </Alert>
    );
  }
  if (pickup.status === "PICKED_UP") {
    return (
      <Alert tone="warning" role="alert" title="Đơn này đã nhận hàng">
        Đã phát lúc {pickup.picked_up_at ? formatDateTime(pickup.picked_up_at) : "trước đó"}. Không
        phát thêm.
      </Alert>
    );
  }
  if (pickup.status === "CANCELLED") {
    return (
      <Alert role="alert" title="Đơn đã hoàn tiền">
        Không phát hàng cho đơn này.
      </Alert>
    );
  }
  if (otherEvent) {
    return (
      <Alert tone="warning" role="alert" title="Đơn của sự kiện khác">
        Chọn đúng sự kiện ở đầu trang rồi quét lại.
      </Alert>
    );
  }
  return (
    <div role="status">
      <h3 className="m-0 text-3xl font-extrabold tracking-[-0.03em]">Đưa cho khách</h3>
    </div>
  );
}
