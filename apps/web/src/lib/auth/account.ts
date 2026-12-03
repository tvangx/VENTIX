import { useAuthStore } from "@/lib/http/auth-store";

/** ID người dùng trong access token, để tách cache React Query giữa các tài khoản. */
export function useAccount(): string {
  return useAuthStore((state) => {
    try {
      const payload = (state.accessToken ?? "").split(".")[1] ?? "";
      const claims = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/"))) as {
        sub?: string;
      };
      return String(claims.sub ?? "anonymous");
    } catch {
      return "anonymous";
    }
  });
}
