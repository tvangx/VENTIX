import { Controller, Get, Header, Param, ParseUUIDPipe } from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from "@nestjs/swagger";
import { AuthUser, CurrentUser, Roles } from "@ticketing/auth-guard";
import { CheckInStatsView } from "./stats.dto";
import { StatsService } from "./stats.service";

@ApiTags("organizer-stats")
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: "JWT required" })
@ApiForbiddenResponse({
  description: "Role is not ORGANIZER/ADMIN or event belongs to another organizer",
})
@ApiBadRequestResponse({ description: "Invalid event UUID" })
@Controller("organizer/events")
export class StatsController {
  constructor(private readonly stats: StatsService) {}

  @Get(":eventId/check-in-stats")
  @Roles("ADMIN", "ORGANIZER")
  @Header("Cache-Control", "private, no-store")
  @ApiParam({ name: "eventId", format: "uuid" })
  @ApiOperation({ summary: "Count checked-in and valid tickets of an event" })
  @ApiOkResponse({ type: CheckInStatsView })
  @ApiNotFoundResponse({ description: "Event unknown to ticket-service" })
  checkIn(
    @CurrentUser() user: AuthUser,
    @Param("eventId", ParseUUIDPipe) eventId: string,
  ): Promise<CheckInStatsView> {
    return this.stats.checkIn(user, eventId);
  }
}
