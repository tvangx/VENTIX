import { Module } from "@nestjs/common";
import { EventOwnershipClient } from "../../clients/event-ownership.client";
import { StaffGatesClient } from "../../clients/staff-gates.client";
import { PrismaService } from "../../db/prisma.service";
import { CombosController, PublicCombosController } from "../combos/combos.controller";
import { ImageController } from "../images/image.controller";
import { ImageService } from "../images/image.service";
import { ImageStorage } from "../images/image.storage";
import { PickupDeskController, PickupsController } from "../pickups/pickups.controller";
import { PickupsService } from "../pickups/pickups.service";
import { QuotesController } from "../quotes/quotes.controller";
import { CategoriesController, ProductsController, SkusController } from "./catalog.controller";
import { CatalogRepository } from "./catalog.repository";
import { CatalogService } from "./catalog.service";
import { OrganizerWrites } from "./organizer-writes";
import { PublicProductsController } from "./public-products.controller";

@Module({
  controllers: [
    CategoriesController,
    ProductsController,
    SkusController,
    ImageController,
    QuotesController,
    PublicProductsController,
    CombosController,
    PublicCombosController,
    PickupsController,
    PickupDeskController,
  ],
  providers: [
    PrismaService,
    EventOwnershipClient,
    StaffGatesClient,
    CatalogRepository,
    CatalogService,
    OrganizerWrites,
    ImageStorage,
    ImageService,
    PickupsService,
  ],
})
export class CatalogModule {}
