import { ApiProperty } from "@nestjs/swagger";

export class AdminUserMembershipDto {
  @ApiProperty({ format: "uuid" }) organizer_id!: string;
  @ApiProperty({ enum: ["ORGANIZER", "STAFF"] }) role!: string;
}
export class AdminUserDto {
  @ApiProperty({ format: "uuid" }) id!: string;
  @ApiProperty() email!: string;
  @ApiProperty({ type: [String], description: "Role toàn hệ thống (USER, ADMIN)" })
  roles!: string[];
  @ApiProperty({
    type: [AdminUserMembershipDto],
    description: "Role theo organizer (kể cả organizer chưa duyệt)",
  })
  memberships!: AdminUserMembershipDto[];
  @ApiProperty({ enum: ["ACTIVE", "LOCKED"] }) status!: string;
  @ApiProperty({ type: [String], enum: ["password", "google"] }) providers!: string[];
  @ApiProperty({ format: "date-time" }) created_at!: string;
  @ApiProperty({ type: String, format: "date-time", nullable: true }) last_login_at!: string | null;
  @ApiProperty({ minimum: 0 }) version!: number;
}
export class AdminUserListDtoResponse {
  @ApiProperty({ type: [AdminUserDto] }) data!: AdminUserDto[];
  @ApiProperty({ type: String, format: "uuid", nullable: true }) next_cursor!: string | null;
}
export class AdminUserApplicationDto {
  @ApiProperty({ format: "uuid" }) id!: string;
  @ApiProperty() company_name!: string;
  @ApiProperty({ enum: ["PENDING", "APPROVED", "REJECTED"] }) status!: string;
}
export class AdminUserDetailDto extends AdminUserDto {
  @ApiProperty({ enum: ["NONE", "PENDING", "VERIFIED", "REJECTED"] }) kyc_status!: string;
  @ApiProperty({ minimum: 0 }) active_sessions!: number;
  @ApiProperty({ type: [AdminUserApplicationDto] })
  organizer_applications!: AdminUserApplicationDto[];
  @ApiProperty({ type: String, format: "date-time", nullable: true }) locked_at!: string | null;
  @ApiProperty({ type: String, nullable: true }) lock_reason!: string | null;
}
