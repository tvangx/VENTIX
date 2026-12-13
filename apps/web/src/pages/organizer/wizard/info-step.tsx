import { useState, type FormEvent } from "react";
import { DescriptionDraftAssist } from "@/components/ai/organizer-ai";
import { Button } from "@/components/ui/button";
import { DraftNotice } from "@/components/ui/draft-notice";
import { useDraftState } from "@/lib/draft";
import { useCreateVenue, useSaveEvent, useVenues, type EventBundle } from "@/lib/organizer/api";
import { isVersionConflict, organizerErrorMessage } from "@/lib/organizer/errors";
import {
  EventInfoSchema,
  fieldErrors,
  utcToVnLocal,
  vnLocalToUtc,
  VenueFormSchema,
  type EventInfoForm,
  type VenueForm,
} from "@/lib/organizer/forms";
import {
  DateTimeField,
  NumberField,
  SelectField,
  SwitchField,
  TextAreaField,
  TextField,
} from "@/components/ui/form-fields";
import { FormAlert, StepHeading } from "./form-parts";

interface Props {
  organizerId: string;
  bundle: EventBundle | undefined;
  readOnly: boolean;
  onConflict: (message: string) => void;
  onSaved: (eventId: string, created: boolean) => void;
}

type InfoFields = Omit<EventInfoForm, "start_local" | "end_local">;

/**
 * Lịch diễn: mỗi đầu một ô gồm cả ngày và giờ ("YYYY-MM-DDTHH:mm"). API bắt buộc có `end_at`: "không có
 * giờ kết thúc" được lưu là 23:59 của `openEndDate`.
 */
interface Schedule {
  start: string;
  end: string;
  noEndTime: boolean;
  openEndDate: string;
}

const OPEN_END_TIME = "23:59";

function initial(bundle: EventBundle | undefined): InfoFields {
  const e = bundle?.event;
  return {
    venue_id: e?.venue_id ?? "",
    title: e?.title ?? "",
    description: e?.description ?? "",
  };
}

const dateOf = (local: string) => local.slice(0, 10);

function initialSchedule(bundle: EventBundle | undefined): Schedule {
  const e = bundle?.event;
  if (!e) return { start: "", end: "", noEndTime: false, openEndDate: "" };
  const end = utcToVnLocal(e.end_at);
  const noEndTime = end.endsWith(`T${OPEN_END_TIME}`);
  return {
    start: utcToVnLocal(e.start_at),
    end: noEndTime ? "" : end,
    noEndTime,
    openEndDate: noEndTime ? dateOf(end) : "",
  };
}

/** Đổi ngày bắt đầu thì ngày kết thúc đi theo, nếu trước đó hai đầu cùng một ngày. */
function moveStart(s: Schedule, start: string): Schedule {
  const from = dateOf(s.start);
  const to = dateOf(start);
  if (!to) return { ...s, start };
  return {
    ...s,
    start,
    end: s.end && dateOf(s.end) === from ? `${to}${s.end.slice(10)}` : s.end,
    openEndDate: s.openEndDate === from ? to : s.openEndDate,
  };
}

/** Ô ngày giờ còn trống: báo ngay tại ô, trước khi kiểm tra cả form. */
function scheduleErrors(s: Schedule): Record<string, string> {
  const out: Record<string, string> = {};
  if (!s.start) out.start_local = "Chọn đủ ngày và giờ bắt đầu";
  if (s.noEndTime && !s.openEndDate) out.end_local = "Chọn ngày kết thúc";
  if (!s.noEndTime && !s.end) {
    out.end_local = "Chọn đủ ngày và giờ kết thúc, hoặc tắt “Đặt giờ kết thúc”";
  }
  return out;
}

function toLocal(s: Schedule) {
  return {
    start_local: s.start,
    end_local: s.noEndTime ? `${s.openEndDate}T${OPEN_END_TIME}` : s.end,
  };
}

