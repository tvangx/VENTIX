import { createHash } from "node:crypto";

/**
 * Trần ký tự mỗi chunk. Một mục chính sách thường 300–900 ký tự; mục dài hơn được tách theo
 * đoạn văn để ngữ cảnh đưa cho LLM (AI-06) không bị một mục quá dài chiếm chỗ.
 */
export const KB_CHUNK_MAX_CHARS = 1200;

export interface ChunkDraft {
  /** Thứ tự trong tài liệu, từ 0 (khớp `faq_chunks.ord`). */
  ord: number;
  /** Tiêu đề mục `##`; null với phần mở đầu trước mục đầu tiên. */
  heading: string | null;
  content: string;
}

const HEADING = /^##\s+(.+?)\s*$/;
const TITLE = /^#\s+/;

/** Tách đoạn quá dài: gom các đoạn văn (cách nhau dòng trống) sao cho mỗi phần ≤ maxChars. */
function splitLong(text: string, maxChars: number): string[] {
  if (text.length <= maxChars) return [text];
  const pieces: string[] = [];
  let current = "";
  for (const paragraph of text.split(/\n\s*\n/)) {
    const para = paragraph.trim();
    if (!para) continue;
    const joined = current ? `${current}\n\n${para}` : para;
    if (joined.length <= maxChars) {
      current = joined;
      continue;
    }
    if (current) pieces.push(current);
    // Một đoạn văn đơn lẻ dài hơn trần: cắt cứng (hiếm, chỉ để không vượt trần embedding).
    let rest = para;
    while (rest.length > maxChars) {
      pieces.push(rest.slice(0, maxChars));
      rest = rest.slice(maxChars);
    }
    current = rest;
  }
  if (current) pieces.push(current);
  return pieces;
}

/**
 * Chunk theo mục (AI_PLAN AI-05): mỗi tiêu đề `##` là ranh giới chunk, dòng tiêu đề `#` của tài
 * liệu bị bỏ (đã nằm ở `faq_documents.title`). Văn bản được chuẩn hóa NFC để tsvector và câu hỏi
 * so khớp cùng một dạng dấu tiếng Việt.
 */
export function chunkMarkdown(markdown: string, maxChars = KB_CHUNK_MAX_CHARS): ChunkDraft[] {
  const sections: { heading: string | null; lines: string[] }[] = [{ heading: null, lines: [] }];
  for (const line of markdown.normalize("NFC").split(/\r?\n/)) {
    const match = HEADING.exec(line);
    if (match?.[1]) sections.push({ heading: match[1], lines: [] });
    else if (!TITLE.test(line)) sections[sections.length - 1]?.lines.push(line);
  }
  const chunks: ChunkDraft[] = [];
  for (const section of sections) {
    const body = section.lines.join("\n").trim();
    if (!body) continue;
    for (const piece of splitLong(body, maxChars)) {
      chunks.push({ ord: chunks.length, heading: section.heading, content: piece });
    }
  }
  return chunks;
}

/** Văn bản đưa vào embedding: kèm tiêu đề tài liệu và mục để vector mang đủ ngữ cảnh. */
export function embeddingText(
  documentTitle: string,
  chunk: Pick<ChunkDraft, "heading" | "content">,
): string {
  const heading = chunk.heading ? ` — ${chunk.heading}` : "";
  return `${documentTitle}${heading}\n${chunk.content}`;
}

/**
 * UUID tất định từ khóa nguồn (ví dụ `policy:giu-ghe`, `faq:giu-ghe-bao-lau`), để `kb:seed` chạy
 * lại không tạo bản trùng. Định dạng UUID v5 (bit phiên bản/biến thể đúng chuẩn), băm SHA-256.
 */
export function documentIdFor(sourceKey: string): string {
  const bytes = createHash("sha256").update(`ai-kb:${sourceKey}`, "utf8").digest().subarray(0, 16);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x50;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
