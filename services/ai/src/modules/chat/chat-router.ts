import { z } from "zod";
import { looksLikeInjection, neutralizeDelimiters } from "../guardrail/injection";
import type { LlmClient } from "../llm/llm.types";
import type { PromptTemplate } from "./chat-prompt";
import type { HistoryTurn } from "./chat.repository";

export const CHAT_ROUTE_PROMPT = { name: "chat-route", version: "v1" } as const;

export const ROUTER_INTENTS = [
  "PUBLIC_FAQ",
  "EVENT_INFO",
  "PERSONAL_TICKETS",
  "PERSONAL_ORDER",
  "OUT_OF_SCOPE",
] as const;

export type RouterIntent = (typeof ROUTER_INTENTS)[number];

export interface RouteDecision {
  intent: RouterIntent;
  standaloneQuestion: string;
  eventQuery: string | null;
  model: string;
}

const routeSchema = z
  .object({
    intent: z.enum(ROUTER_INTENTS),
    standalone_question: z.string().trim().min(1).max(500),
    event_query: z
      .string()
      .trim()
      .max(120)
      .nullable()
      .optional()
      .transform((v) => (v && v.length > 0 ? v : null)),
  })
  .strict();

/** Giới hạn mỗi tin nhắn lịch sử để prompt router luôn nhỏ, nhanh và khó bị phình ngữ cảnh. */
const MAX_HISTORY_MSG_CHARS = 350;

function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced?.[1]?.trim() ?? trimmed;
}

export function parseRouteOutput(raw: string, model: string): RouteDecision | null {
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(stripCodeFences(raw));
  } catch {
    return null;
  }
  const checked = routeSchema.safeParse(parsedJson);
  if (!checked.success) return null;
  const standaloneQuestion = checked.data.standalone_question;
  if (looksLikeInjection(standaloneQuestion)) return null;
  return {
    intent: checked.data.intent,
    standaloneQuestion,
    eventQuery: checked.data.event_query ?? null,
    model,
  };
}

export interface RouteInput {
  question: string;
  history: readonly HistoryTurn[];
  hasCurrentEvent: boolean;
  currentEventTitle?: string | null;
}

export function buildRoutePrompt(input: RouteInput): string {
  const historyLines =
    input.history.length === 0
      ? ["(không có)"]
      : input.history.map((turn) => {
          const speaker = turn.role === "USER" ? "Người dùng" : "Trợ lý";
          const clipped = neutralizeDelimiters(turn.content).slice(0, MAX_HISTORY_MSG_CHARS);
          return `${speaker}: ${clipped}`;
        });
  const currentEventLine = input.hasCurrentEvent
    ? input.currentEventTitle
      ? `có (${neutralizeDelimiters(input.currentEventTitle)})`
      : "có"
    : "không";
  return [
    "<history>",
    ...historyLines,
    "</history>",
    `<current_event>${currentEventLine}</current_event>`,
    "<question>",
    neutralizeDelimiters(input.question),
    "</question>",
  ].join("\n");
}

/**
 * Gọi LLM router/rewriter 1 lượt (AI-19). Mọi lỗi mạng/timeout/429/JSON sai/injection đều trả
 * `null` để ChatService hạ cấp êm về luồng gốc (không bao giờ ném 500 hay làm vỡ chat).
 */
export async function routeChatTurn(
  llm: LlmClient,
  promptTemplate: PromptTemplate,
  input: RouteInput,
): Promise<RouteDecision | null> {
  try {
    const result = await llm.generate({
      purpose: "intent",
      system: promptTemplate.system,
      prompt: buildRoutePrompt(input),
      temperature: 0,
      maxOutputTokens: 256,
    });
    return parseRouteOutput(result.text, result.model);
  } catch {
    return null;
  }
}