export function InfoStep({ organizerId, bundle, readOnly, onConflict, onSaved }: Props) {
  const venues = useVenues(organizerId);
  const save = useSaveEvent(organizerId);
  // Đã lưu thì version đổi nên nháp của bản cũ không đè lên dữ liệu mới.
  const scope = (part: string) =>
    readOnly
      ? null
      : `event-${part}:${bundle ? `${bundle.event.id}:${bundle.event.version}` : `new:${organizerId}`}`;
  const [form, setForm, infoDraft] = useDraftState<InfoFields>(scope("info"), () =>
    initial(bundle),
  );
  const [schedule, setSchedule, scheduleDraft] = useDraftState<Schedule>(scope("time"), () =>
    initialSchedule(bundle),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [apiError, setApiError] = useState<string | null>(null);
  const [addingVenue, setAddingVenue] = useState(false);

  const set = (field: keyof InfoFields) => (value: string) =>
    setForm((f) => ({ ...f, [field]: value }));
  const plan = (change: Partial<Schedule>) => setSchedule((current) => ({ ...current, ...change }));
  const toggleEndTime = (on: boolean) =>
    plan(
      on
        ? { noEndTime: false }
        : { noEndTime: true, openEndDate: dateOf(schedule.end) || dateOf(schedule.start) },
    );

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const missing = scheduleErrors(schedule);
    const parsed = EventInfoSchema.safeParse({ ...form, ...toLocal(schedule) });
    if (!parsed.success || Object.keys(missing).length > 0) {
      const found = parsed.success ? {} : fieldErrors(parsed.error);
      const overnight =
        dateOf(schedule.start) === dateOf(schedule.end) &&
        found.end_local === "Giờ kết thúc phải sau giờ bắt đầu";
      setErrors({
        ...found,
        ...(overnight
          ? {
              end_local:
                "Giờ kết thúc phải sau giờ bắt đầu. Sự kiện qua đêm thì chọn ngày kết thúc là hôm sau.",
            }
          : {}),
        ...missing,
      });
      return;
    }
    setErrors({});
    setApiError(null);
    const v = parsed.data;
    const fields = {
      venue_id: v.venue_id,
      title: v.title,
      description: v.description,
      start_at: vnLocalToUtc(v.start_local) ?? "",
      end_at: vnLocalToUtc(v.end_local) ?? "",
    };
    const input = bundle
      ? { id: bundle.event.id, body: { ...fields, version: bundle.event.version } }
      : { id: undefined, body: fields };
    save.mutate(input, {
      onSuccess: (event) => {
        infoDraft.clear();
        scheduleDraft.clear();
        onSaved(event.id, !bundle);
      },
      onError: (error) => {
        if (isVersionConflict(error)) onConflict(organizerErrorMessage(error));
        else setApiError(organizerErrorMessage(error));
      },
    });
  };

  const venue = venues.data?.find((item) => item.id === form.venue_id);

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-5">
      <StepHeading title="Thông tin sự kiện">
        Giờ nhập theo giờ Việt Nam. Sự kiện được lưu ở dạng bản nháp, chỉ bạn thấy cho tới khi Admin
        duyệt.
      </StepHeading>
      <DraftNotice drafts={[infoDraft, scheduleDraft]} />
      <fieldset disabled={readOnly} className="m-0 flex min-w-0 flex-col gap-5 border-0 p-0">
        <TextField
          label="Tên sự kiện"
          required
          value={form.title}
          maxLength={255}
          onChange={(e) => set("title")(e.target.value)}
          error={errors.title}
        />
        {/* Căn theo cạnh trên: chữ gợi ý/lỗi dưới ô không làm lệch nút. 1.625rem = chiều cao nhãn. */}
        <div className="flex flex-wrap items-start gap-3">
          <SelectField
            label="Địa điểm"
            required
            className="flex-[1_1_17.5rem]"
            value={form.venue_id}
            onChange={(e) => set("venue_id")(e.target.value)}
            error={errors.venue_id}
            hint={
              venue
                ? `${venue.address} · sức chứa ${venue.capacity.toLocaleString("vi-VN")}`
                : undefined
            }
          >
            <option value="">{venues.isPending ? "Đang tải địa điểm…" : "Chọn địa điểm"}</option>
            {venues.data?.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </SelectField>
          {!addingVenue ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-12 sm:mt-[1.625rem]"
              onClick={() => setAddingVenue(true)}
            >
              + Địa điểm mới
            </Button>
          ) : null}
        </div>
        {venues.isError ? (
          <div className="flex flex-wrap items-center gap-3">
            <FormAlert message="Lỗi: chưa tải được địa điểm." />
            <Button type="button" variant="outline" size="sm" onClick={() => void venues.refetch()}>
              Thử lại
            </Button>
          </div>
        ) : null}
        {addingVenue && !readOnly ? (
          <NewVenue
            organizerId={organizerId}
            onCancel={() => setAddingVenue(false)}
            onCreated={(venueId) => {
              set("venue_id")(venueId);
              setAddingVenue(false);
            }}
          />
        ) : null}
        <TextAreaField
          label="Mô tả"
          value={form.description}
          maxLength={10000}
          onChange={(e) => set("description")(e.target.value)}
          error={errors.description}
        />
        {readOnly ? null : (
          <DescriptionDraftAssist
            title={form.title}
            venueName={venue?.name}
            current={form.description}
            onUse={set("description")}
          />
        )}
        <fieldset className="m-0 flex min-w-0 flex-col gap-4 rounded-[1.125rem] border-2 border-foreground/10 p-4 md:p-5">
          <legend className="px-1 text-sm font-bold">Lịch diễn</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            <DateTimeField
              label="Bắt đầu"
              required
              value={schedule.start}
              onChange={(v) => setSchedule((current) => moveStart(current, v))}
              error={errors.start_local}
            />
            {schedule.noEndTime ? (
              <TextField
                label="Ngày kết thúc"
                required
                type="date"
                value={schedule.openEndDate}
                min={dateOf(schedule.start) || undefined}
                onChange={(e) => plan({ openEndDate: e.target.value })}
                error={errors.end_local}
              />
            ) : (
              <DateTimeField
                label="Kết thúc"
                required
                value={schedule.end}
                min={schedule.start || undefined}
                onChange={(v) => plan({ end: v })}
                error={errors.end_local}
              />
            )}
          </div>
          <SwitchField
            label="Đặt giờ kết thúc"
            hint={
              schedule.noEndTime
                ? "Đang tắt: sự kiện không định giờ kết thúc, vé có hiệu lực tới hết ngày kết thúc."
                : "Tắt nếu sự kiện không định giờ kết thúc."
            }
            checked={!schedule.noEndTime}
            onChange={toggleEndTime}
          />
        </fieldset>
      </fieldset>
      <FormAlert message={apiError} />
      {readOnly ? null : (
        <div className="flex justify-end">
          <Button type="submit" size="lg" disabled={save.isPending}>
            {save.isPending ? "Đang lưu…" : "Lưu và tiếp: Hạng vé →"}
          </Button>
        </div>
      )}
    </form>
  );
}

