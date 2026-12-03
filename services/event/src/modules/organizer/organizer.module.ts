import { Module } from "@nestjs/common";
import { PrismaService } from "../../db/prisma.service";
import {
  OrganizerVenuesController,
  OrganizerEventsController,
  OrganizerTicketClassesController,
  OrganizerSalePhasesController,
} from "./organizer.controller";
import { OrganizerRepository } from "./organizer.repository";
import { OrganizerService } from "./organizer.service";
import { OrganizerWrites } from "./organizer-writes";
import {
  AdminEventReviewController,
  OrganizerLifecycleController,
} from "./event-lifecycle.controller";
import { EventLifecycleRepository } from "./event-lifecycle.repository";
import { EventLifecycleService } from "./event-lifecycle.service";
import { SeatMapsController } from "./seat-maps.controller";
import { ENV } from "../../app.tokens";
import type { Env } from "../../config/env.schema";
import { createRecognizer, SEAT_MAP_RECOGNIZER } from "./seat-map-draft.recognizer";
import { SeatMapDraftsController } from "./seat-map-drafts.controller";
import { SeatMapDraftsRepository } from "./seat-map-drafts.repository";
import { SeatMapDraftsService } from "./seat-map-drafts.service";
import {
  SeatMapFromTemplateController,
  SeatMapTemplatesController,
} from "./seat-map-templates.controller";
import { SeatMapTemplatesRepository } from "./seat-map-templates.repository";
import { SeatMapTemplatesService } from "./seat-map-templates.service";
import { BannerController } from "../banners/banner.controller";
import { BannerService } from "../banners/banner.service";
import { BannerStorage } from "../banners/banner.storage";

@Module({
  controllers: [
    BannerController,
    OrganizerVenuesController,
    OrganizerEventsController,
    OrganizerTicketClassesController,
    OrganizerSalePhasesController,
    SeatMapsController,
    SeatMapTemplatesController,
    SeatMapFromTemplateController,
    SeatMapDraftsController,
    OrganizerLifecycleController,
    AdminEventReviewController,
  ],
  providers: [
    PrismaService,
    OrganizerRepository,
    OrganizerService,
    OrganizerWrites,
    SeatMapTemplatesRepository,
    SeatMapTemplatesService,
    SeatMapDraftsRepository,
    SeatMapDraftsService,
    {
      provide: SEAT_MAP_RECOGNIZER,
      inject: [ENV],
      useFactory: (env: Env) => createRecognizer(env),
    },
    EventLifecycleRepository,
    EventLifecycleService,
    BannerStorage,
    BannerService,
  ],
  exports: [PrismaService],
})
export class OrganizerModule {}
