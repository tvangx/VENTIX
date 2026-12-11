import { type Logger, ProblemException } from "@ticketing/common";
import { extractCitations } from "../guardrail/citations";
import { looksLikeInjection } from "../guardrail/injection";
import { maskPii, type PiiKind, totalMasked } from "../guardrail/pii";
import type { RetrievalMode, RetrievalResult, RetrievedChunk } from "../kb/kb-retriever";
import { AiDegradedError, AiInputTooLongError } from "../llm/llm.errors";
import type { LlmClient } from "../llm/llm.types";
import {
  assessConfidence,
  type ChatIntent,
  type ConfidenceThresholds,
  isPersonalOrderQuestion,
} from "./chat-policy";
import { buildChatPrompt, NO_ANSWER_TOKEN, type PromptTemplate } from "./chat-prompt";
import { loginRequired, type PersonalToolRunner, storedToolAnswer } from "./personal-tools";
import type { AnswerMode, ChatStore } from "./chat.repository";

/** Phần của KbRetriever mà chat cần (test thay bằng bản giả có điểm cố định). */
export interface ChatRetriever {
  search(question: string, k: number): Promise<RetrievalResult>;
}

export interface ChatCitation {
  label: string;
  chunk_id: string;
  document_id: string;
  title: string;
  heading: string | null;
  source: string;
  source_url: string | null;
}

export interface ChatLink {
  label: string;
  url: string;
}

export interface ChatAnswer {
  session_id: string;
  message_id: string;
  intent: ChatIntent;
  answer_mode: AnswerMode;
  answer: string;
  citations: ChatCitation[];
  links: ChatLink[];
  requires_login: boolean;
  confidence: number | null;
  /** Mã lý do khi không phải câu trả lời LLM bình thường (từ chối, chỉ truy xuất, mẫu cố định). */
  reason: string | null;
  retrieval_mode: RetrievalMode | null;
  model: string | null;
  prompt_version: string | null;
}

export interface ChatMetricsSink {
  observe(entry: {
    intent: ChatIntent;
    mode: AnswerMode;
    reason: string | null;
    latencyMs: number;
  }): void;
}

export interface ChatServiceOptions extends ConfidenceThresholds {
  topK: number;
  /** Link "liên hệ hỗ trợ" khi từ chối (CHAT_SUPPORT_URL). */
  supportUrl: string;
  prompt: PromptTemplate;
  logger: Logger;
  metrics?: ChatMetricsSink;
  onMasked?: (counts: Record<PiiKind, number>) => void;
  now?: () => number;
  /** Công cụ chỉ đọc cho A3 (AI-14). Không có thì A3 chỉ trả link `/tickets`. */
  personalTools?: PersonalToolRunner;
}

export interface ChatRequest {
  question: string;
  sessionId: string | null;
  /** null = khách vãng lai. */
  userId: string | null;
  /** JWT của chính người hỏi, chỉ để công cụ A3 gọi API thay người dùng (AI-14). Không lưu, không log. */
  accessToken?: string | null;
}

/** Kết quả trước khi lưu (chưa có session_id/message_id). */
interface Draft {
  intent: ChatIntent;
  mode: AnswerMode;
  answer: string;
  citations: ChatCitation[];
  links: ChatLink[];
  requiresLogin: boolean;
  confidence: number | null;
  reason: string | null;
  retrieval: RetrievalResult | null;
  model: string | null;
  /** Bản lưu vào `chat_messages` nếu khác `answer` (kết quả công cụ cá nhân không được lưu). */
  storedAnswer?: string;
}

/** Số đoạn trả về ở chế độ chỉ truy xuất (LLM lỗi): ngắn để dễ đọc. */
const RETRIEVAL_ONLY_CHUNKS = 2;

const TEXT = {
  refused:
    "Xin lỗi, mình chưa có thông tin phù hợp để trả lời câu hỏi này. Bạn có thể liên hệ bộ phận hỗ trợ để được giúp đỡ.",
  injection:
    "Xin lỗi, mình chỉ trả lời câu hỏi về sự kiện, mua vé, thanh toán, hoàn tiền, bán lại vé và check-in.",
  personalLinks: "Bạn có thể xem vé và đơn hàng của mình tại trang Vé của tôi.",
  retrievalOnly:
    "Trợ lý AI tạm thời không tạo được câu trả lời. Dưới đây là nội dung liên quan nhất trong tài liệu:",
} as const;

