import { Alert } from "@/components/ui/alert";
import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { DraftNotice } from "@/components/ui/draft-notice";
import { Field } from "@/components/ui/field";
import { identityApi, toProblem } from "@/lib/api";
import { useAccount } from "@/lib/auth/account";
import { ME_QUERY_KEY } from "@/lib/auth/auth-api";
import { useFormDraft } from "@/lib/draft";

const newKey = () => ({ "Idempotency-Key": crypto.randomUUID() });

function applyError(error: unknown): string {
  return toProblem(error)?.code === "ORGANIZER_APPLICATION_PENDING"
    ? "Bạn đã có hồ sơ đang chờ duyệt. Đã tải lại hồ sơ của bạn."
    : "Lỗi: chưa gửi được. Kiểm tra thông tin rồi thử lại.";
}

/**
 * Đăng ký ban tổ chức (UC-02): gửi thông tin, gửi giấy phép, rồi chờ duyệt.
 * Hồ sơ của tôi lấy từ server (`GET /v1/organizer-applications/me`, mới nhất trước), không nhớ trên máy.
 */
export function ApplyOrganizer() {
  const account = useAccount();
  const queryClient = useQueryClient();
  const draft = useFormDraft("apply-organizer");
  const mine = useQuery({
    queryKey: ["organizer-application", "me", account],
    staleTime: 0,
    queryFn: async () => {
      const { data } = await identityApi.get("/v1/organizer-applications/me");
      // Vừa được duyệt: tải lại quyền để vào hậu trường.
      if (data[0]?.status === "APPROVED") {
        void queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
      }
      return data;
    },
  });
  // Người dùng bấm "Đăng ký lại" sau khi hồ sơ bị từ chối.
  const [reapply, setReapply] = useState(false);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["organizer-application"] });
  const send = useMutation({
    mutationFn: async (input: { applicationId: string | null; form: FormData }) => {
      const { applicationId, form } = input;
      if (applicationId === null) {
        await identityApi.post("/v1/organizer-applications", {
          body: {
            company_name: String(form.get("company_name")).trim(),
            tax_code: String(form.get("tax_code")).trim() || undefined,
          },
          headers: newKey(),
        });
        draft.clear();
        setReapply(false);
        return;
      }
      // API nhận một tệp mỗi lần: giấy phép nhiều trang/nhiều tệp thì gửi lần lượt từng tệp.
      const files = form.getAll("file").filter((f): f is File => f instanceof File && f.size > 0);
      for (const file of files) {
        const body = new FormData();
        body.set("doc_type", "BUSINESS_LICENSE");
        body.set("file", file);
        await identityApi.post("/v1/organizer-applications/{organizerId}/documents", {
          path: { organizerId: applicationId },
          body,
          headers: newKey(),
        });
      }
    },
    // Kể cả khi lỗi (ví dụ 409 đã có hồ sơ chờ duyệt) cũng tải lại để hiện đúng trạng thái.
    onSettled: refresh,
  });

  if (mine.isPending) return <p role="status">Đang tải hồ sơ…</p>;
  if (mine.isError) {
    return (
      <>
        <p className="m-0 text-lg">Chưa mở được hồ sơ đăng ký.</p>
        <Button type="button" onClick={() => void mine.refetch()}>
          Thử lại
        </Button>
      </>
    );
  }

  const latest = mine.data[0];
  if (latest?.status === "REJECTED" && !reapply) {
    return (
      <>
        <p className="m-0 text-lg">Hồ sơ đăng ký “{latest.company_name}” đã bị từ chối.</p>
        <Button type="button" onClick={() => setReapply(true)}>
          Đăng ký lại
        </Button>
      </>
    );
  }
  if (latest?.status === "PENDING" && latest.documents.length > 0) {
    return (
      <>
        <p className="m-0 text-lg">Hồ sơ đã gửi, đang chờ duyệt.</p>
        <p className="m-0 text-muted-foreground">Tổ chức: {latest.company_name}</p>
        <Button type="button" variant="outline" onClick={() => void mine.refetch()}>
          Kiểm tra lại
        </Button>
      </>
    );
  }
  // Đã có hồ sơ chờ duyệt nhưng chưa có giấy phép thì bổ sung giấy phép; ngược lại tạo hồ sơ mới.
  const applicationId = latest?.status === "PENDING" ? latest.id : null;
  return (
    <form
      key={applicationId ?? "new"}
      {...draft.formProps}
      className="flex w-full max-w-md flex-col gap-5"
      onSubmit={(event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        send.mutate({ applicationId, form: new FormData(event.currentTarget) });
      }}
    >
      {applicationId === null ? (
        <>
          <p className="m-0 text-lg">Đăng ký ban tổ chức để tạo sự kiện.</p>
          <DraftNotice drafts={[draft]} />
          <Field
            label="Tên tổ chức"
            name="company_name"
            required
            pattern=".*\S.*"
            maxLength={255}
          />
          <Field label="Mã số thuế (nếu có)" name="tax_code" maxLength={32} />
        </>
      ) : (
        <Field
          label="Giấy phép kinh doanh"
          hint="Chọn được nhiều tệp (PDF, PNG hoặc JPEG), mỗi tệp tối đa 1 MB."
          name="file"
          type="file"
          multiple
          accept="application/pdf,image/png,image/jpeg"
          required
        />
      )}
      {send.isError ? <Alert>{applyError(send.error)}</Alert> : null}
      <Button type="submit" size="lg" className="self-start" disabled={send.isPending}>
        {applicationId === null ? "Tiếp tục" : "Gửi hồ sơ"}
      </Button>
    </form>
  );
}
