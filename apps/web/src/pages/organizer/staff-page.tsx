import { useState, type FormEvent } from "react";
import { Trash2, UserPlus } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { DraftNotice } from "@/components/ui/draft-notice";
import { EmptyState, Panel } from "@/components/ui/panel";
import { formatDate } from "@/lib/catalog/format";
import { useDraftState } from "@/lib/draft";
import {
  staffErrorMessage,
  useGrantStaff,
  useRevokeStaff,
  useStaff,
  type StaffMember,
} from "@/lib/organizer/staff";
import { QueryState } from "../admin/admin-layout";
import { useOrganizer } from "./organizer-context";
import { TextField } from "@/components/ui/form-fields";
import { PagedList } from "@/components/ui/paged-list";

// Nhân viên soát vé của ban tổ chức: danh sách, thêm theo email (tài khoản phải có sẵn), gỡ.

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function OrganizerStaffPage() {
  const { organizerId } = useOrganizer();
  const staff = useStaff(organizerId);
  return (
    <section className="flex w-full flex-col gap-6">
      <div className="flex flex-col gap-2 border-b border-foreground/10 pb-5">
        <h1 className="m-0 text-[2.5rem] leading-[0.95] font-extrabold tracking-[-0.05em] md:text-[3.5rem]">
          Nhân <span className="font-serif font-medium text-emphasis italic">viên</span>
        </h1>
        <p className="m-0 text-muted-foreground">
          Người được thêm sẽ soát vé bằng ứng dụng check-in. Họ cần có tài khoản VENTIX trước. Mỗi
          người chỉ làm nhân viên cho một ban tổ chức.
        </p>
      </div>
      <AddStaff organizerId={organizerId} />
      <QueryState query={staff}>
        {(items) =>
          items.length === 0 ? (
            <EmptyState>Chưa có nhân viên nào.</EmptyState>
          ) : (
            <PagedList items={items} label="nhân viên">
              {(visible) => (
                <ul
                  aria-label="Nhân viên"
                  className="m-0 flex list-none flex-col divide-y divide-foreground/10 overflow-hidden rounded-[1.125rem] border border-foreground/12 bg-card p-0 text-card-foreground"
                >
                  {visible.map((member) => (
                    <li key={member.user_id}>
                      <StaffRow organizerId={organizerId} member={member} />
                    </li>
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

function AddStaff({ organizerId }: { organizerId: string }) {
  const grant = useGrantStaff(organizerId);
  const [email, setEmail, draft] = useDraftState(`staff-new:${organizerId}`, "");
  const [error, setError] = useState<string>();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const value = email.trim().toLowerCase();
    if (!EMAIL_RE.test(value)) {
      setError("Nhập email hợp lệ");
      return;
    }
    setError(undefined);
    grant.mutate(value, { onSuccess: draft.discard });
  };
  return (
    <Panel title="Thêm nhân viên">
      <form noValidate onSubmit={submit} className="flex max-w-xl flex-col gap-3">
        <DraftNotice drafts={[draft]} />
        <TextField
          label="Email của nhân viên"
          type="email"
          value={email}
          maxLength={254}
          onChange={(e) => setEmail(e.target.value)}
          error={error}
        />
        {grant.isError ? <Alert>{staffErrorMessage(grant.error)}</Alert> : null}
        <Button type="submit" className="self-start" disabled={grant.isPending}>
          <UserPlus aria-hidden="true" />
          {grant.isPending ? "Đang thêm…" : "Thêm nhân viên"}
        </Button>
      </form>
    </Panel>
  );
}

function StaffRow({ organizerId, member }: { organizerId: string; member: StaffMember }) {
  const revoke = useRevokeStaff(organizerId);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
      <span className="flex min-w-0 flex-col">
        <b className="truncate">{member.email}</b>
        <span className="text-sm text-muted-foreground">Thêm {formatDate(member.created_at)}</span>
      </span>
      <div className="flex flex-col items-end gap-1">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={revoke.isPending}
          aria-label={`Gỡ ${member.email}`}
          onClick={() => revoke.mutate(member.user_id)}
        >
          <Trash2 aria-hidden="true" />
          {revoke.isPending ? "Đang gỡ…" : "Gỡ"}
        </Button>
        {revoke.isError ? (
          <span role="alert" className="text-sm font-bold">
            {staffErrorMessage(revoke.error)}
          </span>
        ) : null}
      </div>
    </div>
  );
}