/**
 * Ký tự điều khiển C0/C1 (trừ tab, xuống dòng): không có nghĩa trong câu hỏi, và NUL làm Postgres từ
 * chối INSERT cột TEXT (thành 500 sau khi đã tốn token LLM; review AI-06).
 */
const CONTROL_CHARS = /[^\P{Cc}\t\n\r]/gu;

export function stripControlChars(text: string): string {
  return text.replace(CONTROL_CHARS, "");
}

/**
 * Chỉ trả cho người dùng link công khai (route web `/…` hoặc URL http(s)). `source_url` của tài liệu
 * chính sách hiện là đường dẫn ADR trong repo nội bộ, không mở được từ web nên trả null; nguồn vẫn
 * thể hiện qua `source` (adr-xxxx, faq).
 */
export function publicUrl(url: string | null): string | null {
  return url && /^(?:\/(?!\/)|https?:\/\/)/.test(url) ? url : null;
}

/** Trang web liên quan theo nhãn nguồn của tài liệu (route của apps/web). */
const SOURCE_LINKS: Readonly<Record<string, ChatLink>> = {
  "adr-0017": { label: "Sàn bán lại vé", url: "/resale" },
  "adr-0007": { label: "Vé của tôi", url: "/tickets" },
};
const FAQ_LINK: ChatLink = { label: "Câu hỏi thường gặp", url: "/about#faq" };

function citationOf(label: string, chunk: RetrievedChunk): ChatCitation {
  return {
    label,
    chunk_id: chunk.chunk_id,
    document_id: chunk.document_id,
    title: chunk.title,
    heading: chunk.heading,
    source: chunk.source,
    source_url: publicUrl(chunk.source_url),
  };
}

/**
 * Link liên quan («extend» của UC-16): trang sự kiện nếu tài liệu thuộc một sự kiện, trang theo
 * nguồn (resale, vé của tôi), link nguồn công khai nếu có, và luôn có trang FAQ. Không trùng.
 */
function relatedLinks(chunks: readonly RetrievedChunk[]): ChatLink[] {
  const links: ChatLink[] = [];
  const add = (link: ChatLink): void => {
    if (!links.some((l) => l.url === link.url)) links.push(link);
  };
  for (const chunk of chunks) {
    if (chunk.event_id) add({ label: "Xem sự kiện", url: `/events/${chunk.event_id}` });
    const bySource = SOURCE_LINKS[chunk.source];
    if (bySource) add(bySource);
    const url = publicUrl(chunk.source_url);
    if (url) add({ label: chunk.title, url });
  }
  add(FAQ_LINK);
  return links;
}

/** Nhãn trích nguồn `[S1]`, `[S1, S3]`: bỏ trước khi so số để "1" trong "S1" không bị tính. */
const CITATION_MARK = /\[\s*S\d+(?:\s*[,;]\s*S\d+)*\s*\]/gi;
const NUMBER = /\d+(?:[.,]\d+)*/g;

/**
 * Kiểm tra trung thực rẻ: mọi con số trong câu trả lời (thời hạn, phần trăm, số tiền…) phải có trong
 * các đoạn được trích. Nhãn hợp lệ chưa đủ: model có thể trích [S1] nhưng đổi "10 phút" thành
 * "30 phút" (review AI-06). Không bắt được sai lệch không có số; phần đó đo bằng rubric ở AI-07.
 */
export function ungroundedNumbers(answer: string, cited: readonly RetrievedChunk[]): string[] {
  const sourceNumbers = new Set(
    cited.flatMap((c) => `${c.title} ${c.heading ?? ""} ${c.content}`.match(NUMBER) ?? []),
  );
  const answerNumbers = answer.replace(CITATION_MARK, " ").match(NUMBER) ?? [];
  return [...new Set(answerNumbers)].filter((n) => !sourceNumbers.has(n));
}

function degradedReason(error: unknown): string | null {
  if (error instanceof AiDegradedError) return error.reason;
  if (error instanceof AiInputTooLongError) return error.code;
  return null;
}

/**
 * Trợ lý RAG (UC-16, AI-06). Thứ tự: bỏ ký tự điều khiển → che PII → chặn injection → ý định →
 * truy xuất → ngưỡng → LLM → kiểm trích nguồn và số liệu → lưu. LLM lỗi hoặc trích nguồn không hợp lệ thì trả "chỉ truy xuất"
 * (ADR-0026 quyết định 5), không bao giờ ném lỗi AI ra ngoài. Không log văn bản hỏi/đáp.
 */
