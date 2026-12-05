import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { ProblemException } from "@ticketing/common";
import { ENV } from "../../app.tokens";
import type { Env } from "../../config/env.schema";
import { BannerStorage } from "../banners/banner.storage";
import { isBannerContentType, publicAssetUrl } from "../banners/banner-file";
import { verifyStagedImage } from "../banners/staged-image";
import { OrganizerRepository } from "../organizer/organizer.repository";
import { OrganizerWrites, checkEditable, notFound } from "../organizer/organizer-writes";
import type { ConfirmSeatMapImageDto, PresignSeatMapImageDto } from "./seat-map-image.dto";
import { newSeatMapImageKey, seatMapStagingKey } from "./seat-map-image-file";
import { processSeatMapImage } from "./seat-map-image";

/** Tái dùng luồng presign → PUT → confirm của banner (S-605), khác khóa object và không thumbnail. */
@Injectable()
export class SeatMapImageService {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly repo: OrganizerRepository,
    private readonly writes: OrganizerWrites,
    private readonly storage: BannerStorage,
  ) {}

  /** Bước 1: xác thực tenant, trạng thái, loại, kích thước; trả URL PUT vào khu staging. */
  async presign(
    tenant: string,
    eventId: string,
    dto: PresignSeatMapImageDto,
    idempotencyKey: string | undefined,
  ) {
    const event = await this.repo.event(tenant, eventId);
    if (!event) throw notFound();
    checkEditable(event.status);
    if (!isBannerContentType(dto.content_type)) {
      throw new ProblemException("INVALID_IMAGE_TYPE", 400, "Chỉ nhận ảnh JPEG, PNG hoặc WebP");
    }
    const contentType = dto.content_type;
    if (dto.size_bytes > this.env.UPLOAD_MAX_BYTES) {
      throw new ProblemException(
        "IMAGE_TOO_LARGE",
        400,
        `Ảnh tối đa ${this.env.UPLOAD_MAX_BYTES} byte`,
      );
    }
    return this.writes.run(
      tenant,
      idempotencyKey,
      "POST events/" + eventId.toLowerCase() + "/seat-map-image/presign",
      { content_type: contentType, size_bytes: dto.size_bytes },
      async () => {
        const uploadId = randomUUID();
        const upload = await this.storage.presignUpload(
          seatMapStagingKey(event.id, uploadId),
          contentType,
          dto.size_bytes,
        );
        return {
          upload_id: uploadId,
          method: "PUT",
          url: upload.url,
          headers: upload.headers,
          expires_at: new Date(
            Date.now() + this.env.UPLOAD_PRESIGN_TTL_SECONDS * 1000,
          ).toISOString(),
          max_bytes: this.env.UPLOAD_MAX_BYTES,
        };
      },
    );
  }

  /**
   * Bước 3: kiểm tra object staging, xử lý bằng sharp, ghi bản công khai rồi xóa staging.
   * Xác nhận không đổi dữ liệu nghiệp vụ: ảnh chỉ gắn vào sơ đồ khi Organizer tạo seat map
   * với `layout.background.image_key`. Khóa advisory theo upload_id làm hai confirm song song
   * (khác Idempotency-Key) nối tiếp nhau; lượt sau thấy staging đã bị xóa và nhận UPLOAD_NOT_FOUND.
   */
  async confirm(
    tenant: string,
    eventId: string,
    dto: ConfirmSeatMapImageDto,
    idempotencyKey: string | undefined,
  ) {
    // Kiểm tra tenant trước khi chạm vào kho để không dò object của tenant khác.
    const event = await this.repo.event(tenant, eventId);
    if (!event) throw notFound();
    checkEditable(event.status);
    const uploadId = dto.upload_id.toLowerCase();
    const staging = seatMapStagingKey(eventId, uploadId);

    return this.writes.run(
      tenant,
      idempotencyKey,
      "POST events/" + eventId.toLowerCase() + "/seat-map-image/confirm",
      { upload_id: uploadId },
      async (tx) => {
        await tx.$queryRaw`
          SELECT pg_advisory_xact_lock(hashtextextended(${"seat-map-image:" + staging}, 0))::text
        `;
        const source = await verifyStagedImage(this.storage, this.env.UPLOAD_MAX_BYTES, staging);
        const processed = await processSeatMapImage(source).catch(async (error: unknown) => {
          // Qua được bước nhận dạng nhưng không giải mã được: file hỏng, xóa như các ca từ chối khác.
          await this.storage.remove(staging);
          throw error;
        });
        const key = newSeatMapImageKey(eventId);
        try {
          await this.storage.putPublic(key, processed.image, "image/webp");
          await this.storage.remove(staging);
          return {
            image_key: key,
            image_url: publicAssetUrl(this.env.PUBLIC_ASSET_BASE_URL, key),
            width: processed.width,
            height: processed.height,
          };
        } catch (error) {
          // Không để lại bản công khai mồ côi khi bước sau ghi kho thất bại.
          await this.storage.remove(key);
          throw error;
        }
      },
    );
  }
}
