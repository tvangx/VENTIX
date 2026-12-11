import type { Logger } from "@ticketing/common";
import type { Embedder } from "../embedding/embedder";
import { inferCategories } from "./category";
import type { RecoSnapshot, RecoStore } from "./recommend.repository";
import {
  ALGO_VERSION,
  computeNeighbors,
  cooccurrenceScores,
  DEFAULT_WEIGHTS,
  HybridWeights,
  NeighborRow,
  normalizeByMax,
  TRENDING_WINDOW_DAYS,
  trendingScores,
} from "./scoring";

/** Trần số item được embed mỗi lượt, để một lượt không dùng hết quota bậc miễn phí. */
export const EMBED_PER_RUN = 200;

export interface RecoBuild {
  categories: Map<string, string | null>;
  neighbors: NeighborRow[];
}

/** Lõi thuần của job: thể loại cho mọi item + top-K hàng xóm giữa các sự kiện. */
export function buildRecommendations(
  snapshot: RecoSnapshot,
  now: Date,
  weights: HybridWeights = DEFAULT_WEIGHTS,
): RecoBuild {
  const categories = inferCategories(snapshot.events, snapshot.categories);
  // Merch theo thể loại của sự kiện của nó.
  for (const merch of snapshot.merch) {
    categories.set(
      merch.id,
      merch.event_item_id ? (categories.get(merch.event_item_id) ?? null) : null,
    );
  }
  const popularity = normalizeByMax(trendingScores(snapshot.interactions, now));
  const neighbors = computeNeighbors(
    snapshot.events,
    cooccurrenceScores(snapshot.purchases),
    popularity,
    weights,
  );
  return { categories, neighbors };
}

export type RecoRunResult =
  | { status: "skipped" }
  | { status: "done"; embedded: number; embedFailed: boolean; events: number; neighbors: number };

export interface RecoJobOptions {
  /** `false` khi AI_ENABLED=false: không gọi Embedder, vẫn tính bằng TF-IDF. */
  embeddingEnabled: () => boolean;
  maxInputChars: number;
  /** Số item mỗi lượt gọi Embedder (EMBED_MAX_BATCH); vector được lưu ngay sau mỗi lô. */
  batchSize: number;
  /** Nghỉ giữa hai lô (RECO_EMBED_PAUSE_MS), chống vượt giới hạn tốc độ bậc miễn phí. */
  pauseMs: number;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Job tính sẵn gợi ý (AI-03): (1) embed item còn thiếu, (2) suy luận thể loại, (3) ghi `item_neighbors`.
 * Embed theo lô, nghỉ giữa các lô và lưu vector ngay sau mỗi lô (AI-18). Embedder lỗi (hết quota,
 * 429, breaker mở, timeout) không làm hỏng job: giữ các lô đã lưu, item còn lại dùng TF-IDF và được
 * embed ở lượt sau.
 */
export class RecommenderJob {
  constructor(
    private readonly store: RecoStore,
    private readonly embedder: Embedder,
    private readonly logger: Logger,
    private readonly options: RecoJobOptions,
    private readonly sleep: (ms: number) => Promise<void> = defaultSleep,
  ) {}

  async run(now: () => Date = () => new Date()): Promise<RecoRunResult> {
    const lease = await this.store.acquire();
    if (!lease) {
      this.logger.info({ job: "reco-rebuild" }, "recommendation rebuild skipped: already running");
      return { status: "skipped" };
    }
    try {
      let embedded = 0;
      let embedFailed = false;
      if (this.options.embeddingEnabled()) {
        const tasks = await lease.itemsMissingEmbedding(EMBED_PER_RUN);
        const size = Math.max(1, this.options.batchSize);
        for (let start = 0; start < tasks.length; start += size) {
          if (start > 0 && this.options.pauseMs > 0) await this.sleep(this.options.pauseMs);
          const batch = tasks.slice(start, start + size);
          let vectors: number[][];
          try {
            vectors = await this.embedder.embed(
              batch.map((task) => task.text.slice(0, this.options.maxInputChars)),
              "item-index",
            );
          } catch (error: unknown) {
            embedFailed = true;
            // Chỉ tên lỗi: thông điệp lỗi nhà cung cấp có thể lặp lại nội dung đầu vào.
            const reason = error instanceof Error ? error.name : "unknown";
            this.logger.warn(
              { job: "reco-rebuild", reason, embedded, remaining: tasks.length - start },
              "embedding failed, keeping saved batches; rest uses TF-IDF",
            );
            break;
          }
          for (const [i, task] of batch.entries()) {
            const vector = vectors[i];
            if (!vector) continue;
            await lease.saveEmbedding(task, vector, this.embedder.model);
            embedded += 1;
          }
        }
      }
      const at = now();
      const snapshot = await lease.loadSnapshot(
        new Date(at.getTime() - TRENDING_WINDOW_DAYS * 86_400_000),
      );
      const build = buildRecommendations(snapshot, at);
      await lease.saveResults(build.categories, build.neighbors, ALGO_VERSION);
      const result = {
        status: "done" as const,
        embedded,
        embedFailed,
        events: snapshot.events.length,
        neighbors: build.neighbors.length,
      };
      this.logger.info({ job: "reco-rebuild", ...result }, "recommendation rebuild done");
      return result;
    } finally {
      await lease.release();
    }
  }
}
