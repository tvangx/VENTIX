import { ApiProperty } from "@nestjs/swagger";
import { IsUUID } from "class-validator";
import { PresignBannerDto, PresignBannerResponse } from "../banners/banner.dto";

export class PresignSeatMapImageDto extends PresignBannerDto {}

export class PresignSeatMapImageResponse extends PresignBannerResponse {}

export class ConfirmSeatMapImageDto {
  @ApiProperty({ format: "uuid", description: "upload_id nhận từ bước presign" })
  @IsUUID()
  upload_id!: string;
}

export class ConfirmSeatMapImageResponse {
  @ApiProperty({
    maxLength: 512,
    description: "Gửi giá trị này vào layout.background.image_key khi tạo seat map",
  })
  image_key!: string;
  @ApiProperty({ format: "uri", nullable: true, type: String }) image_url!: string | null;
  @ApiProperty({ minimum: 1, maximum: 4096, description: "Chiều rộng sau xử lý (px)" })
  width!: number;
  @ApiProperty({ minimum: 1, maximum: 4096, description: "Chiều cao sau xử lý (px)" })
  height!: number;
}
