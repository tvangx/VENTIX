import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { identityApi } from "@/lib/api";
import { useAccount } from "@/lib/auth/account";
import { ME_QUERY_KEY } from "@/lib/auth/auth-api";

const newKey = () => ({ "Idempotency-Key": crypto.randomUUID() });

/** Đăng ký ban tổ chức (UC-02): gửi thông tin, gửi giấy phép, rồi chờ duyệt. */
export function ApplyOrganizer() {
  // API không có "hồ sơ của tôi" nên nhớ mã hồ sơ trên máy này.
  const storageKey = `ventix:organizer-application:${useAccount()}`;
  const [id, setId] = useState(() => localStorage.getItem(storageKey));
  const queryClient = useQueryClient();
  const application = useQuery({
    queryKey: ["organizer-application", id],
    enabled: id !== null,
    staleTime: 0,
    queryFn: async () => {
      const path = { organizerId: id ?? "" };
      const data = await identityApi.get("/v1/organizer-applications/{organizerId}", { path });
      // Vừa được duyệt: tải lại quyền để vào hậu trường.
      if (data.status === "APPROVED") {
        void queryClient.invalidateQueries({ queryKey: ME_QUERY_KEY });
      }
      return data;
    },
  });
  const send = useMutation({
    mutationFn: async (form: FormData) => {
      if (id === null) {
        const created = await identityApi.post("/v1/organizer-applications", {
          body: {
            company_name: String(form.get("company_name")).trim(),
            tax_code: String(form.get("tax_code")).trim() || undefined,
          },
          headers: newKey(),
        });
        localStorage.setItem(storageKey, created.id);
        setId(created.id);
        return;
      }
      form.set("doc_type", "BUSINESS_LICENSE");
      await identityApi.post("/v1/organizer-applications/{organizerId}/documents", {
        path: { organizerId: id },
        body: form,
        headers: newKey(),
      });
      await application.refetch();
    },
  });

  if (id !== null && !application.data && !application.isError) {
    return <p role="status">Đang tải hồ sơ…</p>;
  }
  if (id !== null && (application.isError || application.data?.status !== "PENDING")) {
    const rejected = application.data?.status === "REJECTED";
    return (
      <>
        <p className="m-0 text-lg">
          {rejected ? "Hồ sơ đăng ký đã bị từ chối." : "Chưa mở được hồ sơ đăng ký."}
        </p>
        <Button
          type="button"
          onClick={() => {
            if (!rejected) return void application.refetch();
            localStorage.removeItem(storageKey);
            setId(null);
          }}
        >
          {rejected ? "Đăng ký lại" : "Thử lại"}
        </Button>
      </>
    );
  }
  if (application.data?.documents.length) {
    return (
      <>
        <p className="m-0 text-lg">Hồ sơ đã gửi, đang chờ duyệt.</p>
        <Button type="button" variant="outline" onClick={() => void application.refetch()}>
          Kiểm tra lại
        </Button>
      </>
    );
  }
  return (
    <form
      key={id}
      className="flex w-full max-w-md flex-col gap-5"
      onSubmit={(event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        send.mutate(new FormData(event.currentTarget));
      }}
    >
      {id === null ? (
        <>
          <p className="m-0 text-lg">Đăng ký ban tổ chức để tạo sự kiện.</p>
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
          hint="PDF, PNG hoặc JPEG, tối đa 1 MB."
          name="file"
          type="file"
          accept="application/pdf,image/png,image/jpeg"
          required
        />
      )}
      {send.isError ? (
        <p role="alert" className="m-0 font-bold">
          Lỗi: chưa gửi được. Kiểm tra thông tin rồi thử lại.
        </p>
      ) : null}
      <Button type="submit" size="lg" className="self-start" disabled={send.isPending}>
        {id === null ? "Tiếp tục" : "Gửi hồ sơ"}
      </Button>
    </form>
  );
}
