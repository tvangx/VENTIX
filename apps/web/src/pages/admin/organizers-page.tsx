import { useState } from "react";
import { FileText, FileWarning } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Badge, EmptyState, InfoGrid, Panel } from "@/components/ui/panel";
import { Button } from "@/components/ui/button";
import { PagedList } from "@/components/ui/paged-list";
import { useDecideOrganizer, useOrganizerProfile, usePendingOrganizers } from "@/lib/admin";
import { identityApi, type IdentitySchemas } from "@/lib/api";
import { formatDateTime } from "@/lib/catalog/format";
import { ActionError, AdminPage, QueryState } from "./admin-layout";

type Application = IdentitySchemas["schemas"]["ApplicationResponseDto"];

type Decision = "APPROVED" | "REJECTED";
const DECISION_LABEL: Record<Decision, string> = { APPROVED: "Đã duyệt", REJECTED: "Đã từ chối" };

/** Hồ sơ chờ duyệt. Duyệt / từ chối xong, hồ sơ vẫn ở lại (đổi trạng thái) kèm thông báo kết quả. */
export function AdminOrganizersPage() {
  const [decided, setDecided] = useState<ReadonlyMap<string, Application>>(new Map());
  const [notice, setNotice] = useState<string | null>(null);
  const onDecided = (application: Application, status: Decision) => {
    setDecided((all) => new Map(all).set(application.id, { ...application, status }));
    setNotice(
      status === "APPROVED"
        ? `Đã duyệt ban tổ chức “${application.company_name}”.`
        : `Đã từ chối hồ sơ “${application.company_name}”.`,
    );
  };
  return (
    <AdminPage title="Duyệt" emphasis="ban tổ chức">
      {notice ? <Alert tone="success">{notice}</Alert> : null}
      <QueryState query={usePendingOrganizers()}>
        {(pending) => {
          const items = [
            ...pending,
            ...[...decided.values()].filter((done) => !pending.some((p) => p.id === done.id)),
          ];
          return items.length === 0 ? (
            <EmptyState>Không có hồ sơ nào chờ duyệt.</EmptyState>
          ) : (
            <PagedList items={items} label="hồ sơ">
              {(visible) => (
                <ul aria-label="Hồ sơ chờ duyệt" className="m-0 flex list-none flex-col gap-4 p-0">
                  {visible.map((item) => (
                    <ApplicationCard
                      key={item.id}
                      application={decided.get(item.id) ?? item}
                      onDecided={onDecided}
                    />
                  ))}
                </ul>
              )}
            </PagedList>
          );
        }}
      </QueryState>
    </AdminPage>
  );
}

function ApplicationCard({
  application,
  onDecided,
}: {
  application: Application;
  onDecided: (application: Application, status: Decision) => void;
}) {
  const { id, version } = application;
  const status = application.status === "PENDING" ? null : application.status;
  const documents = useOrganizerProfile(id).data?.documents;
  const decide = useDecideOrganizer();
  // mutateAsync: danh sách tải lại có thể dựng lại thẻ; kết quả vẫn báo về trang. Lỗi hiện qua isError.
  const send = (decision: Decision) =>
    void decide
      .mutateAsync({ organizerId: id, version, decision })
      .then(() => onDecided(application, decision))
      .catch(() => undefined);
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
    <Panel
      as="li"
      interactive
      title={application.company_name}
      actions={
        status ? (
          <Badge tone={status === "APPROVED" ? "positive" : "muted"}>
            {DECISION_LABEL[status]}
          </Badge>
        ) : (
          <Badge>Chờ duyệt</Badge>
        )
      }
    >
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
      {status ? null : (
        <div className="flex flex-wrap justify-end gap-3">
          <Button
            type="button"
            variant="outline"
            disabled={decide.isPending}
            onClick={() => send("REJECTED")}
          >
            Từ chối
          </Button>
          <Button
            type="button"
            disabled={decide.isPending || !documents?.length}
            onClick={() => send("APPROVED")}
          >
            Duyệt
          </Button>
        </div>
      )}
    </Panel>
  );
}
