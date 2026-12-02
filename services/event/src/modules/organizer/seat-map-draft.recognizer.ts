import { z } from "zod";
import type { Env } from "../../config/env.schema";

// Điểm nối với bộ nhận dạng ảnh (#116). Chưa có nhà cung cấp thật: hợp đồng này có thể đổi khi chọn
// nhà cung cấp (ví dụ thêm tham chiếu ảnh nguồn vào `recognize`).

export const SEAT_MAP_RECOGNIZER = Symbol("SEAT_MAP_RECOGNIZER");

const score = z.number().min(0).max(1);

/** Kết quả nhận dạng; layout được kiểm tiếp bằng luật mẫu sơ đồ trước khi lưu. */
export const recognitionResult = z
  .object({
    layout: z.unknown(),
    confidence: z
      .object({
        overall: score,
        areas: z.array(z.object({ name: z.string().min(1).max(128), score }).strict()).max(300),
      })
      .strict(),
  })
  .strict();

export type RecognitionResult = z.infer<typeof recognitionResult>;

export interface SeatMapRecognizer {
  recognize(): Promise<unknown>;
}

/** Bản nháp cố định, KHÔNG nhận dạng gì. Chỉ để dựng và thử luồng API/giao diện. */
export class StubSeatMapRecognizer implements SeatMapRecognizer {
  recognize(): Promise<RecognitionResult> {
    return Promise.resolve({
      layout: {
        canvas: { width: 1000, height: 700 },
        stage: { shape: "rect", x: 300, y: 20, width: 400, height: 60 },
        zones: [
          {
            name: "Khu A",
            blocks: [
              {
                name: "A1",
                position: { shape: "rect", x: 100, y: 200, width: 350, height: 200 },
                rows: [
                  { label: "A", seats: 12, tier: "T1" },
                  { label: "B", seats: 12, tier: "T1" },
                ],
              },
              {
                name: "A2",
                position: { shape: "rect", x: 550, y: 200, width: 350, height: 200 },
                rows: [
                  { label: "A", seats: 12, tier: "T1" },
                  { label: "B", seats: 12, tier: "T1" },
                ],
              },
            ],
          },
        ],
        ga_areas: [
          {
            name: "Khu đứng",
            tier: "Standing",
            position: { shape: "rect", x: 100, y: 480, width: 800, height: 160 },
          },
        ],
      },
      confidence: {
        overall: 0.4,
        areas: [
          { name: "Sân khấu", score: 0.8 },
          { name: "Khu A", score: 0.5 },
          { name: "Khu đứng", score: 0.3 },
        ],
      },
    });
  }
}

export function createRecognizer(env: Pick<Env, "SEAT_MAP_DRAFT_RECOGNIZER">) {
  return env.SEAT_MAP_DRAFT_RECOGNIZER === "stub" ? new StubSeatMapRecognizer() : null;
}
