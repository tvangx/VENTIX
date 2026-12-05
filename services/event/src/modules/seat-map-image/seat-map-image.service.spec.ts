import sharp from "sharp";
import { ProblemException } from "@ticketing/common";
import type { Env } from "../../config/env.schema";
import type { BannerStorage, StoredBanner } from "../banners/banner.storage";
import type { OrganizerRepository } from "../organizer/organizer.repository";
import type { OrganizerWrites } from "../organizer/organizer-writes";
import { SeatMapImageService } from "./seat-map-image.service";

const TENANT = "5a1f0c3e-7b2d-4c8e-9f10-a1b2c3d4e5f6";
const EVENT = "0b9b7a3e-4c1d-4e2f-9a6b-1d2c3e4f5a6b";
const UPLOAD = "7f1d6c2a-3b4e-4a5f-8c9d-0e1f2a3b4c5d";
const STAGING = `staging/seat-maps/${EVENT}/${UPLOAD}`;
const IDEMPOTENCY = "c3f1a2b4-5d6e-4f70-8a9b-0c1d2e3f4a5b";
const MAX = 100_000;
const BASE = "https://cdn.test/event-banners";

let png: Buffer;
beforeAll(async () => {
  png = await sharp({ create: { width: 40, height: 20, channels: 3, background: "#123456" } })
    .png()
    .toBuffer();
});

function rejects(promise: Promise<unknown>, status: number, code: string) {
  return expect(promise).rejects.toMatchObject({ constructor: ProblemException, status, code });
}

function setup(over: { status?: string; stored?: StoredBanner | null; body?: Buffer } = {}) {
  const event = { id: EVENT, organizerId: TENANT, status: over.status ?? "DRAFT", version: 3 };
  const repo = {
    event: jest.fn(async (tenant: string) => (tenant === TENANT ? event : null)),
  };
  const tx = { $queryRaw: jest.fn(async () => []) };
  const writes = {
    run: jest.fn(
      async (
        _t: string,
        _k: string | undefined,
        _op: string,
        _payload: object,
        write: (tx: object) => Promise<object>,
      ) => write(tx),
    ),
  };
  const stored =
    over.stored === undefined
      ? { size: png.length, contentType: "image/png", head: png.subarray(0, 12) }
      : over.stored;
  const storage = {
    presignUpload: jest.fn(async (_key: string, _type: string, _size: number) => ({
      url: "http://minio.test/event-banners/signed",
      headers: { "Content-Type": "image/png" },
    })),
    inspect: jest.fn(async () => stored),
    read: jest.fn(async () => over.body ?? png),
    putPublic: jest.fn(async (_key: string, _body: Buffer, _type: string) => undefined),
    remove: jest.fn(async (_key: string) => undefined),
  };
  const env = {
    UPLOAD_MAX_BYTES: MAX,
    UPLOAD_PRESIGN_TTL_SECONDS: 300,
    PUBLIC_ASSET_BASE_URL: BASE,
  } as Env;
  const service = new SeatMapImageService(
    env,
    repo as unknown as OrganizerRepository,
    writes as unknown as OrganizerWrites,
    storage as unknown as BannerStorage,
  );
  return { service, repo, writes, storage, tx };
}

const presignDto = { content_type: "image/png", size_bytes: 500 };

describe("SeatMapImageService.presign", () => {
  it("signs a staging/seat-maps upload under the Idempotency-Key", async () => {
    const { service, storage, writes } = setup();
    const result = (await service.presign(TENANT, EVENT, presignDto, IDEMPOTENCY)) as Record<
      string,
      string | number
    >;
    expect(result).toMatchObject({ method: "PUT", max_bytes: MAX });
    expect(storage.presignUpload).toHaveBeenCalledWith(
      `staging/seat-maps/${EVENT}/${result.upload_id}`,
      "image/png",
      500,
    );
    expect(writes.run).toHaveBeenCalledWith(
      TENANT,
      IDEMPOTENCY,
      `POST events/${EVENT}/seat-map-image/presign`,
      presignDto,
      expect.any(Function),
    );
  });

  it("hides events of another tenant as 404 and never signs", async () => {
    const { service, storage } = setup();
    await rejects(
      service.presign("9d9d9d9d-0000-4000-8000-000000000009", EVENT, presignDto, IDEMPOTENCY),
      404,
      "NOT_FOUND",
    );
    expect(storage.presignUpload).not.toHaveBeenCalled();
  });

  it.each(["PENDING", "APPROVED", "PUBLISHED", "ENDED", "CANCELLED"])(
    "refuses to sign when the event is %s",
    async (status) => {
      const { service, storage } = setup({ status });
      await rejects(
        service.presign(TENANT, EVENT, presignDto, IDEMPOTENCY),
        409,
        "EVENT_NOT_EDITABLE",
      );
      expect(storage.presignUpload).not.toHaveBeenCalled();
    },
  );

  it("rejects unsupported types and sizes above UPLOAD_MAX_BYTES", async () => {
    const { service, storage } = setup();
    await rejects(
      service.presign(TENANT, EVENT, { content_type: "image/gif", size_bytes: 5 }, IDEMPOTENCY),
      400,
      "INVALID_IMAGE_TYPE",
    );
    await rejects(
      service.presign(
        TENANT,
        EVENT,
        { content_type: "image/png", size_bytes: MAX + 1 },
        IDEMPOTENCY,
      ),
      400,
      "IMAGE_TOO_LARGE",
    );
    expect(storage.presignUpload).not.toHaveBeenCalled();
  });
});

