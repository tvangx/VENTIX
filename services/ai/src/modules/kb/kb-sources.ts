import { readdirSync, readFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { z } from "zod";
import { documentIdFor } from "./chunker";

/** Một tài liệu nguồn sẵn sàng ghi vào `faq_documents` (nội dung là markdown, chunk lúc index). */
export interface KbSourceDocument {
  id: string;
  /** Khóa nguồn ổn định, ví dụ `policy:giu-ghe` hoặc `faq:giu-ghe-bao-lau`. */
  key: string;
  title: string;
  /** Nhãn nguồn theo AI_PLAN §7: `adr-xxxx` hoặc `faq`. */
  source: string;
  sourceUrl: string | null;
  content: string;
}

const frontMatterSchema = z.object({
  title: z.string().min(1),
  source: z.string().regex(/^[a-z0-9][a-z0-9-]{1,63}$/),
  source_url: z.string().min(1).optional(),
});

/** Đọc tài liệu chính sách: front-matter `key: value` giữa hai dòng `---`, sau đó là markdown. */
export function parsePolicyMarkdown(fileStem: string, text: string): KbSourceDocument {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(text.normalize("NFC"));
  if (!match?.[1] || match[2] === undefined) {
    throw new Error(`policy ${fileStem}: missing front matter`);
  }
  const fields: Record<string, string> = {};
  for (const line of match[1].split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx > 0) fields[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
  }
  const meta = frontMatterSchema.parse(fields);
  const key = `policy:${fileStem}`;
  return {
    id: documentIdFor(key),
    key,
    title: meta.title,
    source: meta.source,
    sourceUrl: meta.source_url ?? null,
    content: match[2].trim(),
  };
}

const faqSchema = z.array(
  z.object({
    id: z.string().regex(/^[a-z0-9-]+$/),
    category: z.string().min(1),
    question: z.string().min(1),
    answer: z.string().min(1),
  }),
);

/** FAQ (`apps/web/src/mocks/seed/faq.json`): mỗi câu là một tài liệu một mục, heading là câu hỏi. */
export function faqToDocuments(json: unknown): KbSourceDocument[] {
  return faqSchema.parse(json).map((entry) => {
    const key = `faq:${entry.id}`;
    const question = entry.question.normalize("NFC");
    return {
      id: documentIdFor(key),
      key,
      title: question,
      source: "faq",
      sourceUrl: null,
      content: `## ${question}\n\n${entry.answer.normalize("NFC")}`,
    };
  });
}

/** Thư mục gốc của service (chạy từ `src/` khi test hoặc `dist/` khi build đều đúng). */
const SERVICE_ROOT = resolve(__dirname, "..", "..", "..");

export const DEFAULT_POLICIES_DIR = resolve(SERVICE_ROOT, "data/kb/policies");
/** Chỉ đọc; file thuộc apps/web (Vũ), không sửa từ service này. */
export const DEFAULT_FAQ_PATH = resolve(SERVICE_ROOT, "../../apps/web/src/mocks/seed/faq.json");
export const DEFAULT_EVAL_DRAFT_PATH = resolve(SERVICE_ROOT, "data/kb/eval-draft.jsonl");
/** Bộ câu đánh giá RAG chính thức (AI-07); tách khỏi bộ nháp đã dùng khi phát triển AI-05/06. */
export const DEFAULT_RAG_EVAL_PATH = resolve(SERVICE_ROOT, "data/kb/eval-rag.jsonl");

/** Đọc toàn bộ tài liệu nguồn nội bộ: chính sách (`*.md`, theo tên file) rồi FAQ. */
export function loadKbSources(
  policiesDir = DEFAULT_POLICIES_DIR,
  faqPath = DEFAULT_FAQ_PATH,
): KbSourceDocument[] {
  const policies = readdirSync(policiesDir)
    .filter((name) => name.endsWith(".md"))
    .sort()
    .map((name) =>
      parsePolicyMarkdown(basename(name, ".md"), readFileSync(resolve(policiesDir, name), "utf8")),
    );
  const faq = faqToDocuments(JSON.parse(readFileSync(faqPath, "utf8")) as unknown);
  return [...policies, ...faq];
}
