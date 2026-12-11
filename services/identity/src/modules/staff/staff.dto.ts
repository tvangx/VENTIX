import { ApiProperty } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import { IsEmail, MaxLength } from "class-validator";

export class StaffGrantDto {
  @ApiProperty({ format: "email", maxLength: 254 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(254)
  email!: string;
}

export class StaffMemberDto {
  @ApiProperty({ format: "uuid" }) user_id!: string;
  @ApiProperty() email!: string;
  @ApiProperty({ format: "uuid" }) organizer_id!: string;
  @ApiProperty({ enum: ["STAFF"] }) role!: string;
  @ApiProperty({ format: "date-time" }) created_at!: string;
}
export class StaffListDto {
  @ApiProperty({ type: [StaffMemberDto] }) data!: StaffMemberDto[];
}