/** Tạo địa điểm ngay trong bước 1. Không lồng form (HTML cấm) nên dùng nút thường. */
function NewVenue({
  organizerId,
  onCancel,
  onCreated,
}: {
  organizerId: string;
  onCancel: () => void;
  onCreated: (venueId: string) => void;
}) {
  const create = useCreateVenue(organizerId);
  const [form, setForm, draft] = useDraftState<VenueForm>(`venue-new:${organizerId}`, {
    name: "",
    address: "",
    capacity: "",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [apiError, setApiError] = useState<string | null>(null);

  const submit = () => {
    const parsed = VenueFormSchema.safeParse(form);
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    setApiError(null);
    create.mutate(parsed.data, {
      onSuccess: (venue) => {
        draft.clear();
        onCreated(venue.id);
      },
      onError: (error) => setApiError(organizerErrorMessage(error)),
    });
  };

  return (
    <div
      role="group"
      aria-label="Địa điểm mới"
      className="flex flex-col gap-4 rounded-[1.125rem] border-2 border-dashed border-foreground/30 p-4"
    >
      <b className="text-lg">Địa điểm mới</b>
      <DraftNotice drafts={[draft]} />
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1.5fr)_minmax(0,0.8fr)]">
        <TextField
          label="Tên địa điểm"
          required
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          error={errors.name}
        />
        <TextField
          label="Địa chỉ"
          required
          value={form.address}
          onChange={(e) => setForm({ ...form, address: e.target.value })}
          error={errors.address}
        />
        <NumberField
          label="Sức chứa"
          required
          min={1}
          value={form.capacity}
          onChange={(e) => setForm({ ...form, capacity: e.target.value })}
          error={errors.capacity}
        />
      </div>
      <FormAlert message={apiError} />
      <div className="flex flex-wrap gap-3">
        <Button type="button" size="sm" onClick={submit} disabled={create.isPending}>
          {create.isPending ? "Đang lưu…" : "Lưu địa điểm"}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={onCancel}>
          Hủy
        </Button>
      </div>
    </div>
  );
}
