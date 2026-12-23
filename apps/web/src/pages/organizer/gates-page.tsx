import { useState, type FormEvent } from "react";
import { DoorOpen, Ticket, UserPlus, X } from "lucide-react";
import { Link } from "react-router-dom";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { TextField } from "@/components/ui/form-fields";
import { EmptyState, Panel } from "@/components/ui/panel";
import type { OrgEvent } from "@/lib/organizer/api";
import {
  gateErrorMessage,
  useAssignRemainingTickets,
  useAssignStaff,
  useCreateGate,
  useGates,
  useUnassignStaff,
  type Gate,
} from "@/lib/organizer/gates";
import { useStaff, type StaffMember } from "@/lib/organizer/staff";
import { QueryState } from "../admin/admin-layout";
import { EventScope } from "./event-scope";
import { useOrganizer } from "./organizer-context";

// Cổng soát vé của từng sự kiện: tạo cổng, phân công nhân viên, đưa vé đã bán vào cổng.

export function OrganizerGatesPage() {
  return (
    <EventScope
      title="Cổng soát vé"
      accepts={(event) => event.status === "APPROVED" || event.status === "PUBLISHED"}
      empty="Chưa có sự kiện nào đã được duyệt. Cổng soát vé mở sau khi sự kiện được duyệt."
    >
      {(event) => <EventGates event={event} />}
    </EventScope>
  );
}

function EventGates({ event }: { event: OrgEvent }) {
  const { organizerId } = useOrganizer();
  const gates = useGates(organizerId, event.id);
  const staff = useStaff(organizerId);
  return (
    <QueryState query={gates}>
      {({ gates: items, unassigned }) => (
        <div className="flex flex-col gap-5">
          <p role="status" className="m-0 font-semibold">
            {unassigned > 0
              ? `${unassigned} vé đã bán chưa có cổng nên chưa soát được.`
              : "Mọi vé đã bán đều đã có cổng."}
          </p>
          <p className="m-0 text-sm text-muted-foreground">
            Mỗi vé chỉ thuộc một cổng và không đổi được. Vé bán sau khi gán thì quay lại đây gán
            tiếp.
          </p>
          {items.length === 0 ? (
            <EmptyState>Sự kiện chưa có cổng nào. Tạo cổng đầu tiên ở bên dưới.</EmptyState>
          ) : (
            items.map((gate) => (
              <GateCard
                key={gate.id}
                eventId={event.id}
                gate={gate}
                unassigned={unassigned}
                staff={staff.data}
              />
            ))
          )}
          {staff.data?.length === 0 ? (
            <p className="m-0">
              Chưa có nhân viên soát vé.{" "}
              <Link to="/organizer/staff" className="font-bold text-link underline">
                Thêm nhân viên
              </Link>{" "}
              rồi quay lại phân công.
            </p>
          ) : null}
          {staff.isError ? <Alert>Lỗi: chưa tải được danh sách nhân viên.</Alert> : null}
          <NewGate eventId={event.id} first={items.length === 0} />
        </div>
      )}
    </QueryState>
  );
}

function NewGate({ eventId, first }: { eventId: string; first: boolean }) {
  const { organizerId } = useOrganizer();
  const create = useCreateGate(organizerId, eventId);
  const [name, setName] = useState(first ? "Cổng chính" : "");
  const [error, setError] = useState<string>();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      setError("Nhập tên cổng");
      return;
    }
    setError(undefined);
    create.mutate(name.trim(), { onSuccess: () => setName("") });
  };
  return (
    <Panel title="Thêm cổng">
      <form noValidate onSubmit={submit} className="flex max-w-xl flex-col gap-3">
        <TextField
          label="Tên cổng"
          value={name}
          maxLength={100}
          onChange={(e) => setName(e.target.value)}
          error={error}
        />
        {create.isError ? <Alert>{gateErrorMessage(create.error)}</Alert> : null}
        <Button type="submit" className="self-start" disabled={create.isPending}>
          <DoorOpen aria-hidden="true" />
          {create.isPending ? "Đang tạo…" : "Tạo cổng"}
        </Button>
      </form>
    </Panel>
  );
}

function GateCard({
  eventId,
  gate,
  unassigned,
  staff,
}: {
  eventId: string;
  gate: Gate;
  unassigned: number;
  /** undefined khi chưa tải xong: chưa kết luận được ai đã bị gỡ. */
  staff: StaffMember[] | undefined;
}) {
  const { organizerId } = useOrganizer();
  const assign = useAssignStaff(organizerId, eventId);
  const unassign = useUnassignStaff(organizerId, eventId);
  const tickets = useAssignRemainingTickets(organizerId, eventId);
  const [picked, setPicked] = useState("");
  const free = (staff ?? []).filter((member) => !gate.staff_user_ids.includes(member.user_id));
  // Một nhân viên thì chọn sẵn, đỡ một lần bấm.
  const staffId = free.some((member) => member.user_id === picked)
    ? picked
    : free.length === 1
      ? free[0].user_id
      : "";
  const email = (id: string) =>
    staff === undefined
      ? "Nhân viên"
      : (staff.find((member) => member.user_id === id)?.email ??
        "Nhân viên đã gỡ khỏi ban tổ chức");
  const failure = assign.error ?? unassign.error ?? tickets.error;

  return (
    <Panel title={gate.name} description={`${gate.ticket_count} vé`}>
      {gate.staff_user_ids.length === 0 ? (
        <p className="m-0 text-muted-foreground">Chưa phân công nhân viên.</p>
      ) : (
        <ul
          aria-label={`Nhân viên ở ${gate.name}`}
          className="m-0 flex list-none flex-col gap-2 p-0"
        >
          {gate.staff_user_ids.map((id) => (
            <li key={id} className="flex flex-wrap items-center justify-between gap-3">
              <b className="min-w-0 truncate">{email(id)}</b>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={unassign.isPending}
                aria-label={`Rút ${email(id)} khỏi ${gate.name}`}
                onClick={() => unassign.mutate({ gateId: gate.id, staffId: id })}
              >
                <X aria-hidden="true" />
                Rút
              </Button>
            </li>
          ))}
        </ul>
      )}
      {free.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label={`Chọn nhân viên cho ${gate.name}`}
            value={staffId}
            onChange={(e) => setPicked(e.target.value)}
            className="h-11 max-w-full cursor-pointer rounded-full border-2 border-foreground/15 bg-card px-4 font-bold text-card-foreground outline-none transition-colors hover:border-emphasis focus-visible:ring-[3px] focus-visible:ring-ring"
          >
            <option value="">Chọn nhân viên…</option>
            {free.map((member) => (
              <option key={member.user_id} value={member.user_id}>
                {member.email}
              </option>
            ))}
          </select>
          <Button
            type="button"
            variant="outline"
            disabled={!staffId || assign.isPending}
            onClick={() => assign.mutate({ gateId: gate.id, staffId })}
          >
            <UserPlus aria-hidden="true" />
            {assign.isPending ? "Đang phân công…" : "Phân công"}
          </Button>
        </div>
      ) : null}
      {unassigned > 0 ? (
        <Button
          type="button"
          className="self-start"
          disabled={tickets.isPending}
          onClick={() => tickets.mutate(gate.id)}
        >
          <Ticket aria-hidden="true" />
          {tickets.isPending ? "Đang gán vé…" : `Gán ${unassigned} vé vào ${gate.name}`}
        </Button>
      ) : null}
      {failure ? <Alert>{gateErrorMessage(failure)}</Alert> : null}
    </Panel>
  );
}
