import type { ReactNode } from "react";
import { ApiError } from "../lib/api";

export function Screen({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col gap-5 px-4 py-5 tabular-nums">
      {children}
    </main>
  );
}

export function Title({ children, accent }: { children: ReactNode; accent: string }) {
  return (
    <h1 className="m-0 text-4xl leading-[0.95] font-extrabold tracking-[-0.05em]">
      {children} <span className="font-serif font-medium text-emphasis italic">{accent}</span>
    </h1>
  );
}

export function ErrorText({ error }: { error: Error | null }) {
  if (!error) return null;
  return (
    <p role="alert" className="m-0 font-bold">
      {errorMessage(error)}
    </p>
  );
}

function errorMessage(error: Error): string {
  if (!(error instanceof ApiError)) return "Lỗi: chưa kết nối được máy chủ. Kiểm tra mạng.";
  if (error.status === 401) return "Phiên đăng nhập đã hết. Hãy đăng nhập lại.";
  if (error.code === "NOT_STAFF") return "Tài khoản này chưa được cấp quyền soát vé.";
  if (error.code === "EVENT_CANCELLED") return "Sự kiện đã bị hủy.";
  if (error.status === 403) return "Bạn không còn được phân công ở cổng này.";
  return "Lỗi: máy chủ chưa xử lý được. Hãy thử lại.";
}
