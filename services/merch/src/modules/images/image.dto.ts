import { ApiProperty } from "@nestjs/swagger";
import { IsIn, IsInt, IsUUID, Max, Min } from "class-validator";
import { VersionDto } from "../catalog/catalog.dto";
import { IMAGE_CONTENT_TYPES, type ImageContentType } from "./image-file";

export class PresignImageDto {
  @ApiProperty({ enum: IMAGE_CONTENT_TYPES })
  @IsIn(IMAGE_CONTENT_TYPES)
  content_type!: ImageContentType;

  @ApiProperty({ minimum: 1, description: "Số byte của file; tối đa theo UPLOAD_MAX_BYTES" })
  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
  size_bytes!: number;
}

export class ConfirmImageDto extends VersionDto {
  @ApiProperty({ format: "uuid", description: "upload_id nhận từ bước presign" })
  @IsUUID()
  upload_id!: string;
}

export class PresignImageResponse {
  @ApiProperty({ format: "uuid" }) upload_id!: string;
  @ApiProperty({ enum: ["PUT"] }) method!: "PUT";
  @ApiProperty() url!: string;
  @ApiProperty({
    type: "object",
    additionalProperties: { type: "string" },
    description: "Header bắt buộc gửi kèm khi PUT",
  })
  headers!: Record<string, string>;
  @ApiProperty({ format: "date-time" }) expires_at!: string;
  @ApiProperty({ minimum: 1 }) max_bytes!: number;
}
