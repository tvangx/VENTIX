import { HttpResponse } from "msw";
import type { paths as AiPaths } from "@/lib/api/generated/ai";
import { AI_PREFIX, type ChatResponse, type RecommendationItem } from "@/lib/ai/client";
import { matchFaq } from "@/lib/ai/faq-fallback";
import { seedEvents, type SeedEvent } from "../seed";
import { state } from "../db";
import { mockService, noContent, problem } from "./typed";

// Mock ai-service (AI-03 gợi ý, AI-06 chat, AI-09 interactions, AI-15 công cụ ban tổ chức) cho `dev:mock` và Vitest.
// Dữ liệu là dữ liệu giả: thể loại gán tay cho các sự kiện seed, điểm số cố định, câu trả lời chat
// lấy nguyên văn FAQ seed. Không có LLM nào được gọi.

const api = mockService<AiPaths>(AI_PREFIX);

/** Thể loại của sự kiện seed (ai-service thật suy ra từ nội dung). Sự kiện không có ở đây: chưa phân loại. */
export const MOCK_EVENT_CATEGORY: Readonly<Record<string, string>> = {
  "30000000-0000-4000-8000-000000000001": "pop",
  "30000000-0000-4000-8000-000000000002": "pop",
  "30000000-0000-4000-8000-000000000003": "co-dien-jazz",
};

/** Cùng slug/tên với migration seed thể loại của ai-service. */
const CATEGORIES = [
  { slug: "pop", name: "Pop / V-pop" },
  { slug: "rnb-hiphop", name: "R&B / Hip hop" },
  { slug: "edm", name: "Nhạc điện tử / EDM" },
  { slug: "rock", name: "Rock" },
  { slug: "bolero-tru-tinh", name: "Bolero / Trữ tình" },
  { slug: "nhac-cach-mang", name: "Nhạc đỏ / Cách mạng" },
  { slug: "dan-gian-truyen-thong", name: "Dân gian / Truyền thống" },
  { slug: "co-dien-jazz", name: "Cổ điển / Jazz" },
] as const;

/** Như `isRecommendable` của ai-service: chưa diễn ra và đợt bán cuối chưa đóng. */
function recommendable(event: SeedEvent, now: number): boolean {
  const lastSaleEnd = Math.max(...event.sale_phases.map((phase) => Date.parse(phase.ends_at)));
  return Date.parse(event.start_at) > now && lastSaleEnd > now;
}

/** `all`: mọi sự kiện đang hiện (như `scope=all`); mặc định chỉ sự kiện còn gợi ý được. */
function eventItems(scope: "recommendable" | "all" = "recommendable"): RecommendationItem[] {
  const now = Date.now();
  return seedEvents
    .filter((event) => event.status === "PUBLISHED")
    .filter((event) => scope === "all" || recommendable(event, now))
    .sort((a, b) => a.start_at.localeCompare(b.start_at))
    .map((event, i) => ({
      ref_id: event.id,
      item_type: "EVENT",
      title: event.title,
      starts_at: event.start_at,
      category_slug: MOCK_EVENT_CATEGORY[event.id] ?? null,
      score: 1 / (i + 1),
      source: "trending",
    }));
}

const limit = (request: Request, fallback = 10): number =>
  Number(new URL(request.url).searchParams.get("k") ?? fallback);

function chatReply(question: string, signedIn: boolean): ChatResponse {
  const base = {
    session_id: crypto.randomUUID(),
    message_id: crypto.randomUUID(),
    confidence: null,
    retrieval_mode: "lexical",
    model: null,
    prompt_version: null,
  } as const;
  if (!signedIn && /(vé|đơn) của tôi/i.test(question)) {
    return {
      ...base,
      intent: "PERSONAL_ORDER",
      answer_mode: "TEMPLATE",
      answer: "Để xem thông tin đơn hàng hoặc vé của bạn, vui lòng đăng nhập trước.",
      citations: [],
      links: [{ label: "Đăng nhập", url: "/login" }],
      requires_login: true,
      reason: "LOGIN_REQUIRED",
    };
  }
  const faq = matchFaq(question, 1)[0];
  if (!faq) {
    return {
      ...base,
      intent: "OUT_OF_SCOPE",
      answer_mode: "REFUSED",
      answer: "Xin lỗi, mình chưa có thông tin phù hợp để trả lời câu hỏi này.",
      citations: [],
      links: [],
      requires_login: false,
      reason: "LOW_CONFIDENCE",
    };
  }
  return {
    ...base,
    intent: "PUBLIC_FAQ",
    answer_mode: "LLM",
    answer: `${faq.answer} [S1]`,
    citations: [
      {
        label: "S1",
        chunk_id: crypto.randomUUID(),
        document_id: crypto.randomUUID(),
        title: faq.question,
        heading: null,
        source: "faq",
        source_url: "/about#faq",
      },
    ],
    links: [],
    requires_login: false,
    reason: null,
    model: "mock",
  };
}

