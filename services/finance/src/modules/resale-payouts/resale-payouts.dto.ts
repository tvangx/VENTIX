import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsNotEmpty, IsOptional, IsString, Matches, MaxLength, MinLength } from "class-validator";

export class UpsertSellerAccountDto {
  @ApiProperty({ example: "VCB" }) @IsString() @Matches(/^[A-Za-z0-9_-]{2,32}$/) bank_code!: string;
  @ApiProperty({ example: "Vietcombank" })
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  @MaxLength(120)
  bank_name!: string;
  @ApiProperty({ example: "NGUYEN VAN A" })
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  @MaxLength(120)
  account_holder_name!: string;
  @ApiProperty({ example: "0123456789", writeOnly: true, description: "6–34 ký tự chữ/số" })
  @IsString()
  @MinLength(6)
  @MaxLength(60)
  account_number!: string;
}

export class SellerAccountResponse {
  @ApiProperty({ format: "uuid" }) user_id!: string;
  @ApiProperty() bank_code!: string;
  @ApiProperty() bank_name!: string;
  @ApiProperty() account_holder_name!: string;
  @ApiProperty({ example: "******6789" }) account_number_masked!: string;
  @ApiProperty() version!: number;
}

export class PayResalePayoutDto {
  @ApiProperty({
    description: "Mã giao dịch chuyển khoản ngân hàng (duy nhất)",
    example: "FT26340123456",
  })
  @IsString()
  @Matches(/^[A-Za-z0-9._-]{6,64}$/)
  bank_reference!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) note?: string;
}

export class HoldResalePayoutDto {
  @ApiProperty({ description: "Lý do tạm giữ (hiển thị cho Admin, ghi audit)", maxLength: 500 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export class RejectResalePayoutDto {
  @ApiProperty({
    description: "Lý do từ chối vĩnh viễn (ghi audit, chỉ Admin thấy)",
    maxLength: 500,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export class ForfeitResalePayoutDto {
  @ApiProperty({
    description: "Lý do sung công tiền payout bị từ chối (ghi audit, chỉ Admin thấy)",
    maxLength: 500,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export class ResalePayoutBank {
  @ApiProperty() bank_code!: string;
  @ApiProperty() bank_name!: string;
  @ApiProperty() account_holder_name!: string;
  @ApiProperty({ example: "6789" }) account_number_last4!: string;
}

export class ResalePayoutResponse {
  @ApiProperty({ format: "uuid" }) id!: string;
  @ApiProperty({ format: "uuid" }) escrow_id!: string;
  @ApiProperty({ format: "uuid" }) resale_order_id!: string;
  @ApiProperty({ format: "uuid" }) listing_id!: string;
  @ApiProperty({ format: "uuid" }) payment_id!: string;
  @ApiProperty({ format: "uuid" }) seller_id!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description:
      "Tên chủ tài khoản nhận tiền mà người bán đã đăng ký tại finance (null nếu chưa đăng ký). Không phải tên hồ sơ identity: finance không giữ snapshot đó (ADR-0033)",
  })
  seller_name!: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description:
      "Luôn null cho tới khi identity phát snapshot người dùng (ADR-0033); FE dùng seller_id để tra cứu qua Admin Users",
  })
  seller_email!: string | null;
  @ApiProperty({
    format: "uuid",
    nullable: true,
    type: String,
    description:
      "Sự kiện của vé resale, từ ResaleOrderAwaitingPayment; null với payout tạo trước ADR-0033 hoặc khi chưa nhận sự kiện",
  })
  event_id!: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: "Tên sự kiện theo snapshot events_ref của finance; null nếu chưa có snapshot",
  })
  event_title!: string | null;
  @ApiProperty({ enum: ["BUYER_CHECKED_IN", "EVENT_ENDED", "ADMIN"] }) reason!: string;
  @ApiProperty({ example: "120000", description: "Giá người mua đã trả" })
  gross_amount_vnd!: string;
  @ApiProperty({ example: "0.0500" }) platform_fee_rate!: string;
  @ApiProperty({ example: "6000" }) platform_fee_vnd!: string;
  @ApiProperty({ example: "114000", description: "Số tiền chuyển cho người bán" })
  payout_amount_vnd!: string;
  @ApiProperty({ enum: ["PENDING_APPROVAL", "APPROVED", "ON_HOLD", "PAID", "REJECTED"] })
  status!: string;
  @ApiProperty({ nullable: true, type: String, description: "Lý do tạm giữ khi ON_HOLD" })
  hold_reason!: string | null;
  @ApiProperty({
    nullable: true,
    enum: ["PENDING_APPROVAL", "APPROVED"],
    type: String,
    description: "Trạng thái sẽ quay lại khi tiếp tục",
  })
  held_from!: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: "Lý do từ chối khi REJECTED (chỉ Admin thấy; người bán nhận null)",
  })
  reject_reason!: string | null;
  @ApiProperty({
    nullable: true,
    enum: ["RETURN_APPROVED", "RETURNED", "FORFEITED"],
    type: String,
    description:
      "Xử lý tiền của payout REJECTED: RETURN_APPROVED (đã chụp tài khoản, chờ chuyển khoản), RETURNED (đã trả lại người bán), FORFEITED (sung công); null khi chưa xử lý",
  })
  unclaimed_resolution!: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: "Lý do sung công (chỉ Admin thấy; người bán nhận null)",
  })
  resolution_note!: string | null;
  @ApiProperty({ type: ResalePayoutBank, nullable: true }) bank!: ResalePayoutBank | null;
  @ApiProperty({ nullable: true, type: String }) approved_at!: string | null;
  @ApiProperty({ nullable: true, type: String }) paid_at!: string | null;
  @ApiProperty({ nullable: true, type: String }) bank_reference!: string | null;
  @ApiProperty({ nullable: true, type: String }) note!: string | null;
  @ApiProperty() version!: number;
  @ApiProperty() created_at!: string;
}

export class ResalePayoutPageResponse {
  @ApiProperty({ type: [ResalePayoutResponse] }) items!: ResalePayoutResponse[];
  @ApiProperty({ type: String, format: "uuid", nullable: true }) next_cursor!: string | null;
}

export class ResalePayoutBankDetailsResponse {
  @ApiProperty({ format: "uuid" }) payout_id!: string;
  @ApiProperty() bank_code!: string;
  @ApiProperty() bank_name!: string;
  @ApiProperty() account_holder_name!: string;
  @ApiProperty({ description: "Số tài khoản đầy đủ; mỗi lần xem được ghi audit" })
  account_number!: string;
  @ApiProperty({ example: "114000" }) payout_amount_vnd!: string;
  @ApiProperty({ example: "VENTIX-RESALE-1A2B3C4D" }) transfer_note!: string;
}
