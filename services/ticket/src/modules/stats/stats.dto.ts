import { ApiProperty } from "@nestjs/swagger";

export class CheckInStatsView {
  @ApiProperty({ format: "uuid" }) event_id!: string;
  @ApiProperty({ minimum: 0, description: "Số vé ở trạng thái CHECKED_IN" })
  checked_in!: number;
  @ApiProperty({
    minimum: 0,
    description: "Số vé còn hiệu lực (ACTIVE, FROZEN, CHECKED_IN); không tính REVOKED, REFUNDED",
  })
  total!: number;
}
