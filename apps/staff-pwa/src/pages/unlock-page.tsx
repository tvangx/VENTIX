import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { LockKeyhole } from "lucide-react";
import { Wordmark } from "@/components/brand/logo";
import { Vault, type Session } from "../lib/vault";
import { Screen } from "./layout";
import { PIN_LENGTH, PinPad } from "./pin-pad";

/**
 * Màn khóa: PIN mở kho dữ liệu soát vé trên máy (dùng được khi mất mạng). Muốn đổi tài khoản hoặc
 * quên PIN thì đăng nhập lại bằng mật khẩu; kho cũ bị xóa sau khi đã hỏi về lượt quét chưa gửi.
 */
export function UnlockPage({
  onUnlock,
  onSignOut,
}: {
  onUnlock: (opened: { vault: Vault; session: Session | null }) => void;
  onSignOut: () => void;
}) {
  const [pin, setPin] = useState("");
  const unlock = useMutation({
    mutationFn: (value: string) => Vault.unlock(value),
    onSuccess: (opened) => {
      if (opened) onUnlock(opened);
      // Sai mã: xóa để nhập lại ngay, lỗi vẫn hiện tới khi gõ số đầu tiên.
      else setPin("");
    },
  });
  // Như màn khóa điện thoại: đủ 6 số thì tự mở khóa.
  const change = (next: string) => {
    if (next.length > 0 && unlock.data === null) unlock.reset();
    setPin(next);
    if (next.length === PIN_LENGTH) unlock.mutate(next);
  };
  return (
    <Screen>
      <div className="flex flex-1 flex-col items-center justify-center gap-6">
        <div className="flex flex-col items-center gap-3">
          <LockKeyhole aria-hidden className="size-8" strokeWidth={2.2} />
          <Wordmark />
        </div>
        <PinPad
          label="Nhập mã PIN"
          value={pin}
          onChange={change}
          disabled={unlock.isPending}
          error={unlock.data === null ? "Mã PIN không đúng. Hãy nhập lại." : undefined}
          hint={unlock.isPending ? "Đang mở khóa…" : "Mã PIN bạn đặt cho máy này"}
        />
      </div>
      <button
        type="button"
        onClick={onSignOut}
        className="mx-auto cursor-pointer rounded-full px-4 py-2 text-[15px] font-semibold text-link underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/40"
      >
        Quên PIN hoặc đổi tài khoản? Đăng nhập bằng mật khẩu
      </button>
    </Screen>
  );
}
