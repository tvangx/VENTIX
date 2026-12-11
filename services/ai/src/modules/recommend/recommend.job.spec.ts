import { createLogger } from "@ticketing/common";
import type { Embedder } from "../embedding/embedder";
import { AiDegradedError } from "../llm/llm.errors";
import { RecommenderJob } from "./recommend.job";
import type { EmbeddingTask, RecoLease, RecoSnapshot, RecoStore } from "./recommend.repository";
import type { NeighborRow } from "./scoring";

class FakeLease implements RecoLease {
  saved: { categories: Map<string, string | null>; neighbors: NeighborRow[] } | null = null;
  embeddings: string[] = [];
  released = false;

  constructor(private readonly snapshot: RecoSnapshot) {}

  itemsMissingEmbedding(): Promise<EmbeddingTask[]> {
    return Promise.resolve(
      this.snapshot.events.map((e) => ({ id: e.id, version: 0, text: e.text })),
    );
  }
  saveEmbedding(task: EmbeddingTask): Promise<void> {
    this.embeddings.push(task.id);
    return Promise.resolve();
  }
  loadSnapshot(): Promise<RecoSnapshot> {
    return Promise.resolve(this.snapshot);
  }
  saveResults(categories: Map<string, string | null>, neighbors: NeighborRow[]): Promise<void> {
    this.saved = { categories, neighbors };
    return Promise.resolve();
  }
  release(): Promise<void> {
    this.released = true;
    return Promise.resolve();
  }
}

const failingEmbedder: Embedder = {
  model: "mock-embedding",
  dim: 768,
  embed: () => Promise.reject(new AiDegradedError("LLM_UNAVAILABLE", "provider failed")),
};

describe("RecommenderJob", () => {
  it("still writes TF-IDF neighbors and categories when the Embedder fails", async () => {
    const lease = new FakeLease({
      events: [
        { id: "a", text: "Đêm nhạc bolero trữ tình", embedding: null, category_slug: null },
        { id: "b", text: "Liveshow bolero trữ tình", embedding: null, category_slug: null },
      ],
      merch: [{ id: "m", event_item_id: "a", category_slug: null }],
      categories: [
        { slug: "bolero-tru-tinh", name: "Bolero", wikidata_ids: [], keywords: ["bolero"] },
      ],
      purchases: [],
      interactions: [],
    });
    const store: RecoStore = { acquire: () => Promise.resolve(lease) };
    const job = new RecommenderJob(
      store,
      failingEmbedder,
      createLogger("ai-test", { level: "silent" }),
      {
        embeddingEnabled: () => true,
        maxInputChars: 8000,
        batchSize: 50,
        pauseMs: 0,
      },
    );

    const result = await job.run();

    expect(result).toMatchObject({ status: "done", embedded: 0, embedFailed: true });
    expect(lease.embeddings).toEqual([]);
    expect(lease.saved?.neighbors.map((n) => `${n.itemId}->${n.neighborId}`)).toEqual([
      "a->b",
      "b->a",
    ]);
    expect(lease.saved?.categories.get("m")).toBe("bolero-tru-tinh");
    expect(lease.released).toBe(true);
  });

  describe("batched embedding (AI-18)", () => {
    const events = ["a", "b", "c", "d", "e"].map((id) => ({
      id,
      text: `Sự kiện ${id}`,
      embedding: null,
      category_slug: null,
    }));
    const snapshot = (): RecoSnapshot => ({
      events,
      merch: [],
      categories: [],
      purchases: [],
      interactions: [],
    });
    const options = {
      embeddingEnabled: () => true,
      maxInputChars: 8000,
      batchSize: 2,
      pauseMs: 1500,
    };
    const silent = createLogger("ai-test", { level: "silent" });

    it("embeds in batches of batchSize, saving each batch, pausing only between batches", async () => {
      const lease = new FakeLease(snapshot());
      const batches: string[][] = [];
      const timeline: string[] = [];
      const embedder: Embedder = {
        model: "mock-embedding",
        dim: 2,
        embed: (texts) => {
          batches.push(texts);
          timeline.push(`embed:${texts.length}`);
          return Promise.resolve(texts.map(() => [1, 0]));
        },
      };
      const sleep = (ms: number): Promise<void> => {
        timeline.push(`sleep:${ms}`);
        return Promise.resolve();
      };
      const job = new RecommenderJob(
        { acquire: () => Promise.resolve(lease) },
        embedder,
        silent,
        options,
        sleep,
      );

      const result = await job.run();

      expect(result).toMatchObject({ status: "done", embedded: 5, embedFailed: false });
      expect(batches).toEqual([
        ["Sự kiện a", "Sự kiện b"],
        ["Sự kiện c", "Sự kiện d"],
        ["Sự kiện e"],
      ]);
      expect(timeline).toEqual(["embed:2", "sleep:1500", "embed:2", "sleep:1500", "embed:1"]);
      expect(lease.embeddings).toEqual(["a", "b", "c", "d", "e"]);
    });

    it("keeps batches saved before a failure (e.g. 429) and still writes neighbors", async () => {
      const lease = new FakeLease(snapshot());
      let call = 0;
      const embedder: Embedder = {
        model: "mock-embedding",
        dim: 2,
        embed: (texts) => {
          call += 1;
          if (call === 2) {
            return Promise.reject(new AiDegradedError("LLM_RATE_LIMITED", "rate limited"));
          }
          return Promise.resolve(texts.map(() => [1, 0]));
        },
      };
      const job = new RecommenderJob(
        { acquire: () => Promise.resolve(lease) },
        embedder,
        silent,
        options,
        () => Promise.resolve(),
      );

      const result = await job.run();

      expect(result).toMatchObject({ status: "done", embedded: 2, embedFailed: true });
      expect(call).toBe(2); // dừng sau lô lỗi, không gọi tiếp lô thứ 3
      expect(lease.embeddings).toEqual(["a", "b"]);
      expect(lease.saved).not.toBeNull();
      expect(lease.released).toBe(true);
    });

    it("does not call the Embedder when AI is disabled", async () => {
      const lease = new FakeLease(snapshot());
      const embed = jest.fn();
      const job = new RecommenderJob(
        { acquire: () => Promise.resolve(lease) },
        { model: "mock-embedding", dim: 2, embed },
        silent,
        { ...options, embeddingEnabled: () => false },
        () => Promise.resolve(),
      );

      await expect(job.run()).resolves.toMatchObject({ embedded: 0, embedFailed: false });
      expect(embed).not.toHaveBeenCalled();
    });
  });
});
