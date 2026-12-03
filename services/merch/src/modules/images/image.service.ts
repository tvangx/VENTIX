import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { ProblemException } from "@ticketing/common";
import { ENV } from "../../app.tokens";
import type { Env } from "../../config/env.schema";
import { CatalogRepository } from "../catalog/catalog.repository";
import { productResponse } from "../catalog/catalog.responses";
import { OrganizerWrites, notFound } from "../catalog/organizer-writes";
import type { ConfirmImageDto, PresignImageDto } from "./image.dto";
import { ImageStorage } from "./image.storage";
import {
  isImageContentType,
  matchesMagicBytes,
  newPublicImageKeys,
  stagingKey,
} from "./image-file";
import { processImage } from "./image-processing";

/** Upload ảnh sản phẩm hai bước, cùng luồng với banner sự kiện (S-605). */
@Injectable()
export class ImageService {
  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly repo: CatalogRepository,
    private readonly writes: OrganizerWrites,
    private readonly storage: ImageStorage,
  ) {}

  async presign(tenant: string, productId: string, dto: PresignImageDto, key: string | undefined) {
    if (!(await this.repo.product(tenant, productId))) throw notFound();
    if (dto.size_bytes > this.env.UPLOAD_MAX_BYTES) throw this.tooLarge();
    const operation = `POST products/${productId}/image/presign`;
    return this.writes.run(tenant, key, operation, dto, async () => {
      const uploadId = randomUUID();
      const upload = await this.storage.presignUpload(
        stagingKey(productId, uploadId),
        dto.content_type,
        dto.size_bytes,
      );
      const ttlMs = this.env.UPLOAD_PRESIGN_TTL_SECONDS * 1000;
      return {
        upload_id: uploadId,
        method: "PUT",
        url: upload.url,
        headers: upload.headers,
        expires_at: new Date(Date.now() + ttlMs).toISOString(),
        max_bytes: this.env.UPLOAD_MAX_BYTES,
      };
    });
  }

  async confirm(tenant: string, productId: string, dto: ConfirmImageDto, key: string | undefined) {
    // Kiểm tra tenant trước khi chạm vào kho để không dò object của tenant khác.
    if (!(await this.repo.product(tenant, productId))) throw notFound();
    const staging = stagingKey(productId, dto.upload_id);
    const operation = `POST products/${productId}/image/confirm`;
    return this.writes.run(tenant, key, operation, dto, async (tx) => {
      const source = await this.verifyStaged(staging);
      const processed = await processImage(source).catch(async (error: unknown) => {
        await this.storage.remove(staging);
        throw error;
      });
      const keys = newPublicImageKeys(productId);
      try {
        await this.storage.putPublic(keys.image, processed.image, "image/webp");
        await this.storage.putPublic(keys.thumbnail, processed.thumbnail, "image/webp");
        const product = await this.repo.setImage(tx, tenant, productId, dto.version, keys.image);
        await this.storage.remove(staging);
        return productResponse(product, this.env.PUBLIC_ASSET_BASE_URL);
      } catch (error) {
        // Ghi DB hỏng (sai version...) thì không để lại bản công khai mồ côi.
        await Promise.all([this.storage.remove(keys.image), this.storage.remove(keys.thumbnail)]);
        throw error;
      }
    });
  }

  private tooLarge() {
    return new ProblemException(
      "IMAGE_TOO_LARGE",
      400,
      `Ảnh tối đa ${this.env.UPLOAD_MAX_BYTES} byte`,
    );
  }

  private async verifyStaged(key: string): Promise<Buffer> {
    const stored = await this.storage.inspect(key);
    if (!stored) {
      throw new ProblemException(
        "UPLOAD_NOT_FOUND",
        404,
        "Không thấy ảnh tải lên (chưa PUT, đã xác nhận hoặc đã hết hạn)",
      );
    }
    const type = stored.contentType?.split(";")[0]?.trim().toLowerCase() ?? "";
    let rejection: ProblemException | null = null;
    if (stored.size > this.env.UPLOAD_MAX_BYTES) {
      rejection = this.tooLarge();
    } else if (!isImageContentType(type) || !matchesMagicBytes(type, stored.head)) {
      rejection = new ProblemException(
        "INVALID_IMAGE_CONTENT",
        400,
        "Nội dung file không phải ảnh JPEG, PNG hoặc WebP như khai báo",
      );
    }
    if (rejection) {
      await this.storage.remove(key);
      throw rejection;
    }
    return this.storage.read(key);
  }
}