export const aiHandlers = [
  api.get("/v1/recommendations/trending", ({ request }) =>
    HttpResponse.json({ items: eventItems().slice(0, limit(request)) }),
  ),

  api.get("/v1/recommendations/similar", ({ request }) => {
    const eventId = new URL(request.url).searchParams.get("event_id");
    const category = eventId ? MOCK_EVENT_CATEGORY[eventId] : undefined;
    const others = eventItems().filter((item) => item.ref_id !== eventId);
    // Cùng thể loại lên trước, như điểm nội dung của recommender thật.
    const ranked = [
      ...others.filter((item) => category && item.category_slug === category),
      ...others.filter((item) => !category || item.category_slug !== category),
    ].map((item) => ({ ...item, source: "neighbors" as const }));
    return HttpResponse.json({ items: ranked.slice(0, limit(request)) });
  }),

  api.get("/v1/recommendations/merch", ({ request }) => {
    const eventId = new URL(request.url).searchParams.get("event_id");
    const items: RecommendationItem[] = state.merch.products
      .filter((product) => product.event_id === eventId && product.status === "ACTIVE")
      .map((product): RecommendationItem => {
        const available = state.merch.skus
          .filter((sku) => sku.product_id === product.id)
          .reduce((sum, sku) => sum + sku.available, 0);
        return {
          ref_id: product.id,
          item_type: "MERCH",
          title: product.name,
          starts_at: null,
          category_slug: null,
          score: 1,
          source: "neighbors",
          event_id: product.event_id,
          available,
        };
      })
      .sort((a, b) => Number((b.available ?? 0) > 0) - Number((a.available ?? 0) > 0));
    return HttpResponse.json({ items: items.slice(0, limit(request)) });
  }),

  api.get("/v1/categories", () => {
    const events = eventItems();
    return HttpResponse.json({
      items: CATEGORIES.map((category) => ({
        ...category,
        event_count: events.filter((event) => event.category_slug === category.slug).length,
      })),
    });
  }),

  api.get("/v1/categories/{slug}/events", ({ params, request }) => {
    if (!CATEGORIES.some((category) => category.slug === params.slug)) {
      return problem(404, "CATEGORY_NOT_FOUND", "Unknown category");
    }
    const scope =
      new URL(request.url).searchParams.get("scope") === "all" ? "all" : "recommendable";
    const items = eventItems(scope).filter((event) => event.category_slug === params.slug);
    return HttpResponse.json({ items: items.slice(0, limit(request)) });
  }),

  api.post("/v1/interactions", () => noContent()),

  api.put("/v1/chat/messages/{message_id}/feedback", () => noContent()),

  // AI-15: văn bản cố định (không có LLM), cùng dạng response với ai-service.
  api.post("/v1/organizer/description-draft", async ({ request }) => {
    const body = await request.json();
    const category = CATEGORIES.find((c) => c.slug === body.category)?.name;
    const userPrompt = (body.prompt ?? body.style_prompt)?.trim();
    return HttpResponse.json({
      mode: "LLM",
      reason: null,
      text:
        `[mock] ${body.title} là đêm diễn${category ? ` ${category}` : ""}` +
        `${userPrompt ? ` (${userPrompt})` : ""} dành cho khán giả yêu âm nhạc.\n\n` +
        `Hẹn gặp bạn tại ${body.venue}.`,
      is_draft: true,
      notice: "Bản nháp do AI gợi ý. Hãy kiểm tra, sửa và bổ sung trước khi lưu.",
      model: "mock-llm",
      prompt_version: "description-draft.v1+mock",
    });
  }),

  api.post("/v1/chat", async ({ request }) => {
    const body = await request.json();
    const signedIn = (request.headers.get("Authorization") ?? "").startsWith("Bearer ");
    return HttpResponse.json(chatReply(body.question, signedIn));
  }),
];
