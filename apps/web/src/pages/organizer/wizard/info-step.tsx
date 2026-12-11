import { useState, type FormEvent } from "react";
import { DescriptionDraftAssist } from "@/components/ai/organizer-ai";
import { Button } from "@/components/ui/button";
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
  FormAlert,
  NumberField,
  SelectField,
  StepHeading,
  SwitchField,
  TextAreaField,
  TimeField,
  TextField,
} from "./form-parts";

interface Props {
  organizerId: string;
  bundle: EventBundle | undefined;
  readOnly: boolean;
  onConflict: (message: string) => void;
  onSaved: (eventId: string, created: boolean) => void;
}

type InfoFields = Omit<EventInfoForm, "start_local" | "end_local">;

/**
 * Lịch diễn tách ngày và giờ. Ngày kết thúc đi theo ngày bắt đầu (sự kiện trong ngày chỉ cần nhập giờ)
 * cho tới khi organizer tự đổi ngày kết thúc (sự kiện nhiều ngày hoặc qua đêm).
 * API bắt buộc có `end_at`: "không có giờ kết thúc" được lưu là 23:59 của ngày kết thúc.
 */
interface Schedule {
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
  noEndTime: boolean;
  /** Ngày kết thúc còn đi theo ngày bắt đầu. */
  endLinked: boolean;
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

function initialSchedule(bundle: EventBundle | undefined): Schedule {
  const e = bundle?.event;
  if (!e) {
    return {
      startDate: "",
      startTime: "",
      endDate: "",
      endTime: "",
      noEndTime: false,
      endLinked: true,
    };
  }
  const [startDate = "", startTime = ""] = utcToVnLocal(e.start_at).split("T");
  const [endDate = "", endTime = ""] = utcToVnLocal(e.end_at).split("T");
  return {
    startDate,
    startTime,
    endDate,
    endTime: endTime === OPEN_END_TIME ? "" : endTime,
    noEndTime: endTime === OPEN_END_TIME,
    endLinked: startDate === endDate,
  };
}

/** Lỗi ở từng ô ngày/giờ trước khi ghép thành thời điểm. */
function scheduleErrors(s: Schedule): Record<string, string> {
  const out: Record<string, string> = {};
  if (!s.startDate) out.start_date = "Chọn ngày bắt đầu";
  if (!s.startTime) out.start_time = "Nhập giờ bắt đầu";
  if (!s.endDate) out.end_date = "Chọn ngày kết thúc";
  if (!s.noEndTime && !s.endTime) {
    out.end_time = "Nhập giờ kết thúc, hoặc tắt “Đặt giờ kết thúc”";
  }
  return out;
}

function toLocal(s: Schedule) {
  return {
    start_local: `${s.startDate}T${s.startTime}`,
    end_local: `${s.endDate}T${s.noEndTime ? OPEN_END_TIME : s.endTime}`,
  };
}

export function InfoStep({ organizerId, bundle, readOnly, onConflict, onSaved }: Props) {
  const venues = useVenues(organizerId);
  const save = useSaveEvent(organizerId);
  const [form, setForm] = useState<InfoFields>(() => initial(bundle));
  const [schedule, setSchedule] = useState<Schedule>(() => initialSchedule(bundle));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [apiError, setApiError] = useState<string | null>(null);
  const [addingVenue, setAddingVenue] = useState(false);

  const set = (field: keyof InfoFields) => (value: string) =>
    setForm((f) => ({ ...f, [field]: value }));
  const plan = (change: Partial<Schedule>) =>
    setSchedule((current) => {
      const next = { ...current, ...change };
      // Đổi ngày bắt đầu thì ngày kết thúc đi theo, trừ khi organizer đã tự chọn ngày khác.
      if (change.startDate !== undefined && next.endLinked) next.endDate = change.startDate;
      return next;
    });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const missing = scheduleErrors(schedule);
    const parsed = EventInfoSchema.safeParse({ ...form, ...toLocal(schedule) });
    if (!parsed.success || Object.keys(missing).length > 0) {
      const found = parsed.success ? {} : fieldErrors(parsed.error);
      const { start_local, end_local, ...rest } = found;
      const overnight =
        schedule.startDate === schedule.endDate &&
        end_local === "Giờ kết thúc phải sau giờ bắt đầu";
      setErrors({
        ...rest,
        ...(start_local ? { start_time: start_local } : {}),
        ...(end_local
          ? {
              end_time: overnight
                ? "Giờ kết thúc phải sau giờ bắt đầu. Sự kiện qua đêm thì chọn ngày kết thúc là hôm sau."
                : end_local,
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
      onSuccess: (event) => onSaved(event.id, !bundle),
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
      <fieldset disabled={readOnly} className="m-0 flex min-w-0 flex-col gap-5 border-0 p-0">
        <TextField
          label="Tên sự kiện"
          required
          value={form.title}
          maxLength={255}
          onChange={(e) => set("title")(e.target.value)}
          error={errors.title}
        />
        <div className="flex flex-wrap items-end gap-3">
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
            <Button type="button" variant="outline" size="sm" onClick={() => setAddingVenue(true)}>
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
            <TextField
              label="Ngày bắt đầu"
              required
              type="date"
              value={schedule.startDate}
              onChange={(e) => plan({ startDate: e.target.value })}
              error={errors.start_date}
            />
            <TimeField
              label="Giờ bắt đầu"
              required
              value={schedule.startTime}
              onChange={(v) => plan({ startTime: v })}
              error={errors.start_time}
            />
            <TextField
              label="Ngày kết thúc"
              required
              type="date"
              value={schedule.endDate}
              min={schedule.startDate || undefined}
              onChange={(e) =>
                plan({
                  endDate: e.target.value,
                  endLinked: e.target.value === schedule.startDate,
                })
              }
              error={errors.end_date}
              hint={
                schedule.endLinked && schedule.startDate
                  ? "Tự điền theo ngày bắt đầu. Đổi nếu sự kiện kéo dài nhiều ngày hoặc qua đêm."
                  : undefined
              }
            />
            {schedule.noEndTime ? (
              <div className="flex flex-col justify-end gap-1.5">
                <span className="text-sm font-semibold">Giờ kết thúc</span>
                <p className="m-0 flex h-12 items-center rounded-[0.75rem] border-2 border-dashed border-foreground/20 px-3 text-muted-foreground">
                  Không đặt · mở tới hết ngày kết thúc
                </p>
              </div>
            ) : (
              <TimeField
                label="Giờ kết thúc"
                value={schedule.endTime}
                onChange={(v) => plan({ endTime: v })}
                error={errors.end_time}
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
            onChange={(on) => plan({ noEndTime: !on })}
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
  const [form, setForm] = useState<VenueForm>({ name: "", address: "", capacity: "" });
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
      onSuccess: (venue) => onCreated(venue.id),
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
