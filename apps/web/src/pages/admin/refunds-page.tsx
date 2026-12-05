import { EmptyState, InfoGrid, Panel } from "@/components/ui/panel";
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
    <AdminPage
      title="Hoàn"
      emphasis="tiền"
      description="Hoàn tiền cả sự kiện khi sự kiện bị hủy, và xử lý lại các khoản hoàn bị lỗi."
    >
      <Panel
        title="Hoàn tiền cả sự kiện"
        description="Mọi đơn đã thanh toán của sự kiện được hoàn."
      >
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
      </Panel>

      <Panel title="Khoản hoàn bị lỗi" description="Các khoản cần hoàn lại thủ công.">
        <ActionError show={retry.isError} />
        <QueryState query={useFailedRefunds()}>
          {(items) =>
            items.length === 0 ? (
              <EmptyState>Không có khoản nào.</EmptyState>
            ) : (
              <ul aria-label="Khoản hoàn bị lỗi" className="m-0 flex list-none flex-col gap-3 p-0">
                {items.map((item) => (
                  <li
                    key={item.id}
                    className="lift flex flex-wrap items-end justify-between gap-3 rounded-[16px] border border-foreground/12 p-3"
                  >
                    <InfoGrid
                      className="flex-[1_1_320px]"
                      columns={3}
                      items={[
                        ["Số tiền", formatVnd(Number(item.amount_vnd))],
                        ["Lý do", item.reason],
                        ["Lỗi", <span className="font-mono text-sm">{item.last_error}</span>],
                      ]}
                    />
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
      </Panel>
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
          className="flex flex-wrap items-center gap-4 rounded-[14px] border-l-[6px] border-emphasis bg-accent px-5 py-4 text-accent-foreground"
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
