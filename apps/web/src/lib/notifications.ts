import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { notificationApi } from "@/lib/api";
import { useAccount } from "@/lib/auth/account";

const REFRESH_MS = 30_000;

/** Thông báo của người đang đăng nhập. Gọi API này cũng giúp notification-service biết email để gửi vé. */
export function useNotifications() {
  const account = useAccount();
  return useQuery({
    queryKey: ["notifications", account],
    queryFn: async ({ signal }) =>
      (await notificationApi.get("/v1/notifications", { signal })).items,
    refetchInterval: REFRESH_MS,
  });
}

export function useMarkAllRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => notificationApi.post("/v1/notifications/read", {}),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["notifications"] }),
  });
}

/**
 * Bấm vào một thông báo: đánh dấu đã đọc ngay trên danh sách đang hiển thị (không chờ server), rồi
 * tải lại. Lỗi thì lần tải sau trả về trạng thái thật.
 */
export function useMarkRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      notificationApi.post("/v1/notifications/{id}/read", { path: { id } }),
    onMutate: (id: string) => {
      queryClient.setQueriesData<{ id: string; read: boolean }[]>(
        { queryKey: ["notifications"] },
        (items) => items?.map((item) => (item.id === id ? { ...item, read: true } : item)),
      );
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["notifications"] }),
  });
}
