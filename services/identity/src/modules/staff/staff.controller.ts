import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from "@nestjs/swagger";
import { CurrentUser, Roles } from "@ticketing/auth-guard";
import type { AuthUser } from "@ticketing/auth-guard";
import { StaffGrantDto, StaffListDto, StaffMemberDto } from "./staff.dto";
import { StaffService } from "./staff.service";

@ApiTags("organizer-staff")
@ApiBearerAuth()
@Roles("ORGANIZER", "ADMIN")
@Controller("organizers/:organizerId/staff")
export class StaffController {
  constructor(private readonly staff: StaffService) {}
  @Get()
  @ApiOkResponse({ type: StaffListDto })
  @ApiOperation({ summary: "Danh sách nhân viên soát vé của organizer" })
  list(
    @CurrentUser() user: AuthUser,
    @Param("organizerId", new ParseUUIDPipe()) organizerId: string,
  ) {
    return this.staff.list(user, organizerId);
  }
  @Post()
  @ApiCreatedResponse({ type: StaffMemberDto })
  @ApiOperation({
    summary:
      "Cấp STAFF cho user đã đăng ký theo email; idempotent (đã là staff thì trả lại bản ghi)",
  })
  grant(
    @CurrentUser() user: AuthUser,
    @Param("organizerId", new ParseUUIDPipe()) organizerId: string,
    @Body() dto: StaffGrantDto,
  ) {
    return this.staff.grant(user, organizerId, dto.email);
  }
  @Delete(":userId")
  @HttpCode(204)
  @ApiNoContentResponse({ description: "Đã thu hồi (hoặc user vốn không phải staff)" })
  @ApiOperation({ summary: "Thu hồi STAFF; idempotent" })
  async revoke(
    @CurrentUser() user: AuthUser,
    @Param("organizerId", new ParseUUIDPipe()) organizerId: string,
    @Param("userId", new ParseUUIDPipe()) userId: string,
  ): Promise<void> {
    await this.staff.revoke(user, organizerId, userId);
  }
}
