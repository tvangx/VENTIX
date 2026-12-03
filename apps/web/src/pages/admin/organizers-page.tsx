import { Button } from "@/components/ui/button";
import { useDecideOrganizer, useOrganizerProfile, usePendingOrganizers } from "@/lib/admin";
import { identityApi, type IdentitySchemas } from "@/lib/api";
import { formatDateTime } from "@/lib/catalog/format";
import { ActionError, AdminPage, QueryState } from "./admin-layout";

type Application = IdentitySchemas["schemas"]["ApplicationResponseDto"];

export function AdminOrganizersPage() {
  return (
    <AdminPage title="Duyệt" emphasis="ban tổ chức">
      <QueryState query={usePendingOrganizers()}>
        {(items) =>
          items.length === 0 ? (
            <p className="m-0 text-lg">Không có hồ sơ nào chờ duyệt.</p>
          ) : (
            <ul aria-label="Hồ sơ chờ duyệt" className="m-0 flex list-none flex-col gap-4 p-0">
              {items.map((item) => (
                <ApplicationCard key={item.id} application={item} />
              ))}
            </ul>
          )
        }
      </QueryState>
    </AdminPage>
  );
}

function ApplicationCard({ application }: { application: Application }) {
  const { id, version } = application;
  const documents = useOrganizerProfile(id).data?.documents;
  const decide = useDecideOrganizer();
  const openDocument = async (documentId: string) => {
    // Mở tab ngay lúc bấm: trình duyệt chặn tab mở sau khi chờ server.
    const tab = window.open("", "_blank");
    if (!tab) return;
    tab.opener = null;
    try {
      const { url } = await identityApi.get(
        "/v1/organizer-applications/{organizerId}/documents/{documentId}/download",
        { path: { organizerId: id, documentId } },
      );
      tab.location.replace(url);
    } catch {
      tab.close();
    }
  };
  return (
    <li className="flex flex-col items-start gap-3 bg-card p-5 text-card-foreground">
      <h2 className="m-0 text-2xl font-extrabold break-words">{application.company_name}</h2>
      <p className="m-0">
        Mã số thuế: {application.tax_code ?? "không có"} · Gửi{" "}
        {formatDateTime(application.created_at)}
      </p>
      {documents?.map((document) => (
        <Button
          key={document.id}
          type="button"
          variant="link"
          className="h-11 px-0"
          onClick={() => void openDocument(document.id)}
        >
          Xem giấy phép
        </Button>
      ))}
      {documents?.length === 0 ? <p className="m-0 font-bold">Chưa có giấy phép.</p> : null}
      <ActionError show={decide.isError} />
      <div className="flex gap-3">
        <Button
          type="button"
          variant="outline"
          disabled={decide.isPending}
          onClick={() => decide.mutate({ organizerId: id, version, decision: "REJECTED" })}
        >
          Từ chối
        </Button>
        <Button
          type="button"
          disabled={decide.isPending || !documents?.length}
          onClick={() => decide.mutate({ organizerId: id, version, decision: "APPROVED" })}
        >
          Duyệt
        </Button>
      </div>
    </li>
  );
}
