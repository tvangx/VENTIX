import { maskPii } from "../../guardrail/pii";
import { chunkMarkdown, embeddingText } from "../../kb/chunker";
import { DEFAULT_RAG_EVAL_PATH, loadKbSources } from "../../kb/kb-sources";
import type { AiPurpose } from "../../llm/llm.types";
import { stripControlChars } from "../chat.service";
import { loadRagEvalSet } from "./rag-eval-set";

/**
 * Mọi văn bản mà eval trong CI (AI-12) sẽ embed: chunk KB (đúng chuỗi của kb-indexer) và MỌI câu
 * của bộ eval, ở cả dạng gốc (lượt truy xuất) lẫn dạng ChatService đưa vào truy xuất
 * (bỏ ký tự điều khiển rồi che PII). Dùng chung cho `eval:fixture` (sinh) và `eval:ci` (kiểm phủ).
 */
export function fixtureTexts(evalPath = DEFAULT_RAG_EVAL_PATH): {
  text: string;
  purpose: AiPurpose;
}[] {
  const chunks = loadKbSources().flatMap((doc) =>
    chunkMarkdown(doc.content).map((c) => ({
      text: embeddingText(doc.title, c),
      purpose: "kb-index" as const,
    })),
  );
  const questions = loadRagEvalSet(evalPath).flatMap((c) => [
    { text: c.question, purpose: "query-embed" as const },
    { text: maskPii(stripControlChars(c.question)).text, purpose: "query-embed" as const },
  ]);
  return [...chunks, ...questions];
}
