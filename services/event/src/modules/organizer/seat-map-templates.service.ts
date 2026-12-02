import { Injectable } from "@nestjs/common";
import { ProblemException } from "@ticketing/common";
import type { Prisma } from "../../../generated/client";
import type { PageQuery } from "./organizer.dto";
import { OrganizerRepository } from "./organizer.repository";
import { page, seatMapResponse, seatMapTemplateResponse } from "./organizer.responses";
import { OrganizerWrites, required, requireChanges } from "./organizer-writes";
import { parseSeatMapLayout } from "./seat-map.layout";
import { applyTierMapping, parseTemplateLayout } from "./seat-map.template";
import type {
  CreateSeatMapFromTemplateDto,
  CreateSeatMapTemplateDto,
  UpdateSeatMapTemplateDto,
} from "./seat-map-templates.dto";
import { SeatMapTemplatesRepository, type TemplateRef } from "./seat-map-templates.repository";

@Injectable()
export class SeatMapTemplatesService {
  constructor(
    private readonly repo: SeatMapTemplatesRepository,
    private readonly organizer: OrganizerRepository,
    private readonly writes: OrganizerWrites,
  ) {}

  async list(tenant: string, venueId: string, query: PageQuery) {
    required(await this.organizer.venue(tenant, venueId));
    return page(await this.repo.list(tenant, venueId, query), query, seatMapTemplateResponse);
  }

  async get(ref: TemplateRef) {
    return seatMapTemplateResponse(required(await this.repo.template(ref)));
  }

  create(tenant: string, venueId: string, dto: CreateSeatMapTemplateDto, key: string | undefined) {
    const { layout } = parseTemplateLayout(dto.layout);
    return this.writes.run(
      tenant,
      key,
      "POST venues/" + venueId + "/seat-map-templates",
      { name: dto.name, layout },
      async (tx) => {
        await this.organizer.requireVenue(tx, tenant, venueId);
        return seatMapTemplateResponse(
          await this.repo.create(tx, { organizerId: tenant, venueId, name: dto.name, layout }),
        );
      },
    );
  }

  update(ref: TemplateRef, dto: UpdateSeatMapTemplateDto, key: string | undefined) {
    requireChanges(dto);
    const layout = dto.layout === undefined ? undefined : parseTemplateLayout(dto.layout).layout;
    const changes = { name: dto.name, layout: layout as Prisma.InputJsonValue | undefined };
    return this.writes.run(
      ref.organizerId,
      key,
      "PATCH venues/" + ref.venueId + "/seat-map-templates/" + ref.id,
      { ...changes, version: dto.version },
      async (tx) => seatMapTemplateResponse(await this.repo.update(tx, ref, dto.version, changes)),
    );
  }

  delete(ref: TemplateRef, version: number, key: string | undefined) {
    return this.writes.run(
      ref.organizerId,
      key,
      "DELETE venues/" + ref.venueId + "/seat-map-templates/" + ref.id,
      { version },
      (tx) => this.repo.delete(tx, ref, version),
    );
  }

  /** Tạo phiên bản sơ đồ mới của sự kiện từ mẫu, qua đúng các kiểm tra như khi gửi layout. */
  createSeatMap(
    tenant: string,
    eventId: string,
    dto: CreateSeatMapFromTemplateDto,
    key: string | undefined,
  ) {
    const mapping = Object.entries(dto.tier_mapping).sort(([a], [b]) => a.localeCompare(b));
    return this.writes.run(
      tenant,
      key,
      "POST events/" + eventId + "/seat-maps/from-template",
      { template_id: dto.template_id, tier_mapping: mapping },
      async (tx) => {
        const event = await this.organizer.lockEditableEvent(tx, tenant, eventId);
        const template = required(await this.repo.byId(tx, tenant, dto.template_id));
        if (template.venueId !== event.venueId) {
          throw new ProblemException(
            "TEMPLATE_VENUE_MISMATCH",
            409,
            "Mẫu không thuộc địa điểm của sự kiện",
          );
        }
        const source = parseTemplateLayout(template.layout).layout;
        const { layout } = parseSeatMapLayout(applyTierMapping(source, dto.tier_mapping));
        return seatMapResponse(await this.organizer.createSeatMap(tx, tenant, eventId, layout));
      },
      60000,
    );
  }
}
