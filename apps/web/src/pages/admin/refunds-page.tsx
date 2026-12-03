import { Button } from "@/components/ui/button";
import {
  useFailedRefunds,
  usePublishedEvents,
  useRefundBatch,
  useRefundEvent,
  useRetryRefund,
} from "@/lib/admin";
import { formatDateTime, formatVnd } from "@/lib/catalog/format";
import { CheckField, SelectField, TextField } from "../organizer/wizard/form-parts";
import { ActionError, AdminPage, QueryState } from "./admin-layout";

export function AdminRefundsPage() {
  const refund = useRefundEvent();
  const retry = useRetryRefund();
  return (
    <AdminPage title="Hoàn" emphasis="tiền">
      <QueryState query={usePublishedEvents()}>
        {(events) => (
          <form
            className="flex max-w-xl flex-col gap-5"
            onSubmit={(event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              refund.mutate({
                event_id: String(form.get("event")),
                reason: String(form.get("reason")).trim(),
              });
            }}
          >
            <SelectField label="Sự kiện" name="event" required defaultValue="">
              <option value="" disabled>
                Chọn sự kiện
              </option>
              {events.map((event) => (
                <option key={event.id} value={event.id}>
                  {event.title} · {formatDateTime(event.start_at)}
                </option>
              ))}
            </SelectField>
            <TextField label="Lý do" name="reason" required pattern=".*\S.*" maxLength={255} />
            <CheckField
              label="Hoàn toàn bộ tiền cho mọi đơn của sự kiện này"
              hint="Không rút lại được."
              required
            />
            <ActionError show={refund.isError} />
            <Button type="submit" className="self-start" disabled={refund.isPending}>
              Hoàn tiền cả sự kiện
            </Button>
          </form>
        )}
      </QueryState>
      {refund.data?.id ? <BatchProgress id={refund.data.id} /> : null}

      <h2 className="m-0 text-3xl font-extrabold">Khoản hoàn bị lỗi</h2>
      <ActionError show={retry.isError} />
      <QueryState query={useFailedRefunds()}>
        {(items) =>
          items.length === 0 ? (
            <p className="m-0">Không có khoản nào.</p>
          ) : (
            <ul aria-label="Khoản hoàn bị lỗi" className="m-0 flex list-none flex-col gap-3 p-0">
              {items.map((item) => (
                <li
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-3 bg-card px-5 py-4 text-card-foreground"
                >
                  <span className="min-w-0 break-words">
                    <b>{formatVnd(Number(item.amount_vnd))}</b> · {item.reason}
                    <br />
                    {item.last_error}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={retry.isPending}
                    onClick={() => retry.mutate(item.id ?? "")}
                  >
                    Thử lại
                  </Button>
                </li>
              ))}
            </ul>
          )
        }
      </QueryState>
    </AdminPage>
  );
}

/** Không tự tải lại: mỗi lần xem tiến độ server ghi một dòng nhật ký. */
function BatchProgress({ id }: { id: string }) {
  const batch = useRefundBatch(id);
  return (
    <QueryState query={batch}>
      {(data) => (
        <div
          role="status"
          className="flex flex-wrap items-center gap-4 bg-accent px-5 py-4 text-accent-foreground"
        >
          <b>
            {`Đã hoàn ${data.succeeded}/${data.total} đơn · đang xử lý ${data.pending} · lỗi ${data.needs_manual}`}
          </b>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={batch.isFetching}
            onClick={() => void batch.refetch()}
          >
            Cập nhật
          </Button>
        </div>
      )}
    </QueryState>
  );
}
