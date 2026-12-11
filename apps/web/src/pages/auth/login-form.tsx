import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { LockKeyhole, Mail } from "lucide-react";
import { Field } from "@/components/ui/field";
import { identityApi } from "@/lib/api";
import { login } from "@/lib/auth/auth-api";
import { homeForRoles } from "@/lib/auth/redirect";
import { loginSchema } from "@/lib/auth/validation";
import { FormAlert } from "./form-alert";
import { useAuthForm } from "./use-auth-form";

export function LoginForm({ next }: { next: string }) {
  const navigate = useNavigate();
  const { errors, formError, pending, onSubmit } = useAuthForm({
    schema: loginSchema,
    submit: async (credentials) => {
      await login(credentials);
      // Có `next` hợp lệ thì quay lại đó; không thì về trang theo vai trò (lỗi tra cứu → trang chủ).
      let target = next;
      if (next === "/") {
        target = await identityApi.get("/v1/auth/me").then(homeForRoles, () => "/");
      }
      navigate(target, { replace: true });
    },
  });

  return (
    <form
      noValidate
      onSubmit={onSubmit}
      aria-busy={pending}
      className="flex flex-col gap-[1.125rem]"
    >
      <Field
        label="Email"
        name="email"
        type="email"
        icon={Mail}
        autoComplete="email"
        inputMode="email"
        placeholder="ban@vidu.vn"
        error={errors.email}
      />
      <Field
        label="Mật khẩu"
        name="password"
        type="password"
        icon={LockKeyhole}
        autoComplete="current-password"
        error={errors.password}
      />
      <FormAlert message={formError} />
      <Button type="submit" size="lg" className="h-[3.875rem] text-lg" disabled={pending}>
        {pending ? "Đang vào…" : "Vào cửa →"}
      </Button>
    </form>
  );
}
