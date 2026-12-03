import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from "@nestjs/common";
import { ApiBearerAuth, ApiExtraModels, ApiOkResponse, ApiTags } from "@nestjs/swagger";
import { Roles } from "@ticketing/auth-guard";
import {
  DeleteQuery,
  PageQuery,
  SeatMapBoxPlacementDto,
  SeatMapPolygonPlacementDto,
} from "./organizer.dto";
import { ApiOrganizerErrors, ApiOrganizerWrite, OrganizerId } from "./organizer-http";
import {
  SeatMapResponse,
  SeatMapTemplatePage,
  SeatMapTemplateResponse,
} from "./organizer.responses";
import {
  CreateSeatMapFromTemplateDto,
  CreateSeatMapTemplateDto,
  UpdateSeatMapTemplateDto,
} from "./seat-map-templates.dto";
import { SeatMapTemplatesService } from "./seat-map-templates.service";

const uuid = new ParseUUIDPipe();

@ApiTags("organizer-seat-map-templates")
@ApiBearerAuth()
@ApiOrganizerErrors()
@ApiExtraModels(SeatMapBoxPlacementDto, SeatMapPolygonPlacementDto)
@Roles("ORGANIZER")
@Controller("organizer/venues/:venueId/seat-map-templates")
export class SeatMapTemplatesController {
  constructor(private readonly templates: SeatMapTemplatesService) {}

  @Get()
  @ApiOkResponse({ type: SeatMapTemplatePage })
  list(
    @OrganizerId() tenant: string,
    @Param("venueId", uuid) venueId: string,
    @Query() query: PageQuery,
  ) {
    return this.templates.list(tenant, venueId, query);
  }

  @Get(":id")
  @ApiOkResponse({ type: SeatMapTemplateResponse })
  get(
    @OrganizerId() organizerId: string,
    @Param("venueId", uuid) venueId: string,
    @Param("id", uuid) id: string,
  ) {
    return this.templates.get({ organizerId, venueId, id });
  }

  @Post()
  @ApiOrganizerWrite(201, SeatMapTemplateResponse)
  create(
    @OrganizerId() tenant: string,
    @Param("venueId", uuid) venueId: string,
    @Body() dto: CreateSeatMapTemplateDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.templates.create(tenant, venueId, dto, key);
  }

  @Patch(":id")
  @ApiOrganizerWrite(200, SeatMapTemplateResponse)
  update(
    @OrganizerId() organizerId: string,
    @Param("venueId", uuid) venueId: string,
    @Param("id", uuid) id: string,
    @Body() dto: UpdateSeatMapTemplateDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.templates.update({ organizerId, venueId, id }, dto, key);
  }

  @Delete(":id")
  @HttpCode(204)
  @ApiOrganizerWrite(204)
  remove(
    @OrganizerId() organizerId: string,
    @Param("venueId", uuid) venueId: string,
    @Param("id", uuid) id: string,
    @Query() query: DeleteQuery,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.templates.delete({ organizerId, venueId, id }, query.version, key);
  }
}

@ApiTags("organizer-seat-maps")
@ApiBearerAuth()
@ApiOrganizerErrors()
@Roles("ORGANIZER")
@Controller("organizer/events/:eventId/seat-maps")
export class SeatMapFromTemplateController {
  constructor(private readonly templates: SeatMapTemplatesService) {}

  @Post("from-template")
  @ApiOrganizerWrite(201, SeatMapResponse)
  create(
    @OrganizerId() tenant: string,
    @Param("eventId", uuid) eventId: string,
    @Body() dto: CreateSeatMapFromTemplateDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.templates.createSeatMap(tenant, eventId, dto, key);
  }
}
