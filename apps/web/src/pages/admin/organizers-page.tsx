import { FileText, FileWarning } from "lucide-react";
import { Badge, EmptyState, InfoGrid, Panel } from "@/components/ui/panel";
import { Button } from "@/components/ui/button";
import { useDecideOrganizer, useOrganizerProfile, usePendingOrganizers } from "@/lib/admin";
import { identityApi, type IdentitySchemas } from "@/lib/api";
import { formatDateTime } from "@/lib/catalog/format";
import { ActionError, AdminPage, QueryState } from "./admin-layout";

type Application = IdentitySchemas["schemas"]["ApplicationResponseDto"];

export function AdminOrganizersPage() {
  return (
    <AdminPage
      title="Duyệt"
      emphasis="ban tổ chức"
      description="Xem giấy phép kinh doanh trước khi duyệt. Hồ sơ chưa có giấy phép thì không duyệt được."
    >
      <QueryState query={usePendingOrganizers()}>
        {(items) =>
          items.length === 0 ? (
            <EmptyState>Không có hồ sơ nào chờ duyệt.</EmptyState>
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
    <Panel as="li" interactive title={application.company_name} actions={<Badge>Chờ duyệt</Badge>}>
      <InfoGrid
        columns={3}
        items={[
          ["Mã số thuế", application.tax_code ?? "Không có"],
          ["Ngày gửi", formatDateTime(application.created_at)],
          [
            "Giấy phép",
            documents === undefined ? (
              "…"
            ) : documents.length === 0 ? (
              <span className="inline-flex items-center gap-1.5">
                <FileWarning aria-hidden="true" className="size-4" />
                Chưa có giấy phép.
              </span>
            ) : (
              <span className="flex flex-col items-start">
                {documents.map((document) => (
                  <Button
                    key={document.id}
                    type="button"
                    variant="link"
                    className="h-8 px-0"
                    onClick={() => void openDocument(document.id)}
                  >
                    <FileText aria-hidden="true" />
                    Xem giấy phép
                  </Button>
                ))}
              </span>
            ),
          ],
        ]}
      />
      <ActionError show={decide.isError} />
      <div className="flex flex-wrap justify-end gap-3">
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
    </Panel>
  );
}