export class ChatService {
  private readonly now: () => number;

  constructor(
    private readonly retriever: ChatRetriever,
    private readonly llm: LlmClient,
    private readonly store: ChatStore,
    private readonly options: ChatServiceOptions,
  ) {
    this.now = options.now ?? Date.now;
  }

  async ask(request: ChatRequest): Promise<ChatAnswer> {
    const startedAt = this.now();
    const question = stripControlChars(request.question);
    if (!/\S/.test(question)) {
      throw new ProblemException("VALIDATION_ERROR", 400, "question must not be blank");
    }
    // Che MỘT lần ở cửa vào: truy xuất, prompt, DB và log chỉ thấy bản đã che.
    const masked = maskPii(question);
    if (totalMasked(masked.counts) > 0) this.options.onMasked?.(masked.counts);
    // Ý định A3 kiểm trên câu gốc (chỉ lấy boolean), vì che PII làm hỏng mã đơn dạng UUID.
    const personal = isPersonalOrderQuestion(question);
    const draft = personal
      ? await this.personal(question, masked.text, request)
      : await this.answer(masked.text);
    const latencyMs = Math.max(0, Math.round(this.now() - startedAt));

    // Có model nghĩa là LLM đã được gọi với prompt này (kể cả khi câu trả lời bị bỏ sau hậu kiểm).
    const promptVersion = draft.model ? this.options.prompt.version : null;
    const saved = await this.store.saveTurn({
      sessionId: request.sessionId,
      userId: request.userId,
      question: masked.text,
      // Câu trả lời chỉ dựa trên tài liệu nội bộ, nhưng vẫn che lại trước khi lưu (lớp phòng thủ cuối).
      answer: draft.storedAnswer ?? maskPii(draft.answer).text,
      intent: draft.intent,
      answerMode: draft.mode,
      retrievedChunkIds: draft.retrieval?.chunks.map((c) => c.chunk_id) ?? [],
      citedChunkIds: draft.citations.map((c) => c.chunk_id),
      confidence: draft.confidence,
      model: draft.model,
      promptVersion,
      latencyMs,
    });

    this.options.metrics?.observe({
      intent: draft.intent,
      mode: draft.mode,
      reason: draft.reason,
      latencyMs,
    });
    this.options.logger.info(
      {
        component: "chat",
        intent: draft.intent,
        answer_mode: draft.mode,
        reason: draft.reason,
        retrieval_mode: draft.retrieval?.mode ?? null,
        retrieved: draft.retrieval?.chunks.length ?? 0,
        cited: draft.citations.length,
        pii_masked: totalMasked(masked.counts),
        latency_ms: latencyMs,
      },
      "chat answered",
    );

    return {
      session_id: saved.sessionId,
      message_id: saved.messageId,
      intent: draft.intent,
      answer_mode: draft.mode,
      answer: draft.answer,
      citations: draft.citations,
      links: draft.links,
      requires_login: draft.requiresLogin,
      confidence: draft.confidence,
      reason: draft.reason,
      retrieval_mode: draft.retrieval?.mode ?? null,
      model: draft.model,
      prompt_version: promptVersion,
    };
  }

  private async answer(question: string): Promise<Draft> {
    if (looksLikeInjection(question)) {
      return this.injectionRefused();
    }

    const retrieval = await this.retriever.search(question, this.options.topK);
    const assessment = assessConfidence(question, retrieval.chunks, this.options);
    if (!assessment.passed) {
      return this.refused(
        "OUT_OF_SCOPE",
        TEXT.refused,
        "LOW_CONFIDENCE",
        retrieval,
        assessment.confidence,
      );
    }

    const { prompt, sources } = buildChatPrompt(question, retrieval.chunks);
    let text: string;
    let model: string;
    try {
      const result = await this.llm.generate({
        purpose: "chat",
        system: this.options.prompt.system,
        prompt,
        temperature: 0.1,
      });
      text = result.text.trim();
      model = result.model;
    } catch (error: unknown) {
      const reason = degradedReason(error);
      if (reason === null) throw error;
      return this.retrievalOnly(retrieval, assessment.confidence, reason);
    }

    if (text.includes(NO_ANSWER_TOKEN)) {
      return {
        ...this.refused(
          "PUBLIC_FAQ",
          TEXT.refused,
          "NO_ANSWER_IN_CONTEXT",
          retrieval,
          assessment.confidence,
        ),
        model,
      };
    }
    const check = extractCitations(text, new Set(sources.keys()));
    if (check.invalid.length > 0 || check.cited.length === 0) {
      const reason = check.invalid.length > 0 ? "CITATION_INVALID" : "CITATION_MISSING";
      return { ...this.retrievalOnly(retrieval, assessment.confidence, reason), model };
    }
    const cited = check.cited.flatMap((label) => {
      const chunk = sources.get(label);
      return chunk ? [{ label, chunk }] : [];
    });
    const citedChunks = cited.map(({ chunk }) => chunk);
    if (ungroundedNumbers(text, citedChunks).length > 0) {
      return {
        ...this.retrievalOnly(retrieval, assessment.confidence, "UNGROUNDED_NUMBER"),
        model,
      };
    }
    return {
      intent: "PUBLIC_FAQ",
      mode: "LLM",
      answer: text,
      citations: cited.map(({ label, chunk }) => citationOf(label, chunk)),
      links: relatedLinks(citedChunks),
      requiresLogin: false,
      confidence: assessment.confidence,
      reason: null,
      retrieval,
      model,
    };
  }

