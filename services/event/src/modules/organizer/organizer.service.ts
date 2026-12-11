import { Inject, Injectable } from "@nestjs/common";
import { Logger, ProblemException } from "@ticketing/common";
import { ENV, LOGGER } from "../../app.tokens";
import type { Env } from "../../config/env.schema";
import { isBannerKeyOf } from "../banners/banner-file";
import { BannerStorage } from "../banners/banner.storage";
import { isSeatMapImageKeyOf } from "../seat-map-image/seat-map-image-file";
import type {
  CreateVenueDto,
  UpdateVenueDto,
  CreateEventDto,
  UpdateEventDto,
  CreateTicketClassDto,
  UpdateTicketClassDto,
  CreateSalePhaseDto,
  CreateSeatMapDto,
  UpdateSalePhaseDto,
  PageQuery,
} from "./organizer.dto";
import {
  venueResponse,
  eventResponse,
  ticketClassResponse,
  salePhaseResponse,
  seatMapResponse,
  page,
} from "./organizer.responses";
import { OrganizerRepository } from "./organizer.repository";
import { OrganizerWrites, notFound } from "./organizer-writes";
import { parseSeatMapLayout } from "./seat-map.layout";

function required<T>(row: T | null): T {
  if (!row) throw notFound();
  return row;
}

function invalidBackgroundKey() {
  return new ProblemException(
    "INVALID_BACKGROUND",
    400,
    "image_key không thuộc sự kiện này; hãy dùng image_key do bước confirm trả về",
  );
}

function invalidBannerKey() {
  return new ProblemException(
    "INVALID_BANNER_KEY",
    422,
    "banner_key phải là null hoặc khóa do bước confirm banner của chính sự kiện này trả về",
  );
}

function requireChanges(dto: object) {
  if (!Object.entries(dto).some(([name, value]) => name !== "version" && value !== undefined)) {
    throw new ProblemException("EMPTY_PATCH", 400, "Cần ít nhất một trường thay đổi");
  }
}

@Injectable()
export class OrganizerService {
  constructor(
    @Inject(ENV) private readonly env: Env,
    @Inject(LOGGER) private readonly logger: Logger,
    private readonly repo: OrganizerRepository,
    private readonly writes: OrganizerWrites,
    private readonly storage: BannerStorage,
  ) {}

  async listSeatMaps(tenant: string, eventId: string, query: PageQuery) {
    required(await this.repo.event(tenant, eventId));
    return page(await this.repo.listSeatMaps(tenant, eventId, query), query, (row) =>
      seatMapResponse(row, this.env.PUBLIC_ASSET_BASE_URL),
    );
  }

  async getSeatMap(tenant: string, eventId: string, version: number) {
    return seatMapResponse(
      required(await this.repo.seatMap(tenant, eventId, version)),
      this.env.PUBLIC_ASSET_BASE_URL,
    );
  }

