import type { Pool } from "pg";

export type InteractionItemType = "EVENT" | "MERCH";
export type TrackedKind = "VIEW" | "CLICK";

export interface InteractionInput {
  itemType: InteractionItemType;
  refId: string;
  kind: TrackedKind;
  /** Có JWT thì chỉ ghi user_id (không nối anonymous_id với tài khoản). */
  userId: string | null;
  anonymousId: string | null;
}

/** Ghi lượt xem/click do FE gửi (AI-09) vào `interactions`. */
export class PgInteractionStore {
  constructor(private readonly pool: Pool) {}

  /**
   * Một câu lệnh: chỉ ghi khi item tồn tại và đang hiện, và cùng người + item + kind chưa có lượt nào
   * trong `windowSeconds`. Hai request trùng chạy song song vẫn có thể cùng ghi (READ COMMITTED):
   * chấp nhận vì đây là tín hiệu thống kê, không phải dữ liệu nghiệp vụ. Trả true nếu đã ghi.
   */
  async record(input: InteractionInput, windowSeconds: number): Promise<boolean> {
    const result = await this.pool.query(
      `INSERT INTO interactions (user_id, anonymous_id, item_id, kind)
       SELECT $1::uuid, $2, i.id, $5
         FROM items i
        WHERE i.item_type = $3 AND i.ref_id = $4::uuid AND i.status = 'ACTIVE'
          AND NOT EXISTS (
            SELECT 1 FROM interactions x
             WHERE x.item_id = i.id AND x.kind = $5
               AND x.created_at > now() - make_interval(secs => $6)
               AND (CASE WHEN $1::uuid IS NOT NULL THEN x.user_id = $1::uuid
                         ELSE x.anonymous_id = $2 END))`,
      [input.userId, input.anonymousId, input.itemType, input.refId, input.kind, windowSeconds],
    );
    return (result.rowCount ?? 0) > 0;
  }
}
