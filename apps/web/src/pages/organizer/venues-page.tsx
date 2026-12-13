import { useState, type FormEvent } from "react";
import { MapPin, Pencil, Plus, Trash2 } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { DraftNotice } from "@/components/ui/draft-notice";
import { EmptyState, Panel } from "@/components/ui/panel";
import { toProblem } from "@/lib/api";
import {
  useCreateVenue,
  useDeleteVenue,
  useOrgEvents,
  useUpdateVenue,
  useVenues,
  type Venue,
} from "@/lib/organizer/api";
import { useDraftState } from "@/lib/draft";
import { organizerErrorMessage } from "@/lib/organizer/errors";
import { QueryState } from "../admin/admin-layout";
import { useOrganizer } from "./organizer-context";
import { NumberField, TextField } from "@/components/ui/form-fields";
import { PagedList } from "@/components/ui/paged-list";

// Địa điểm của ban tổ chức: xem, thêm, sửa (tên, địa chỉ, sức chứa) và xóa. Địa điểm đang có sự kiện
// dùng thì không xóa được.

const INT32_MAX = 2147483647;

interface VenueFields {
  name: string;
  address: string;
  capacity: string;
}

function venueErrors(fields: VenueFields): Partial<Record<keyof VenueFields, string>> {
  const errors: Partial<Record<keyof VenueFields, string>> = {};
  if (!fields.name.trim()) errors.name = "Nhập tên địa điểm";
  if (!fields.address.trim()) errors.address = "Nhập địa chỉ";
  const capacity = Number(fields.capacity.replace(/[.\s,]/g, ""));
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > INT32_MAX) {
    errors.capacity = "Sức chứa là số nguyên lớn hơn 0";
  }
  return errors;
}

const toBody = (fields: VenueFields) => ({
  name: fields.name.trim(),
  address: fields.address.trim(),
  capacity: Number(fields.capacity.replace(/[.\s,]/g, "")),
});

function deleteError(error: unknown): string {
  return toProblem(error)?.code === "RESOURCE_IN_USE"
    ? "Địa điểm đang có sự kiện sử dụng nên chưa xóa được."
    : organizerErrorMessage(error);
}

export function OrganizerVenuesPage() {
  const { organizerId } = useOrganizer();
  const venues = useVenues(organizerId);
  const events = useOrgEvents(organizerId);
  const [adding, setAdding] = useState(false);
  const usage = (venueId: string) =>
    (events.data ?? []).filter((event) => event.venue_id === venueId).length;

  return (
    <section className="flex w-full flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-foreground/10 pb-5">
        <div className="flex flex-col gap-2">
          <h1 className="m-0 text-[2.5rem] leading-[0.95] font-extrabold tracking-[-0.05em] md:text-[2.5rem]">
            Địa <span className="font-serif font-medium text-emphasis italic">điểm</span>
          </h1>
          <p className="m-0 text-muted-foreground">
            Nơi tổ chức sự kiện. Sức chứa giới hạn tổng số vé của mỗi sự kiện tại địa điểm.
          </p>
        </div>
        {adding ? null : (
          <Button type="button" onClick={() => setAdding(true)}>
            <Plus aria-hidden="true" />
            Thêm địa điểm
          </Button>
        )}
      </div>
      {adding ? <NewVenue organizerId={organizerId} onDone={() => setAdding(false)} /> : null}
      <QueryState query={venues}>
        {(items) =>
          items.length === 0 ? (
            <EmptyState>Chưa có địa điểm nào.</EmptyState>
          ) : (
            <PagedList items={items} label="địa điểm">
              {(visible) => (
                <ul
                  aria-label="Các địa điểm"
                  className="m-0 grid list-none gap-4 p-0 lg:grid-cols-2"
                >
                  {visible.map((venue) => (
                    <VenueCard
                      key={`${venue.id}:${venue.version}`}
                      organizerId={organizerId}
                      venue={venue}
                      usedBy={usage(venue.id)}
                    />
                  ))}
                </ul>
              )}
            </PagedList>
          )
        }
      </QueryState>
    </section>
  );
}

