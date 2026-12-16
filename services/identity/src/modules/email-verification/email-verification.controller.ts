import { Body, Controller, HttpCode, Post } from "@nestjs/common";
import {
  ApiAcceptedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiTags,
} from "@nestjs/swagger";
import { Public } from "@ticketing/auth-guard";
import { Transform } from "class-transformer";
import { IsEmail, IsString, Matches, MaxLength } from "class-validator";
import { EmailVerificationService } from "./email-verification.service";

const lower = ({ value }: { value: unknown }) =>
  typeof value === "string" ? value.trim().toLowerCase() : value;

export class ResendEmailCodeDto {
  @ApiProperty({ example: "son@example.test", maxLength: 254 })
  @Transform(lower)
  @IsEmail()
  @MaxLength(254)
  email!: string;
}

export class VerifyEmailDto extends ResendEmailCodeDto {
  @ApiProperty({ example: "123456", pattern: "^[0-9]{6}$" })
  @IsString()
  @Matches(/^[0-9]{6}$/)
  code!: string;
}

export class EmailVerifiedDto {
  @ApiProperty({ example: true }) verified!: boolean;
}

@Public()
@ApiTags("auth")
@Controller("auth/email")
export class EmailVerificationController {
  constructor(private readonly service: EmailVerificationService) {}

  @Post("verify")
  @HttpCode(200)
  @ApiOperation({ summary: "Xác minh email bằng mã OTP 6 số gửi sau khi đăng ký" })
  @ApiOkResponse({ type: EmailVerifiedDto })
  async verify(@Body() dto: VerifyEmailDto): Promise<EmailVerifiedDto> {
    await this.service.verify(dto.email, dto.code);
    return { verified: true };
  }

  @Post("resend")
  @HttpCode(202)
  @ApiOperation({
    summary:
      "Gửi lại mã xác minh (cooldown, tối đa theo giờ); luôn 202 để không lộ email đã đăng ký",
  })
  @ApiAcceptedResponse({ description: "Đã tiếp nhận yêu cầu" })
  async resend(@Body() dto: ResendEmailCodeDto): Promise<void> {
    await this.service.resend(dto.email);
  }
}
