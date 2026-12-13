import { useQuery } from "@tanstack/react-query";
import { merchApi, type MerchSchemas } from "@/lib/api";
import { useAccount } from "@/lib/auth/account";

/** Đơn merch của khách, có mã QR để đưa ở quầy. */
export type Pickup = MerchSchemas["schemas"]["MyPickupResponse"];
/** Đơn merch mà quầy phát hàng thấy (không có mã). `event_title` do app nhân viên điền thêm. */
export type DeskPickup = MerchSchemas["schemas"]["PickupResponse"] & { event_title?: string };

/** Mọi đơn merch của người dùng, mới nhất trước. Tự cập nhật để thấy đơn vừa mua hoặc vừa nhận. */
export function useMyPickups() {
  const account = useAccount();
  return useQuery({
    queryKey: ["my-pickups", account],
    refetchInterval: 10_000,
    queryFn: async ({ signal }) => {
      const all: Pickup[] = [];
      let cursor: string | undefined;
      do {
        const page = await merchApi.get("/v1/pickups", { query: { limit: 100, cursor }, signal });
        all.push(...page.items);
        cursor = page.next_cursor ?? undefined;
      } while (cursor);
      return all;
    },
  });
}

/** Mã nhận merch của một đơn; null trong vài giây đầu sau khi thanh toán, lúc mã chưa kịp tạo. */
export function useOrderPickup(orderId: string, enabled: boolean) {
  const account = useAccount();
  return useQuery<Pickup | null>({
    queryKey: ["order-pickup", account, orderId],
    enabled,
    staleTime: 0,
    refetchInterval: ({ state }) =>
      !state.data ? 2000 : state.data.status === "PENDING" ? 5000 : false,
    queryFn: async ({ signal }) =>
      (
        await merchApi.get("/v1/pickups", {
          query: { limit: 1, order_id: orderId },
          signal,
        })
      ).items[0] ?? null,
  });
}

/** "7K2QM9XR4T" → "7K2QM-9XR4T" cho dễ đọc. */
export const spacedCode = (code: string) => `${code.slice(0, 5)}-${code.slice(5)}`;

/** Vé cũng là mã QR nhưng nội dung là JSON có `ticket_id`. */
export function isTicketQr(text: string): boolean {
  try {
    return typeof (JSON.parse(text) as { ticket_id?: unknown } | null)?.ticket_id === "string";
  } catch {
    return false;
  }
}

/** QR nhận merch, để máy soát vé ở cổng báo đúng lý do từ chối. */
export const isPickupQr = (text: string) => text.startsWith("VENTIX-MERCH:");

const MAX_CODE = 64;
const ERRORS: Record<string, string> = {
  PICKUP_NOT_FOUND: "Không tìm thấy đơn merch có mã này. Kiểm tra lại mã.",
  EVENT_NOT_ASSIGNED: "Bạn không được phân công ở sự kiện của đơn này.",
  ASSIGNMENT_UNAVAILABLE: "Chưa kiểm tra được phân công của bạn. Thử lại sau ít phút.",
  NOT_STAFF: "Tài khoản này chưa được cấp quyền phát merch.",
  TICKET_QR:
    'Đây là QR vé vào cổng, không phải QR nhận merch. Nhờ khách mở mục "Merch cần nhận" trong "Vé của tôi".',
  UNAUTHORIZED: "Phiên đăng nhập đã hết. Hãy đăng nhập lại.",
};

/** Câu báo lỗi ở quầy theo mã lỗi; không có mã nghĩa là không gọi được máy chủ. */
export function pickupErrorMessage(code: string | undefined): string {
  if (!code) return "Chưa kết nối được máy chủ. Phát merch cần có mạng.";
  return ERRORS[code] ?? "Máy chủ chưa xử lý được. Hãy thử lại.";
}

/** Lỗi phát hiện được ngay trên máy, không cần hỏi máy chủ. */
export function localCodeError(text: string): "TICKET_QR" | "PICKUP_NOT_FOUND" | null {
  if (isTicketQr(text)) return "TICKET_QR";
  return text.trim() === "" || text.length > MAX_CODE ? "PICKUP_NOT_FOUND" : null;
}