function VenueForm({
  draftScope,
  initial,
  submitLabel,
  pending,
  error,
  onSubmit,
  onCancel,
}: {
  draftScope: string;
  initial: VenueFields;
  submitLabel: string;
  pending: boolean;
  error?: string;
  onSubmit: (fields: VenueFields, onSaved: () => void) => void;
  onCancel: () => void;
}) {
  const [fields, setFields, draft] = useDraftState(draftScope, initial);
  const [errors, setErrors] = useState<Partial<Record<keyof VenueFields, string>>>({});
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found = venueErrors(fields);
    setErrors(found);
    if (Object.keys(found).length === 0) onSubmit(fields, draft.clear);
  };
  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-3">
      <DraftNotice drafts={[draft]} />
      <TextField
        label="Tên địa điểm"
        required
        value={fields.name}
        maxLength={255}
        onChange={(e) => setFields({ ...fields, name: e.target.value })}
        error={errors.name}
      />
      <TextField
        label="Địa chỉ"
        required
        value={fields.address}
        maxLength={512}
        onChange={(e) => setFields({ ...fields, address: e.target.value })}
        error={errors.address}
      />
      <NumberField
        label="Sức chứa"
        required
        min={1}
        value={fields.capacity}
        onChange={(e) => setFields({ ...fields, capacity: e.target.value })}
        error={errors.capacity}
      />
      {error ? <Alert>{error}</Alert> : null}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Đang lưu…" : submitLabel}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          Hủy
        </Button>
      </div>
    </form>
  );
}

function NewVenue({ organizerId, onDone }: { organizerId: string; onDone: () => void }) {
  const create = useCreateVenue(organizerId);
  return (
    <Panel title="Địa điểm mới">
      <VenueForm
        draftScope={`venue-new:${organizerId}`}
        initial={{ name: "", address: "", capacity: "" }}
        submitLabel="Thêm địa điểm"
        pending={create.isPending}
        error={create.isError ? organizerErrorMessage(create.error) : undefined}
        onSubmit={(fields, onSaved) =>
          create.mutate(toBody(fields), {
            onSuccess: () => {
              onSaved();
              onDone();
            },
          })
        }
        onCancel={onDone}
      />
    </Panel>
  );
}

function VenueCard({
  organizerId,
  venue,
  usedBy,
}: {
  organizerId: string;
  venue: Venue;
  usedBy: number;
}) {
  const update = useUpdateVenue(organizerId);
  const remove = useDeleteVenue(organizerId);
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  return (
    <Panel as="li" title={venue.name} description={venue.address}>
      {editing ? (
        <VenueForm
          draftScope={`venue:${venue.id}:${venue.version}`}
          initial={{
            name: venue.name,
            address: venue.address,
            capacity: String(venue.capacity),
          }}
          submitLabel="Lưu"
          pending={update.isPending}
          error={update.isError ? organizerErrorMessage(update.error) : undefined}
          onSubmit={(fields, onSaved) =>
            update.mutate(
              { id: venue.id, body: { ...toBody(fields), version: venue.version } },
              {
                onSuccess: () => {
                  onSaved();
                  setEditing(false);
                },
              },
            )
          }
          onCancel={() => setEditing(false)}
        />
      ) : (
        <>
          <p className="m-0 inline-flex items-center gap-2 text-[0.9375rem]">
            <MapPin aria-hidden="true" className="size-4 text-muted-foreground" />
            Sức chứa <b className="tabular-nums">{venue.capacity.toLocaleString("vi-VN")}</b> ·{" "}
            {usedBy > 0 ? `${usedBy} sự kiện` : "chưa có sự kiện"}
          </p>
          {confirming ? (
            <div className="flex flex-col gap-2">
              <Alert tone="warning">Xóa địa điểm “{venue.name}”? Không hoàn tác được.</Alert>
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(venue, { onSettled: () => setConfirming(false) })}
                >
                  Xác nhận xóa
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setConfirming(false)}
                >
                  Không xóa
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => setEditing(true)}>
                <Pencil aria-hidden="true" />
                Sửa
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={usedBy > 0}
                title={usedBy > 0 ? "Địa điểm đang có sự kiện sử dụng" : undefined}
                onClick={() => setConfirming(true)}
              >
                <Trash2 aria-hidden="true" />
                Xóa
              </Button>
            </div>
          )}
          {remove.isError ? <Alert>{deleteError(remove.error)}</Alert> : null}
        </>
      )}
    </Panel>
  );
}
