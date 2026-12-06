import { useQuery } from "@tanstack/react-query";
import { ticketApi, toProblem, type TicketSchemas } from "@/lib/api";

// Tra cứu vé công khai (S-503): ai cũng xem được trạng thái một vé theo mã, không lộ thông tin chủ vé.
// Vé "đang hiệu lực" không chứng minh người cầm là chủ vé; vào cổng vẫn cần mã QR động.

export type PublicTicket = TicketSchemas["schemas"]["PublicTicketDto"];

export const TICKET_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const PUBLIC_STATUS: Record<PublicTicket["status"], { label: string; note: string }> = {
  ACTIVE: { label: "Vé hợp lệ", note: "Vé đang có hiệu lực và chưa được soát." },
  CHECKED_IN: { label: "Đã soát vé", note: "Vé đã được dùng để vào cửa." },
  FROZEN: { label: "Đang bán lại", note: "Vé đang được rao trên sàn bán lại chính thức." },
  REVOKED: { label: "Đã thu hồi", note: "Vé không còn hiệu lực (ví dụ đã chuyển cho người khác)." },
  REFUNDED: { label: "Đã hoàn tiền", note: "Vé đã được hoàn tiền và không còn hiệu lực." },
};

export const NFT_STATUS: Record<PublicTicket["nft"]["status"], string> = {
  NOT_REQUESTED: "Chưa phát hành NFT",
  PENDING: "Đang chờ phát hành NFT",
  MINTING: "Đang phát hành NFT",
  MINTED: "Đã phát hành NFT",
  FAILED: "Phát hành NFT lỗi",
};

export function usePublicTicket(ticketId: string) {
  return useQuery({
    queryKey: ["public-ticket", ticketId],
    enabled: TICKET_ID_RE.test(ticketId),
    retry: (count, error) => toProblem(error)?.status !== 404 && count < 2,
    queryFn: ({ signal }) =>
      ticketApi.get("/v1/public/tickets/{ticketId}", { path: { ticketId }, signal }),
  });
}
