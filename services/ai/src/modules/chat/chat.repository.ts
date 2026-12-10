import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import type { ChatIntent } from "./chat-policy";

export type AnswerMode = "LLM" | "RETRIEVAL_ONLY" | "REFUSED" | "TEMPLATE";

/** Lịch sử chat chỉ giữ 30 ngày (ADR-0026 quyết định 7); khớp DEFAULT của cột `expires_at`. */
export const CHAT_TTL_DAYS = 30;

/** Một lượt hỏi đáp. MỌI văn bản ở đây đã qua `maskPii` (repository không tự che). */
export interface ChatTurn {
  sessionId: string | null;
  userId: string | null;
  question: string;
  answer: string;
  intent: ChatIntent;
  answerMode: AnswerMode;
  retrievedChunkIds: string[];
  citedChunkIds: string[];
  confidence: number | null;
  model: string | null;
  promptVersion: string | null;
  latencyMs: number;
}

export interface SavedTurn {
  sessionId: string;
  messageId: string;
}

export interface ChatStore {
  saveTurn(turn: ChatTurn): Promise<SavedTurn>;
  /** Xóa tin nhắn và phiên đã quá hạn; trả số hàng đã xóa. */
  purgeExpired(): Promise<{ messages: number; sessions: number }>;
}

export class PgChatStore implements ChatStore {
  constructor(private readonly pool: Pool) {}

  /**
   * Ghi câu hỏi + câu trả lời trong MỘT transaction. Phiên cũ chỉ được dùng lại khi còn hạn và đúng
   * chủ (`user_id IS NOT DISTINCT FROM`, khách = null): kiểm-rồi-gia-hạn là một UPDATE có điều kiện.
   * Không khớp thì tạo phiên mới, nên session_id của người khác không đọc hay ghi được gì.
   */
  async saveTurn(turn: ChatTurn): Promise<SavedTurn> {
    return this.inTransaction(async (client) => {
      let sessionId: string | null = null;
      if (turn.sessionId) {
        const { rows } = await client.query<{ id: string }>(
          `UPDATE chat_sessions
           SET last_active_at = now(), expires_at = now() + make_interval(days => $3)
           WHERE id = $1 AND expires_at > now() AND user_id IS NOT DISTINCT FROM $2::uuid
           RETURNING id`,
          [turn.sessionId, turn.userId, CHAT_TTL_DAYS],
        );
        sessionId = rows[0]?.id ?? null;
      }
      if (!sessionId) {
        sessionId = randomUUID();
        await client.query(
          `INSERT INTO chat_sessions (id, user_id, expires_at)
           VALUES ($1, $2, now() + make_interval(days => $3))`,
          [sessionId, turn.userId, CHAT_TTL_DAYS],
        );
      }
      await client.query(
        `INSERT INTO chat_messages (id, session_id, role, content, intent)
         VALUES ($1, $2, 'USER', $3, $4)`,
        [randomUUID(), sessionId, turn.question, turn.intent],
      );
      const messageId = randomUUID();
      await client.query(
        `INSERT INTO chat_messages
           (id, session_id, role, content, intent, retrieved_chunk_ids, cited_chunk_ids,
            confidence, answer_mode, model, prompt_version, latency_ms)
         VALUES ($1, $2, 'ASSISTANT', $3, $4, $5::uuid[], $6::uuid[], $7, $8, $9, $10, $11)`,
        [
          messageId,
          sessionId,
          turn.answer,
          turn.intent,
          turn.retrievedChunkIds,
          turn.citedChunkIds,
          turn.confidence,
          turn.answerMode,
          turn.model,
          turn.promptVersion,
          turn.latencyMs,
        ],
      );
      return { sessionId, messageId };
    });
  }

  async purgeExpired(): Promise<{ messages: number; sessions: number }> {
    const messages = await this.pool.query(`DELETE FROM chat_messages WHERE expires_at <= now()`);
    // Xóa phiên kéo theo (CASCADE) tin nhắn còn lại của nó.
    const sessions = await this.pool.query(`DELETE FROM chat_sessions WHERE expires_at <= now()`);
    return { messages: messages.rowCount ?? 0, sessions: sessions.rowCount ?? 0 };
  }

  private async inTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await work(client);
      await client.query("COMMIT");
      return result;
    } catch (error: unknown) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
}
