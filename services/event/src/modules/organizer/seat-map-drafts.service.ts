import { Inject, Injectable } from "@nestjs/common";
import { Logger, ProblemException } from "@ticketing/common";
import type { Prisma } from "../../../generated/client";
import { ENV, LOGGER } from "../../app.tokens";
import type { Env } from "../../config/env.schema";
import { OrganizerRepository } from "./organizer.repository";
import { seatMapDraftResponse } from "./organizer.responses";
import { OrganizerWrites, required } from "./organizer-writes";
import {
  recognitionResult,
  SEAT_MAP_RECOGNIZER,
  type SeatMapRecognizer,
} from "./seat-map-draft.recognizer";
import { SeatMapDraftsRepository } from "./seat-map-drafts.repository";
import { parseTemplateLayout } from "./seat-map.template";

const HOUR_MS = 3_600_000;

@Injectable()
export class SeatMapDraftsService {
  constructor(
    private readonly repo: SeatMapDraftsRepository,
    private readonly organizer: OrganizerRepository,
    private readonly writes: OrganizerWrites,
    @Inject(SEAT_MAP_RECOGNIZER) private readonly recognizer: SeatMapRecognizer | null,
    @Inject(ENV) private readonly env: Env,
    @Inject(LOGGER) private readonly logger: Logger,
  ) {}

  async create(tenant: string, eventId: string, key: string | undefined) {
    if (!this.recognizer) {
      throw new ProblemException(
        "SEAT_MAP_DRAFT_UNAVAILABLE",
        503,
        "Chưa bật nhận dạng sơ đồ từ ảnh; hãy dựng sơ đồ thủ công",
      );
    }
    let created: string | undefined;
    const response = await this.writes.run(
      tenant,
      key,
      "POST events/" + eventId + "/seat-map-drafts",
      {},
      async (tx) => {
        await this.organizer.lockEditableEvent(tx, tenant, eventId);
        // Giữ khóa tới commit để hai yêu cầu song song không cùng vượt hạn mức.
        await this.repo.lockOrganizer(tx, tenant);
        const recent = await this.repo.countSince(tx, tenant, new Date(Date.now() - HOUR_MS));
        if (recent >= this.env.SEAT_MAP_DRAFT_HOURLY_LIMIT) {
          throw new ProblemException(
            "SEAT_MAP_DRAFT_RATE_LIMITED",
            429,
            "Đã đạt số bản nháp tối đa trong 1 giờ, hãy thử lại sau",
          );
        }
        const draft = await this.repo.create(tx, tenant, eventId);
        created = draft.id;
        return seatMapDraftResponse(draft);
      },
    );
    // Chỉ chạy ở lần ghi đầu: gửi lại cùng Idempotency-Key không gọi bộ nhận dạng lần nữa.
    if (created) void this.process(created, this.recognizer);
    return response;
  }

  async get(tenant: string, eventId: string, id: string) {
    const draft = required(await this.repo.find(tenant, eventId, id));
    if (draft.status === "PENDING") {
      const before = new Date(Date.now() - this.env.SEAT_MAP_DRAFT_TIMEOUT_SECONDS * 1000);
      // Tiến trình có thể đã chết giữa chừng (khởi động lại): đóng bản nháp bị bỏ quên khi có người xem.
      if ((await this.repo.expire(id, before)).count === 1) {
        return seatMapDraftResponse(required(await this.repo.find(tenant, eventId, id)));
      }
    }
    return seatMapDraftResponse(draft);
  }

  /** Không bao giờ ném lỗi: mọi thất bại đều ghi thành FAILED. */
  private async process(id: string, recognizer: SeatMapRecognizer) {
    try {
      const parsed = recognitionResult.safeParse(await recognizer.recognize());
      if (!parsed.success) return await this.fail(id, "INVALID_RECOGNITION_RESULT");
      // Kết quả nhận dạng không đáng tin: phải qua đúng luật như mẫu sơ đồ do người dùng gửi.
      const { layout } = parseTemplateLayout(parsed.data.layout);
      await this.repo.complete(
        id,
        layout as Prisma.InputJsonValue,
        parsed.data.confidence as Prisma.InputJsonValue,
      );
    } catch (error) {
      this.logger.error({ err: error, draft_id: id }, "Seat map recognition failed");
      await this.fail(
        id,
        error instanceof ProblemException ? "INVALID_RECOGNITION_RESULT" : "RECOGNITION_FAILED",
      );
    }
  }

  private async fail(id: string, code: string) {
    try {
      await this.repo.fail(id, code);
    } catch (error) {
      this.logger.error({ err: error, draft_id: id }, "Cannot mark seat map draft as failed");
    }
  }
}
