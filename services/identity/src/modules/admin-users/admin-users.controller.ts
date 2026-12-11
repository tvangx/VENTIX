import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from "@nestjs/common";
import { ApiBearerAuth, ApiHeader, ApiOkResponse, ApiOperation, ApiTags } from "@nestjs/swagger";
import { CurrentUser, Roles } from "@ticketing/auth-guard";
import type { AuthUser } from "@ticketing/auth-guard";
import { AdminUserListDto, UserLockDto } from "./admin-users.dto";
import {
  AdminUserDetailDto,
  AdminUserDto,
  AdminUserListDtoResponse,
} from "./admin-users.responses";
import { AdminUsersService } from "./admin-users.service";

const idempotencyHeader = {
  name: "Idempotency-Key",
  required: true,
  schema: { type: "string", format: "uuid" },
} as const;

@ApiTags("admin-users")
@ApiBearerAuth()
@Roles("ADMIN")
@Controller("admin/users")
export class AdminUsersController {
  constructor(private readonly users: AdminUsersService) {}
  @Get()
  @ApiOkResponse({ type: AdminUserListDtoResponse })
  @ApiOperation({ summary: "Admin tìm/lọc người dùng, phân trang cursor (mới nhất trước)" })
  list(@CurrentUser() user: AuthUser, @Query() query: AdminUserListDto) {
    return this.users.list(user.userId, query);
  }
  @Get(":userId")
  @ApiOkResponse({ type: AdminUserDetailDto })
  @ApiOperation({ summary: "Admin xem chi tiết người dùng" })
  get(@CurrentUser() user: AuthUser, @Param("userId", new ParseUUIDPipe()) id: string) {
    return this.users.get(user.userId, id);
  }
  @Post(":userId/lock")
  @HttpCode(200)
  @ApiOkResponse({ type: AdminUserDto })
  @ApiOperation({ summary: "Khóa tài khoản: thu hồi mọi phiên, chặn đăng nhập (USER_LOCKED)" })
  @ApiHeader(idempotencyHeader)
  lock(
    @CurrentUser() user: AuthUser,
    @Param("userId", new ParseUUIDPipe()) id: string,
    @Body() dto: UserLockDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.users.setLocked(user.userId, id, true, dto, key);
  }
  @Post(":userId/unlock")
  @HttpCode(200)
  @ApiOkResponse({ type: AdminUserDto })
  @ApiOperation({ summary: "Mở khóa tài khoản" })
  @ApiHeader(idempotencyHeader)
  unlock(
    @CurrentUser() user: AuthUser,
    @Param("userId", new ParseUUIDPipe()) id: string,
    @Body() dto: UserLockDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.users.setLocked(user.userId, id, false, dto, key);
  }
}
