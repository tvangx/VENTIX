import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { ProblemException } from "@ticketing/common";
import { ENV } from "../../app.tokens";
import type { Env } from "../../config/env.schema";
import { OrganizerRepository } from "../organizer/organizer.repository";
import { OrganizerWrites, checkEditable, notFound } from "../organizer/organizer-writes";
import type { ConfirmBannerDto, PresignBannerDto } from "./banner.dto";
import { BannerStorage } from "./banner.storage";
import { processBanner } from "./banner-image";
import { verifyStagedImage } from "./staged-image";
import {
  isBannerContentType,
  newPublicBannerKeys,
  publicAssetUrl,
  stagingKey,
  thumbnailKeyFor,
} from "./banner-file";

/**
 * Confirm xử lý ảnh (sharp) và ghi MinIO bên trong transaction để giữ idempotency + khóa phiên bản
 * atomic; ngưỡng mặc định 15 giây không đủ cho ảnh lớn, nên dùng cùng mức với tạo sơ đồ chỗ ngồi.
 */
export const CONFIRM_TRANSACTION_TIMEOUT_MS = 60_000;

@Injectable()
export class BannerService {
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
    dto: PresignBannerDto,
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
      "POST events/" + eventId.toLowerCase() + "/banner/presign",
      { content_type: contentType, size_bytes: dto.size_bytes },
      async () => {
        const uploadId = randomUUID();
        const upload = await this.storage.presignUpload(
          stagingKey(event.id, uploadId),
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
   * Bước 3: kiểm tra object staging, xử lý bằng sharp, ghi bản công khai, gắn `banner_key`
   * cùng khóa phiên bản và Idempotency-Key, rồi xóa staging.
   */
  async confirm(
    tenant: string,
    eventId: string,
    dto: ConfirmBannerDto,
    idempotencyKey: string | undefined,
  ) {
    // Kiểm tra tenant trước khi chạm vào kho để không dò object của tenant khác.
    if (!(await this.repo.event(tenant, eventId))) throw notFound();
    const staging = stagingKey(eventId, dto.upload_id);

    return this.writes.run(
      tenant,
      idempotencyKey,
      "POST events/" + eventId.toLowerCase() + "/banner/confirm",
      { upload_id: dto.upload_id.toLowerCase(), version: dto.version },
      async (tx) => {
        const source = await verifyStagedImage(this.storage, this.env.UPLOAD_MAX_BYTES, staging);
        const processed = await processBanner(source).catch(async (error: unknown) => {
          // Qua được bước nhận dạng nhưng không giải mã được: file hỏng, xóa như các ca từ chối khác.
          await this.storage.remove(staging);
          throw error;
        });
        const keys = newPublicBannerKeys(eventId);
        try {
          await this.storage.putPublic(keys.banner, processed.banner, "image/webp");
          await this.storage.putPublic(keys.thumbnail, processed.thumbnail, "image/webp");
          const updated = await this.repo.updateEvent(tx, tenant, eventId, {
            banner_key: keys.banner,
            version: dto.version,
          });
          await this.storage.remove(staging);
          return {
            banner_key: keys.banner,
            banner_url: publicAssetUrl(this.env.PUBLIC_ASSET_BASE_URL, keys.banner),
            thumbnail_url: publicAssetUrl(
              this.env.PUBLIC_ASSET_BASE_URL,
              thumbnailKeyFor(keys.banner),
            ),
            version: updated.version,
          };
        } catch (error) {
          // Ghi DB hỏng (sai version, sự kiện đã khóa...) thì không để lại bản công khai mồ côi.
          await Promise.all([
            this.storage.remove(keys.banner),
            this.storage.remove(keys.thumbnail),
          ]);
          throw error;
        }
      },
      CONFIRM_TRANSACTION_TIMEOUT_MS,
    );
  }
}
