import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { neutralizeDelimiters } from "../guardrail/injection";
import type { RetrievedChunk } from "../kb/kb-retriever";

/** Chỉ thị hệ thống có phiên bản (AI_PLAN §10): mỗi `chat_messages` lưu `prompt_version`. */
export interface PromptTemplate {
  system: string;
  /** `<tên>.<phiên bản>+<sha256 8 ký tự>`: sửa file mà quên tăng số vẫn phân biệt được. */
  version: string;
}

/** `src/prompts` khi chạy test, `dist/prompts` khi build (nest-cli copy asset `prompts/**`). */
const PROMPTS_DIR = resolve(__dirname, "..", "..", "prompts");

export const CHAT_PROMPT = { name: "chat-answer", version: "v1" } as const;

export function loadPrompt(name: string, version: string, dir = PROMPTS_DIR): PromptTemplate {
  const system = readFileSync(resolve(dir, `${name}.${version}.md`), "utf8").trim();
  const sha = createHash("sha256").update(system, "utf8").digest("hex").slice(0, 8);
  return { system, version: `${name}.${version}+${sha}` };
}

/** Câu trả lời đúng bằng chuỗi này nghĩa là ngữ cảnh không đủ để trả lời (quy tắc 4 của prompt). */
export const NO_ANSWER_TOKEN = "KHONG_CO_THONG_TIN";

/** Trần ký tự của phần ngữ cảnh, để prompt luôn nằm dưới LLM_MAX_INPUT_CHARS (mặc định 24.000). */
export const CHAT_CONTEXT_MAX_CHARS = 12_000;

export interface ChatPrompt {
  prompt: string;
  /** Nhãn `S1..Sn` → đoạn tài liệu thật sự có trong ngữ cảnh (tập trích nguồn hợp lệ). */
  sources: Map<string, RetrievedChunk>;
}

function sourceBlock(label: string, chunk: RetrievedChunk, maxBody: number): string {
  const header = [`Tiêu đề: ${chunk.title}`, chunk.heading ? `Mục: ${chunk.heading}` : null]
    .filter((line): line is string => line !== null)
    .map(neutralizeDelimiters)
    .join("\n");
  const body = neutralizeDelimiters(chunk.content).slice(0, Math.max(0, maxBody));
  return `<source id="${label}">\n${header}\n\n${body}\n</source>`;
}

/**
 * Dựng prompt người dùng: ngữ cảnh bọc `<context>`/`<source>`, câu hỏi bọc `<question>`. Mọi dữ liệu
 * (cả tài liệu nội bộ) đi qua `neutralizeDelimiters` nên không đóng/mở được thẻ. Đoạn đầu luôn có
 * mặt (cắt bớt nếu quá dài); các đoạn sau chỉ thêm khi còn chỗ.
 */
export function buildChatPrompt(
  question: string,
  chunks: readonly RetrievedChunk[],
  maxContextChars = CHAT_CONTEXT_MAX_CHARS,
): ChatPrompt {
  const sources = new Map<string, RetrievedChunk>();
  const blocks: string[] = [];
  let used = 0;
  for (const chunk of chunks) {
    const label = `S${sources.size + 1}`;
    const remaining = maxContextChars - used;
    const block = sourceBlock(label, chunk, sources.size === 0 ? remaining : chunk.content.length);
    if (sources.size > 0 && block.length > remaining) break;
    sources.set(label, chunk);
    blocks.push(block);
    used += block.length;
  }
  const prompt = [
    "<context>",
    ...blocks,
    "</context>",
    "<question>",
    neutralizeDelimiters(question),
    "</question>",
  ].join("\n");
  return { prompt, sources };
}
