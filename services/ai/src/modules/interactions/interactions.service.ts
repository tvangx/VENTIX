import { Inject, Injectable } from "@nestjs/common";
import { MetricsService } from "../../metrics/metrics";
import { PgInteractionStore, type InteractionInput } from "./interactions.repository";

/** Cùng người + item + kind trong 30 phút chỉ tính một lượt (tải lại trang, bấm lặp). */
export const INTERACTION_DEDUP_WINDOW_S = 30 * 60;

@Injectable()
export class InteractionsService {
  constructor(
    @Inject(PgInteractionStore) private readonly store: PgInteractionStore,
    private readonly metrics: MetricsService,
  ) {}

  async record(input: InteractionInput): Promise<boolean> {
    const recorded = await this.store.record(input, INTERACTION_DEDUP_WINDOW_S);
    this.metrics.interactions.inc({
      kind: input.kind,
      item_type: input.itemType,
      result: recorded ? "recorded" : "ignored",
    });
    return recorded;
  }
}