describe("SeatMapImageService.confirm", () => {
  const dto = { upload_id: UPLOAD };

  it("publishes one WebP under public/seat-maps, removes staging and takes the upload lock", async () => {
    const { service, storage, tx, writes } = setup();
    const result = (await service.confirm(TENANT, EVENT, dto, IDEMPOTENCY)) as {
      image_key: string;
      image_url: string;
      width: number;
      height: number;
    };
    expect(result.image_key).toMatch(
      new RegExp(`^public/seat-maps/${EVENT}/[0-9a-f-]{36}\\.webp$`),
    );
    expect(result).toMatchObject({
      image_url: `${BASE}/${result.image_key}`,
      width: 40,
      height: 20,
    });
    expect(storage.putPublic).toHaveBeenCalledTimes(1);
    expect(storage.putPublic).toHaveBeenCalledWith(
      result.image_key,
      expect.any(Buffer),
      "image/webp",
    );
    expect(storage.remove).toHaveBeenCalledWith(STAGING);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(writes.run).toHaveBeenCalledWith(
      TENANT,
      IDEMPOTENCY,
      `POST events/${EVENT}/seat-map-image/confirm`,
      { upload_id: UPLOAD },
      expect.any(Function),
    );
  });

  it("does not touch storage for another tenant or a locked event", async () => {
    const other = setup();
    await rejects(
      other.service.confirm("9d9d9d9d-0000-4000-8000-000000000009", EVENT, dto, IDEMPOTENCY),
      404,
      "NOT_FOUND",
    );
    expect(other.storage.inspect).not.toHaveBeenCalled();
    const locked = setup({ status: "PUBLISHED" });
    await rejects(
      locked.service.confirm(TENANT, EVENT, dto, IDEMPOTENCY),
      409,
      "EVENT_NOT_EDITABLE",
    );
    expect(locked.storage.inspect).not.toHaveBeenCalled();
  });

  it("answers UPLOAD_NOT_FOUND when nothing was PUT or it was confirmed already", async () => {
    const { service, storage } = setup({ stored: null });
    await rejects(service.confirm(TENANT, EVENT, dto, IDEMPOTENCY), 404, "UPLOAD_NOT_FOUND");
    expect(storage.putPublic).not.toHaveBeenCalled();
  });

  it("rejects a forged image (magic bytes) and deletes it from staging", async () => {
    const { service, storage } = setup({
      stored: { size: 20, contentType: "image/png", head: Buffer.from("<html>not-an-image") },
    });
    await rejects(service.confirm(TENANT, EVENT, dto, IDEMPOTENCY), 400, "INVALID_IMAGE_CONTENT");
    expect(storage.remove).toHaveBeenCalledWith(STAGING);
    expect(storage.putPublic).not.toHaveBeenCalled();
  });

  it("rejects an object over UPLOAD_MAX_BYTES even if it was PUT", async () => {
    const { service, storage } = setup({
      stored: { size: MAX + 1, contentType: "image/png", head: png.subarray(0, 12) },
    });
    await rejects(service.confirm(TENANT, EVENT, dto, IDEMPOTENCY), 400, "IMAGE_TOO_LARGE");
    expect(storage.remove).toHaveBeenCalledWith(STAGING);
  });

  it("rejects undecodable content with matching magic bytes and deletes staging", async () => {
    const { service, storage } = setup({ body: png.subarray(0, 30) });
    await rejects(service.confirm(TENANT, EVENT, dto, IDEMPOTENCY), 400, "INVALID_IMAGE_CONTENT");
    expect(storage.remove).toHaveBeenCalledWith(STAGING);
    expect(storage.putPublic).not.toHaveBeenCalled();
  });

  it("removes the public object when writing fails midway", async () => {
    const { service, storage } = setup();
    storage.remove.mockImplementationOnce(async () => {
      throw new Error("boom");
    });
    await expect(service.confirm(TENANT, EVENT, dto, IDEMPOTENCY)).rejects.toThrow("boom");
    const [key] = storage.putPublic.mock.calls[0];
    expect(storage.remove).toHaveBeenLastCalledWith(key);
  });
});
