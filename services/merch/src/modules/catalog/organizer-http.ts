import { applyDecorators, createParamDecorator, ExecutionContext, Type } from "@nestjs/common";
import {
  ApiExtraModels,
  ApiHeader,
  ApiProperty,
  ApiResponse,
  getSchemaPath,
} from "@nestjs/swagger";
import type { RequestWithUser } from "@ticketing/auth-guard";
import { ProblemException } from "@ticketing/common";
import { z } from "zod";

/** Tenant lấy từ token, không bao giờ từ body hay query. */
export const OrganizerId = createParamDecorator((_data: unknown, context: ExecutionContext) => {
  const { user } = context.switchToHttp().getRequest<RequestWithUser>();
  const tenant = z.string().uuid().safeParse(user?.organizerId);
  if (!tenant.success) {
    throw new ProblemException("TENANT_MISMATCH", 403, "Thiếu thông tin Organizer hợp lệ");
  }
  return tenant.data.toLowerCase();
});

class MerchProblemResponse {
  @ApiProperty() type!: string;
  @ApiProperty() title!: string;
  @ApiProperty({ type: "integer" }) status!: number;
  @ApiProperty() detail!: string;
  @ApiProperty() code!: string;
  @ApiProperty({ type: String, nullable: true }) request_id!: string | null;
}

const problem = {
  "application/problem+json": { schema: { $ref: getSchemaPath(MerchProblemResponse) } },
};

const idempotencyHeader = ApiHeader({
  name: "Idempotency-Key",
  required: true,
  schema: { type: "string", format: "uuid" },
});

export function ApiProblem(status: number, description: string) {
  return ApiResponse({ status, description, content: problem });
}

export function ApiOrganizerErrors() {
  return applyDecorators(
    ApiExtraModels(MerchProblemResponse),
    ApiProblem(400, "Dữ liệu không hợp lệ"),
    ApiProblem(401, "Thiếu token hợp lệ"),
    ApiProblem(403, "Thiếu role hoặc tenant hợp lệ"),
    ApiProblem(404, "Không tìm thấy trong tenant"),
  );
}

export function ApiOrganizerWrite(status: 200 | 201, type: Type<unknown>) {
  return applyDecorators(
    idempotencyHeader,
    ApiResponse({ status, type }),
    ApiProblem(409, "Phiên bản, khóa ghi, tồn kho hoặc quan hệ bị xung đột"),
  );
}

export function ApiOrganizerDelete() {
  return applyDecorators(
    idempotencyHeader,
    ApiResponse({ status: 204, description: "Đã xóa" }),
    ApiProblem(409, "Phiên bản đã đổi hoặc tài nguyên đang được dùng"),
  );
}
