import { Module } from "@nestjs/common";
import { EventOwnershipClient } from "../../clients/event-ownership.client";
import { PrismaService } from "../../db/prisma.service";
import { ImageController } from "../images/image.controller";
import { ImageService } from "../images/image.service";
import { ImageStorage } from "../images/image.storage";
import { QuotesController } from "../quotes/quotes.controller";
import { CategoriesController, ProductsController, SkusController } from "./catalog.controller";
import { CatalogRepository } from "./catalog.repository";
import { CatalogService } from "./catalog.service";
import { OrganizerWrites } from "./organizer-writes";

@Module({
  controllers: [
    CategoriesController,
    ProductsController,
    SkusController,
    ImageController,
    QuotesController,
  ],
  providers: [
    PrismaService,
    EventOwnershipClient,
    CatalogRepository,
    CatalogService,
    OrganizerWrites,
    ImageStorage,
    ImageService,
  ],
})
export class CatalogModule {}
