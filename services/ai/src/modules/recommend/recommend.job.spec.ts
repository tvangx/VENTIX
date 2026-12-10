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
});
