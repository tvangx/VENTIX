import { Inject, Injectable } from "@nestjs/common";
import { PgInteractionStore, type InteractionInput } from "./interactions.repository";

/** Cùng người + item + kind trong 30 phút chỉ tính một lượt (tải lại trang, bấm lặp). */
export const INTERACTION_DEDUP_WINDOW_S = 30 * 60;

@Injectable()
export class InteractionsService {
  constructor(@Inject(PgInteractionStore) private readonly store: PgInteractionStore) {}

  record(input: InteractionInput): Promise<boolean> {
    return this.store.record(input, INTERACTION_DEDUP_WINDOW_S);
  }
}
