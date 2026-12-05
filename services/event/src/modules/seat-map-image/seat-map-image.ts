import sharp from "sharp";
import { ProblemException } from "@ticketing/common";
import { toWebp } from "../banners/banner-image";
import { SEAT_MAP_IMAGE_MAX_EDGE } from "./seat-map-image-file";

export interface ProcessedSeatMapImage {
  image: Buffer;
  width: number;
  height: number;
}

/** Giải mã ảnh người dùng gửi, xuất một bản WebP (cạnh dài ≤ 4096 px, không thumbnail). */
export async function processSeatMapImage(input: Buffer): Promise<ProcessedSeatMapImage> {
  try {
    const image = await toWebp(input, SEAT_MAP_IMAGE_MAX_EDGE, 85);
    const { width, height } = await sharp(image).metadata();
    if (!width || !height) throw new Error("no dimensions");
    return { image, width, height };
  } catch {
    throw new ProblemException("INVALID_IMAGE_CONTENT", 400, "Không giải mã được ảnh tải lên");
  }
}
