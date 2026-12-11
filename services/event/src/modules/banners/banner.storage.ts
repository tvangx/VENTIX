import { Inject, Injectable, OnModuleDestroy } from "@nestjs/common";
import { ProblemException } from "@ticketing/common";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { ENV } from "../../app.tokens";
import type { Env } from "../../config/env.schema";
import { BANNER_SNIFF_BYTES, type BannerContentType } from "./banner-file";

export interface PresignedUpload {
  url: string;
  headers: Record<string, string>;
}

export interface StoredBanner {
  size: number;
  contentType: string | undefined;
  /** Tối đa `BANNER_SNIFF_BYTES` byte đầu của object. */
  head: Buffer;
}

const STORAGE_TIMEOUT_MS = 5000;

function isMissing(error: unknown): boolean {
  const e = error as { name?: string; $metadata?: { httpStatusCode?: number } };
  return e?.name === "NotFound" || e?.name === "NoSuchKey" || e?.$metadata?.httpStatusCode === 404;
}

/** Kho banner trên MinIO/S3. Chỉ chứa thao tác I/O; quy tắc nghiệp vụ nằm ở BannerService. */
@Injectable()
export class BannerStorage implements OnModuleDestroy {
  private readonly client?: S3Client;
  /** Chỉ để ký URL cho trình duyệt: chữ ký bao gồm host nên không thể đổi host sau khi ký. */
  private readonly signer?: S3Client;

  constructor(@Inject(ENV) private readonly env: Env) {
    if (env.MINIO_ACCESS_KEY && env.MINIO_SECRET_KEY) {
      const options = {
        region: "us-east-1",
        forcePathStyle: true,
        maxAttempts: 2,
        requestChecksumCalculation: "WHEN_REQUIRED",
        credentials: { accessKeyId: env.MINIO_ACCESS_KEY, secretAccessKey: env.MINIO_SECRET_KEY },
      } as const;
      this.client = new S3Client({ ...options, endpoint: env.MINIO_ENDPOINT });
      this.signer = new S3Client({
        ...options,
        endpoint: env.MINIO_PUBLIC_ENDPOINT ?? env.MINIO_ENDPOINT,
      });
    }
  }

  onModuleDestroy(): void {
    this.client?.destroy();
    this.signer?.destroy();
  }

  private configured(): S3Client {
    if (!this.client) {
      throw new ProblemException("STORAGE_NOT_CONFIGURED", 503, "Chưa cấu hình kho ảnh banner");
    }
    return this.client;
  }

  /** URL PUT có chữ ký: ràng buộc Content-Type và Content-Length đúng giá trị đã xác thực. */
  async presignUpload(
    key: string,
    contentType: BannerContentType,
    sizeBytes: number,
  ): Promise<PresignedUpload> {
    this.configured();
    try {
      const url = await getSignedUrl(
        this.signer!,
        new PutObjectCommand({
          Bucket: this.env.MINIO_BUCKET,
          Key: key,
          ContentType: contentType,
          ContentLength: sizeBytes,
        }),
        {
          expiresIn: this.env.UPLOAD_PRESIGN_TTL_SECONDS,
          signableHeaders: new Set(["content-type", "content-length"]),
        },
      );
      return { url, headers: { "Content-Type": contentType } };
    } catch {
      throw new ProblemException("STORAGE_UNAVAILABLE", 503, "Không tạo được link tải ảnh lên");
    }
  }

  /** Trả `null` nếu object chưa tồn tại; ngược lại kích thước, content-type và các byte đầu. */
  async inspect(key: string): Promise<StoredBanner | null> {
    const client = this.configured();
    const abortSignal = AbortSignal.timeout(STORAGE_TIMEOUT_MS);
    try {
      const head = await client.send(
        new HeadObjectCommand({ Bucket: this.env.MINIO_BUCKET, Key: key }),
        { abortSignal },
      );
      const object = await client.send(
        new GetObjectCommand({
          Bucket: this.env.MINIO_BUCKET,
          Key: key,
          Range: `bytes=0-${BANNER_SNIFF_BYTES - 1}`,
        }),
        { abortSignal },
      );
      const bytes = object.Body
        ? Buffer.from(await object.Body.transformToByteArray())
        : Buffer.alloc(0);
      return { size: head.ContentLength ?? 0, contentType: head.ContentType, head: bytes };
    } catch (error) {
      if (isMissing(error)) return null;
      throw new ProblemException("STORAGE_UNAVAILABLE", 503, "Không kiểm tra được ảnh đã tải lên");
    }
  }

  /** Object có tồn tại không (HEAD). Lỗi kho không phải 404 được báo là kho không sẵn sàng. */
  async exists(key: string): Promise<boolean> {
    const client = this.configured();
    try {
      await client.send(new HeadObjectCommand({ Bucket: this.env.MINIO_BUCKET, Key: key }), {
        abortSignal: AbortSignal.timeout(STORAGE_TIMEOUT_MS),
      });
      return true;
    } catch (error) {
      if (isMissing(error)) return false;
      throw new ProblemException("STORAGE_UNAVAILABLE", 503, "Không kiểm tra được ảnh nền");
    }
  }

  /** Đọc toàn bộ object (đã được `inspect` xác nhận nhỏ hơn giới hạn). */
  async read(key: string): Promise<Buffer> {
    const client = this.configured();
    try {
      const object = await client.send(
        new GetObjectCommand({ Bucket: this.env.MINIO_BUCKET, Key: key }),
        { abortSignal: AbortSignal.timeout(STORAGE_TIMEOUT_MS * 4) },
      );
      return Buffer.from(await (object.Body?.transformToByteArray() ?? new Uint8Array()));
    } catch {
      throw new ProblemException("STORAGE_UNAVAILABLE", 503, "Không đọc được ảnh đã tải lên");
    }
  }

  /** Ghi object công khai bất biến (tên chứa UUID nên cache dài hạn là an toàn). */
  async putPublic(key: string, body: Buffer, contentType: string): Promise<void> {
    const client = this.configured();
    try {
      await client.send(
        new PutObjectCommand({
          Bucket: this.env.MINIO_BUCKET,
          Key: key,
          Body: body,
          ContentType: contentType,
          CacheControl: "public, max-age=31536000, immutable",
        }),
        { abortSignal: AbortSignal.timeout(STORAGE_TIMEOUT_MS * 4) },
      );
    } catch {
      throw new ProblemException("STORAGE_UNAVAILABLE", 503, "Không ghi được ảnh đã xử lý");
    }
  }

  /** Xóa object bị từ chối. Lỗi được nuốt vì object mồ côi không làm sai dữ liệu nghiệp vụ. */
  async remove(key: string): Promise<void> {
    await this.tryRemove(key);
  }

  /** Như `remove` nhưng báo kết quả để nơi gọi ghi log; không bao giờ ném lỗi. */
  async tryRemove(key: string): Promise<boolean> {
    const client = this.client;
    if (!client) return true;
    try {
      await client.send(new DeleteObjectCommand({ Bucket: this.env.MINIO_BUCKET, Key: key }), {
        abortSignal: AbortSignal.timeout(STORAGE_TIMEOUT_MS),
      });
      return true;
    } catch {
      // Dọn mồ côi là best-effort; xem run report S-201b mục 9.
      return false;
    }
  }
}