  async createSeatMap(
    tenant: string,
    eventId: string,
    dto: CreateSeatMapDto,
    key: string | undefined,
  ) {
    const { layout } = parseSeatMapLayout(dto.layout);
    const backgroundKey = layout.background?.image_key ?? null;
    if (backgroundKey) {
      // Khóa phải thuộc đúng sự kiện này: không trỏ (rồi xóa) ảnh của sự kiện hay tenant khác.
      if (!isSeatMapImageKeyOf(eventId, backgroundKey)) throw invalidBackgroundKey();
      // Kiểm tenant trước khi hỏi kho để không dò sự tồn tại ảnh của tenant khác.
      required(await this.repo.event(tenant, eventId));
    }
    const replaced: { key: string | null } = { key: null };
    const result = await this.writes.run(
      tenant,
      key,
      "POST events/" + eventId + "/seat-maps",
      layout,
      async (tx) => {
        if (backgroundKey && !(await this.storage.exists(backgroundKey))) {
          throw new ProblemException(
            "INVALID_BACKGROUND",
            400,
            "Ảnh nền chưa được tải lên và xác nhận (hoặc đã bị thay thế)",
          );
        }
        const { map, previousBackgroundKey } = await this.repo.createSeatMap(
          tx,
          tenant,
          eventId,
          layout,
        );
        // Chỉ ghi nhận khi lần ghi này thật sự chạy (replay Idempotency-Key không vào đây).
        replaced.key =
          previousBackgroundKey !== backgroundKey &&
          previousBackgroundKey !== null &&
          isSeatMapImageKeyOf(eventId, previousBackgroundKey)
            ? previousBackgroundKey
            : null;
        return seatMapResponse(map, this.env.PUBLIC_ASSET_BASE_URL);
      },
      60000,
    );
    // Xóa sau khi transaction đã commit; lỗi xóa chỉ log vì không làm sai dữ liệu nghiệp vụ.
    if (replaced.key && !(await this.storage.tryRemove(replaced.key))) {
      this.logger.warn(
        { event_id: eventId, image_key: replaced.key },
        "không xóa được ảnh nền sơ đồ cũ sau khi thay/xóa nền",
      );
    }
    return result;
  }

  async listVenues(tenant: string, query: PageQuery) {
    return page(await this.repo.listVenues(tenant, query), query, venueResponse);
  }

  async getVenue(tenant: string, id: string) {
    return venueResponse(required(await this.repo.venue(tenant, id)));
  }

  createVenue(tenant: string, dto: CreateVenueDto, key: string | undefined) {
    return this.writes.run(tenant, key, "POST " + "venues", dto, async (tx) =>
      venueResponse(await this.repo.createVenue(tx, tenant, dto)),
    );
  }

  updateVenue(tenant: string, id: string, dto: UpdateVenueDto, key: string | undefined) {
    requireChanges(dto);
    return this.writes.run(tenant, key, "PATCH " + "venues" + "/" + id, dto, async (tx) =>
      venueResponse(await this.repo.updateVenue(tx, tenant, id, dto)),
    );
  }

  deleteVenue(tenant: string, id: string, version: number, key: string | undefined) {
    return this.writes.run(tenant, key, "DELETE " + "venues" + "/" + id, { version }, (tx) =>
      this.repo.deleteVenue(tx, tenant, id, version),
    );
  }

  async listEvents(tenant: string, query: PageQuery) {
    return page(await this.repo.listEvents(tenant, query), query, (row) =>
      eventResponse(row, this.env.PUBLIC_ASSET_BASE_URL),
    );
  }

  async getEvent(tenant: string, id: string) {
    return eventResponse(
      required(await this.repo.event(tenant, id)),
      this.env.PUBLIC_ASSET_BASE_URL,
    );
  }

  createEvent(tenant: string, dto: CreateEventDto, key: string | undefined) {
    // Chưa có event id nên chưa thể có khóa banner hợp lệ; banner được gắn qua upload flow.
    if (dto.banner_key) throw invalidBannerKey();
    return this.writes.run(tenant, key, "POST " + "events", dto, async (tx) =>
      eventResponse(await this.repo.createEvent(tx, tenant, dto), this.env.PUBLIC_ASSET_BASE_URL),
    );
  }

  updateEvent(tenant: string, id: string, dto: UpdateEventDto, key: string | undefined) {
    requireChanges(dto);
    return this.writes.run(tenant, key, "PATCH " + "events" + "/" + id, dto, async (tx) => {
      if (dto.banner_key) {
        // Cho phép gửi lại khóa hiện tại (client echo nguyên đối tượng, kể cả khóa seed).
        const current = await tx.event.findFirst({
          where: { id, organizerId: tenant },
          select: { bannerKey: true },
        });
        if (!current) throw notFound();
        if (dto.banner_key !== current.bannerKey && !isBannerKeyOf(id, dto.banner_key)) {
          throw invalidBannerKey();
        }
      }
      return eventResponse(
        await this.repo.updateEvent(tx, tenant, id, dto),
        this.env.PUBLIC_ASSET_BASE_URL,
      );
    });
  }

