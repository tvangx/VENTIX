import { ApiProperty } from "@nestjs/swagger";

export type ResaleOrderStatus =
  "AWAITING_PAYMENT" | "PAID" | "COMPLETED" | "EXPIRED" | "REFUND_REQUIRED";

export class ResaleOrderView {
  @ApiProperty({ format: "uuid", description: "resale_order_id dùng khi tạo payment" }) id!: string;
  @ApiProperty({ format: "uuid" }) listing_id!: string;
  @ApiProperty({ format: "uuid" }) ticket_id!: string;
  @ApiProperty({ format: "uuid" }) event_id!: string;
  @ApiProperty({ example: "120000", description: "Giá server lấy từ listing, VND nguyên" })
  amount_vnd!: string;
  @ApiProperty({
    enum: ["AWAITING_PAYMENT", "PAID", "COMPLETED", "EXPIRED", "REFUND_REQUIRED", "REFUNDED"],
    description:
      "AWAITING_PAYMENT: chờ thanh toán; PAID: tiền đang giữ escrow, chờ chuyển quyền vé; COMPLETED: vé đã sang người mua; EXPIRED: hết hạn; REFUND_REQUIRED: thanh toán đến muộn/listing không còn, đã yêu cầu hoàn tiền; REFUNDED: Payment đã hoàn tiền",
  })
  status!: ResaleOrderStatus;
  @ApiProperty({ format: "date-time" }) expires_at!: string;
  @ApiProperty() version!: number;
}

export interface ResaleOrderRow {
  id: string;
  listing_id: string;
  ticket_id: string;
  seller_id: string;
  buyer_id: string;
  event_id: string;
  organizer_id: string | null;
  amount_vnd: string;
  status: ResaleOrderStatus;
  request_key: string;
  fingerprint: string;
  payment_id: string | null;
  failure_code: string | null;
  expires_at: Date;
  version: number;
}

export function toOrderView(row: ResaleOrderRow): ResaleOrderView {
  return {
    id: row.id,
    listing_id: row.listing_id,
    ticket_id: row.ticket_id,
    event_id: row.event_id,
    amount_vnd: row.amount_vnd,
    status: row.status,
    expires_at: row.expires_at.toISOString(),
    version: row.version,
  };
}
