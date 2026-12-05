import sharp from "sharp";
import { processSeatMapImage } from "./seat-map-image";

async function image(format: "jpeg" | "png" | "webp", width: number, height: number) {
  const source = sharp({ create: { width, height, channels: 3, background: "#336699" } });
  return source.toFormat(format).toBuffer();
}

describe("processSeatMapImage", () => {
  it.each(["jpeg", "png", "webp"] as const)("converts %s to WebP", async (format) => {
    const result = await processSeatMapImage(await image(format, 640, 480));
    expect(await sharp(result.image).metadata()).toMatchObject({
      format: "webp",
      width: 640,
      height: 480,
    });
    expect(result).toMatchObject({ width: 640, height: 480 });
  });

  it("downsizes the long edge to 4096 px keeping the aspect ratio", async () => {
    const result = await processSeatMapImage(await image("png", 6000, 3000));
    expect(result).toMatchObject({ width: 4096, height: 2048 });
  });

  it("never enlarges a small image", async () => {
    expect(await processSeatMapImage(await image("png", 100, 50))).toMatchObject({
      width: 100,
      height: 50,
    });
  });

  it("rejects bytes that pass the magic check but do not decode", async () => {
    const truncated = (await image("png", 300, 300)).subarray(0, 40);
    await expect(processSeatMapImage(truncated)).rejects.toMatchObject({
      code: "INVALID_IMAGE_CONTENT",
      status: 400,
    });
  });
});
