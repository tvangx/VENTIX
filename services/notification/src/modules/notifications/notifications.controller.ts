import {
  Controller,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
} from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiTags,
} from "@nestjs/swagger";
import { CurrentUser, type AuthUser } from "@ticketing/auth-guard";
import { z } from "zod";
import { ENV } from "../../app.tokens";
import type { Env } from "../../config/env.schema";
import { PrismaService } from "../../db/prisma.service";
import { render } from "../../messaging/render";

const LIST_SIZE = 50;
const IDENTITY_TIMEOUT_MS = 2000;
const MeSchema = z.object({ email: z.string().email() });

class NotificationResponse {
  @ApiProperty({ format: "uuid" }) id!: string;
  @ApiProperty() title!: string;
  @ApiProperty() body!: string;
  @ApiProperty({ description: "Đường dẫn trên web", example: "/tickets" }) link!: string;
  @ApiProperty() read!: boolean;
  @ApiProperty({ format: "date-time" }) created_at!: string;
}

class NotificationList {
  @ApiProperty({ type: [NotificationResponse] }) items!: NotificationResponse[];
}

@ApiTags("notifications")
@ApiBearerAuth()
@Controller("notifications")
export class NotificationsController {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly db: PrismaService,
  ) {}

  @Get()
  @ApiOperation({ summary: `${LIST_SIZE} thông báo mới nhất của người đang đăng nhập` })
  @ApiOkResponse({ type: NotificationList })
  async list(
    @CurrentUser() user: AuthUser,
    @Headers("authorization") authorization: string,
  ): Promise<NotificationList> {
    await this.saveContact(user.userId, authorization);
    const rows = await this.db.notification.findMany({
      where: { userId: user.userId, channel: "INAPP" },
      include: { template: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: LIST_SIZE,
    });
    return {
      items: rows.map(({ id, payload, template, readAt, createdAt }) => ({
        id,
        title: render(template.title, payload),
        body: render(template.body, payload),
        link: render(template.link, payload),
        read: readAt !== null,
        created_at: createdAt.toISOString(),
      })),
    };
  }

  @Post("read")
  @HttpCode(204)
  @ApiOperation({ summary: "Đánh dấu đã đọc tất cả" })
  @ApiNoContentResponse()
  async read(@CurrentUser() user: AuthUser): Promise<void> {
    await this.db.notification.updateMany({
      where: { userId: user.userId, channel: "INAPP", readAt: null },
      data: { readAt: new Date() },
    });
  }

  /** Bấm vào một thông báo: chỉ thông báo đó thành đã đọc. Gọi lại, hoặc id của người khác: vẫn 204. */
  @Post(":id/read")
  @HttpCode(204)
  @ApiOperation({ summary: "Đánh dấu đã đọc một thông báo" })
  @ApiNoContentResponse()
  async readOne(
    @CurrentUser() user: AuthUser,
    @Param("id", ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.db.notification.updateMany({
      where: { id, userId: user.userId, channel: "INAPP", readAt: null },
      data: { readAt: new Date() },
    });
  }

  /**
   * Sự kiện Kafka chỉ có user_id, nên lấy email từ identity bằng chính token của người đang mở web.
   * identity lỗi thì bỏ qua, lần mở sau thử lại.
   */
  private async saveContact(userId: string, authorization: string): Promise<void> {
    if (await this.db.userContact.findUnique({ where: { userId } })) return;
    try {
      const response = await fetch(new URL("/v1/auth/me", this.env.IDENTITY_INTERNAL_URL), {
        headers: { Authorization: authorization },
        redirect: "error",
        signal: AbortSignal.timeout(IDENTITY_TIMEOUT_MS),
      });
      const me = MeSchema.safeParse(await response.json());
      if (!me.success) return;
      await this.db.userContact.createMany({
        data: { userId, email: me.data.email },
        skipDuplicates: true,
      });
    } catch {
      return;
    }
  }
}
