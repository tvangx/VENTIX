import { Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post } from "@nestjs/common";
import { ApiBearerAuth, ApiOkResponse, ApiTags } from "@nestjs/swagger";
import { Roles } from "@ticketing/auth-guard";
import {
  ApiOrganizerErrors,
  ApiOrganizerProblem,
  ApiOrganizerWrite,
  OrganizerId,
} from "./organizer-http";
import { SeatMapDraftResponse } from "./organizer.responses";
import { SeatMapDraftsService } from "./seat-map-drafts.service";

const uuid = new ParseUUIDPipe();

@ApiTags("organizer-seat-map-drafts")
@ApiBearerAuth()
@ApiOrganizerErrors()
@Roles("ORGANIZER")
@Controller("organizer/events/:eventId/seat-map-drafts")
export class SeatMapDraftsController {
  constructor(private readonly drafts: SeatMapDraftsService) {}

  /** Không có body: ảnh nguồn sẽ được thêm khi chọn nhà cung cấp nhận dạng (hợp đồng có thể đổi). */
  @Post()
  @HttpCode(202)
  @ApiOrganizerWrite(202, SeatMapDraftResponse)
  @ApiOrganizerProblem(429, "Quá số bản nháp cho phép trong 1 giờ (SEAT_MAP_DRAFT_RATE_LIMITED)")
  @ApiOrganizerProblem(503, "Chưa bật nhận dạng (SEAT_MAP_DRAFT_UNAVAILABLE)")
  create(
    @OrganizerId() tenant: string,
    @Param("eventId", uuid) eventId: string,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.drafts.create(tenant, eventId, key);
  }

  @Get(":id")
  @ApiOkResponse({ type: SeatMapDraftResponse })
  get(
    @OrganizerId() tenant: string,
    @Param("eventId", uuid) eventId: string,
    @Param("id", uuid) id: string,
  ) {
    return this.drafts.get(tenant, eventId, id);
  }
}