  deleteEvent(tenant: string, id: string, version: number, key: string | undefined) {
    return this.writes.run(tenant, key, "DELETE " + "events" + "/" + id, { version }, (tx) =>
      this.repo.deleteEvent(tx, tenant, id, version),
    );
  }

  async listTicketClasses(tenant: string, eventId: string, query: PageQuery) {
    required(await this.repo.event(tenant, eventId));
    return page(
      await this.repo.listTicketClasses(tenant, eventId, query),
      query,
      ticketClassResponse,
    );
  }

  async getTicketClass(tenant: string, eventId: string, id: string) {
    return ticketClassResponse(required(await this.repo.ticketClass(tenant, eventId, id)));
  }

  createTicketClass(
    tenant: string,
    eventId: string,
    dto: CreateTicketClassDto,
    key: string | undefined,
  ) {
    return this.writes.run(
      tenant,
      key,
      "POST " + "events/" + eventId + "/ticket-classes",
      dto,
      async (tx) =>
        ticketClassResponse(await this.repo.createTicketClass(tx, tenant, eventId, dto)),
    );
  }

  updateTicketClass(
    tenant: string,
    eventId: string,
    id: string,
    dto: UpdateTicketClassDto,
    key: string | undefined,
  ) {
    requireChanges(dto);
    return this.writes.run(
      tenant,
      key,
      "PATCH " + "events/" + eventId + "/ticket-classes" + "/" + id,
      dto,
      async (tx) =>
        ticketClassResponse(await this.repo.updateTicketClass(tx, tenant, eventId, id, dto)),
    );
  }

  deleteTicketClass(
    tenant: string,
    eventId: string,
    id: string,
    version: number,
    key: string | undefined,
  ) {
    return this.writes.run(
      tenant,
      key,
      "DELETE " + "events/" + eventId + "/ticket-classes" + "/" + id,
      { version },
      (tx) => this.repo.deleteTicketClass(tx, tenant, eventId, id, version),
    );
  }

  async listSalePhases(tenant: string, eventId: string, query: PageQuery) {
    required(await this.repo.event(tenant, eventId));
    return page(await this.repo.listSalePhases(tenant, eventId, query), query, salePhaseResponse);
  }

  async getSalePhase(tenant: string, eventId: string, id: string) {
    return salePhaseResponse(required(await this.repo.salePhase(tenant, eventId, id)));
  }

  createSalePhase(
    tenant: string,
    eventId: string,
    dto: CreateSalePhaseDto,
    key: string | undefined,
  ) {
    return this.writes.run(
      tenant,
      key,
      "POST " + "events/" + eventId + "/sale-phases",
      dto,
      async (tx) => salePhaseResponse(await this.repo.createSalePhase(tx, tenant, eventId, dto)),
    );
  }

  updateSalePhase(
    tenant: string,
    eventId: string,
    id: string,
    dto: UpdateSalePhaseDto,
    key: string | undefined,
  ) {
    requireChanges(dto);
    return this.writes.run(
      tenant,
      key,
      "PATCH " + "events/" + eventId + "/sale-phases" + "/" + id,
      dto,
      async (tx) =>
        salePhaseResponse(await this.repo.updateSalePhase(tx, tenant, eventId, id, dto)),
    );
  }

  deleteSalePhase(
    tenant: string,
    eventId: string,
    id: string,
    version: number,
    key: string | undefined,
  ) {
    return this.writes.run(
      tenant,
      key,
      "DELETE " + "events/" + eventId + "/sale-phases" + "/" + id,
      { version },
      (tx) => this.repo.deleteSalePhase(tx, tenant, eventId, id, version),
    );
  }
}
