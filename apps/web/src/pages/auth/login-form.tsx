import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { LockKeyhole, Mail } from "lucide-react";
import { Field } from "@/components/ui/field";
import { login } from "@/lib/auth/auth-api";
import { loginSchema } from "@/lib/auth/validation";
import { FormAlert } from "./form-alert";
import { useAuthForm } from "./use-auth-form";

export function LoginForm({ next }: { next: string }) {
  const navigate = useNavigate();
  const { errors, formError, pending, onSubmit } = useAuthForm({
    schema: loginSchema,
    submit: async (credentials) => {
      await login(credentials);
      // Không có `next` thì mọi vai trò đều về trang chủ; khu quản trị/hậu trường do người dùng tự bấm vào.
      navigate(next, { replace: true });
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