  private injectionRefused(): Draft {
    return this.refused("OUT_OF_SCOPE", TEXT.injection, "INJECTION_SUSPECTED", null, null);
  }

  /**
   * A3: dữ liệu cá nhân không bao giờ đi qua LLM. Chặn injection như nhánh FAQ, rồi công cụ chỉ đọc
   * (AI-14) chọn trong danh sách trắng, gọi API bằng JWT của người hỏi và trả theo mẫu cố định.
   * `question` là câu gốc (chưa che) chỉ để trích UUID mã đơn; không lưu, không log.
   */
  private async personal(
    question: string,
    maskedQuestion: string,
    request: ChatRequest,
  ): Promise<Draft> {
    if (looksLikeInjection(maskedQuestion)) return this.injectionRefused();
    const base = {
      intent: "PERSONAL_ORDER" as const,
      mode: "TEMPLATE" as const,
      citations: [],
      confidence: null,
      retrieval: null,
      model: null,
    };
    const tools = this.options.personalTools;
    if (!request.userId || !tools) {
      const reply = request.userId
        ? {
            answer: TEXT.personalLinks,
            links: [{ label: "Vé của tôi", url: "/tickets" }],
            requiresLogin: false,
            reason: "PERSONAL_LOOKUP_UNAVAILABLE",
          }
        : loginRequired();
      return {
        ...base,
        answer: reply.answer,
        links: reply.links,
        requiresLogin: reply.requiresLogin,
        reason: reply.reason,
      };
    }
    const reply = await tools.run({
      question,
      userId: request.userId,
      accessToken: request.accessToken ?? null,
    });
    return {
      ...base,
      answer: reply.answer,
      links: reply.links,
      requiresLogin: reply.requiresLogin,
      reason: reply.reason,
      storedAnswer: storedToolAnswer(reply),
    };
  }

  private refused(
    intent: ChatIntent,
    answer: string,
    reason: string,
    retrieval: RetrievalResult | null,
    confidence: number | null,
  ): Draft {
    return {
      intent,
      mode: "REFUSED",
      answer,
      citations: [],
      links: [{ label: "Liên hệ hỗ trợ", url: this.options.supportUrl }],
      requiresLogin: false,
      confidence,
      reason,
      retrieval,
      model: null,
    };
  }

  /** Chế độ "chỉ truy xuất": trả nguyên văn các đoạn khớp nhất kèm nguồn, không qua LLM. */
  private retrievalOnly(retrieval: RetrievalResult, confidence: number, reason: string): Draft {
    const top = retrieval.chunks.slice(0, RETRIEVAL_ONLY_CHUNKS);
    const citations = top.map((chunk, i) => citationOf(`S${i + 1}`, chunk));
    const parts = top.map((chunk, i) => {
      const title = chunk.heading ? `${chunk.title}: ${chunk.heading}` : chunk.title;
      return `[S${i + 1}] ${title}\n${chunk.content}`;
    });
    return {
      intent: "PUBLIC_FAQ",
      mode: "RETRIEVAL_ONLY",
      answer: [TEXT.retrievalOnly, ...parts].join("\n\n"),
      citations,
      links: relatedLinks(top),
      requiresLogin: false,
      confidence,
      reason,
      retrieval,
      model: null,
    };
  }
}
