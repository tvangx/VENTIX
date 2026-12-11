import { z } from "zod";
import { foldVietnamese } from "../guardrail/injection";

/**
 * Công cụ chỉ đọc cho chatbot (UC-16 A3, AI-14, ADR-0026 quyết định 5).
 *
 * - Chọn công cụ bằng LUẬT trong danh sách trắng, không dùng LLM: văn bản người dùng chỉ quyết định
 *   chọn công cụ nào trong hai và mã đơn (UUID đã kiểm), không tạo được đường dẫn hay phương thức khác.
 * - Gọi API bằng CHÍNH JWT của người dùng (service đích tự lọc theo chủ sở hữu), không dùng internal key.
 * - Kết quả hiển thị theo mẫu cố định, KHÔNG đưa vào LLM, không lưu vào lịch sử chat, không log.
 */
export const CHAT_TOOLS = ["list_my_tickets", "get_my_order"] as const;
export type ChatToolName = (typeof CHAT_TOOLS)[number];

export type ToolSelection =
  | { kind: "tool"; tool: "list_my_tickets" }
  | { kind: "tool"; tool: "get_my_order"; orderId: string }
  | { kind: "order_id_required" };

const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i;
const TICKET_WORDS = /\b(?:ve|ticket|tickets)\b/;
const ORDER_WORDS = /\b(?:don(?: hang)?|order|orders|booking|ma don)\b/;

/**
 * Chọn công cụ cho câu hỏi A3 (gọi trên câu GỐC vì che PII làm hỏng UUID; chỉ trích UUID và boolean).
 * Có UUID → tra đơn; nhắc đơn mà không có mã → hỏi mã; còn lại (vé) → danh sách vé.
 */
export function selectTool(question: string): ToolSelection {
  const id = UUID.exec(question)?.[0];
  if (id) return { kind: "tool", tool: "get_my_order", orderId: id.toLowerCase() };
  const folded = foldVietnamese(question);
  if (ORDER_WORDS.test(folded) && !TICKET_WORDS.test(folded)) return { kind: "order_id_required" };
  return { kind: "tool", tool: "list_my_tickets" };
}

/**
 * Số vé hiển thị trong chat (trang đầu của `GET /tickets`); danh sách đầy đủ ở trang `/tickets`.
 * ticket-service sắp theo `id` (UUIDv7) tăng dần nên đây là các vé CŨ nhất, không phải mới nhất:
 * chữ hiển thị không được khẳng định "gần nhất" (review AI-14).
 */
export const TICKET_LIST_LIMIT = 5;

const ticketPageSchema = z.object({
  items: z.array(
    z.object({
      id: z.string().uuid(),
      event_id: z.string().uuid(),
      unit_price_vnd: z.string().regex(/^\d+$/),
      status: z.string(),
    }),
  ),
  next_cursor: z.string().uuid().nullable(),
});

const orderSchema = z.object({
  order_id: z.string().uuid(),
  event_id: z.string().uuid(),
  status: z.string(),
  total_amount_vnd: z.number().int(),
  ticket_amount_vnd: z.number().int(),
  merch_amount_vnd: z.number().int(),
  expires_at: z.string(),
});

export type TicketPage = z.infer<typeof ticketPageSchema>;
export type OrderView = z.infer<typeof orderSchema>;

export type PersonalLookupFailure = "NOT_FOUND" | "UNAUTHORIZED" | "UNAVAILABLE";

export class PersonalLookupError extends Error {
  constructor(readonly kind: PersonalLookupFailure) {
    super(`personal lookup failed (${kind})`);
    this.name = "PersonalLookupError";
  }
}

export interface PersonalDataClient {
  listTickets(accessToken: string): Promise<TicketPage>;
  getOrder(accessToken: string, orderId: string): Promise<OrderView>;
}

/**
 * Gọi ticket/booking qua Kong bằng Bearer của người dùng. Chỉ hai đường dẫn GET cố định.
 * 404 → NOT_FOUND (booking lọc `user_id`, đơn của người khác cũng 404); 401/403 → UNAUTHORIZED;
 * mạng, timeout, 5xx, 429, sai dạng → UNAVAILABLE.
 */
export class HttpPersonalDataClient implements PersonalDataClient {
  constructor(
    private readonly baseUrl: string,
    private readonly timeoutMs: number,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async listTickets(accessToken: string): Promise<TicketPage> {
    const body = await this.get(`/api/ticket/v1/tickets?limit=${TICKET_LIST_LIMIT}`, accessToken);
    return parseOrUnavailable(ticketPageSchema, body);
  }

  async getOrder(accessToken: string, orderId: string): Promise<OrderView> {
    if (!UUID.test(orderId)) throw new PersonalLookupError("NOT_FOUND");
    const body = await this.get(
      `/api/booking/v1/orders/${encodeURIComponent(orderId)}`,
      accessToken,
    );
    return parseOrUnavailable(orderSchema, body);
  }

  private async get(path: string, accessToken: string): Promise<unknown> {
    let res: Response;
    try {
      res = await this.fetchFn(new URL(path, this.baseUrl).toString(), {
        method: "GET",
        headers: { accept: "application/json", authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      throw new PersonalLookupError("UNAVAILABLE");
    }
    if (res.status === 404) throw new PersonalLookupError("NOT_FOUND");
    if (res.status === 401 || res.status === 403) throw new PersonalLookupError("UNAUTHORIZED");
    if (!res.ok) throw new PersonalLookupError("UNAVAILABLE");
    try {
      return (await res.json()) as unknown;
    } catch {
      throw new PersonalLookupError("UNAVAILABLE");
    }
  }
}

function parseOrUnavailable<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new PersonalLookupError("UNAVAILABLE");
  return parsed.data;
}

/** Giới hạn số lượt gọi công cụ theo người dùng, cửa sổ cố định, trong bộ nhớ (một instance). */
export class FixedWindowRateLimiter {
  private readonly windows = new Map<string, { start: number; count: number }>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  tryAcquire(key: string): boolean {
    const now = this.now();
    if (this.windows.size > 10_000) this.prune(now);
    const current = this.windows.get(key);
    if (!current || now - current.start >= this.windowMs) {
      this.windows.set(key, { start: now, count: 1 });
      return this.limit >= 1;
    }
    if (current.count >= this.limit) return false;
    current.count++;
    return true;
  }

  private prune(now: number): void {
    for (const [key, window] of this.windows) {
      if (now - window.start >= this.windowMs) this.windows.delete(key);
    }
  }
}

export interface ChatLinkView {
  label: string;
  url: string;
}

export type ToolReason =
  | "TOOL_TICKETS"
  | "TOOL_ORDER"
  | "ORDER_NOT_FOUND"
  | "ORDER_ID_REQUIRED"
  | "TOOL_RATE_LIMITED"
  | "LOGIN_REQUIRED"
  | "PERSONAL_LOOKUP_UNAVAILABLE";

export interface ToolReply {
  tool: ChatToolName | null;
  reason: ToolReason;
  answer: string;
  links: ChatLinkView[];
  requiresLogin: boolean;
}

const MY_TICKETS: ChatLinkView = { label: "Vé của tôi", url: "/tickets" };
const LOGIN: ChatLinkView = { label: "Đăng nhập", url: "/login" };

const TICKET_STATUS: Readonly<Record<string, string>> = {
  ACTIVE: "còn hiệu lực",
  FROZEN: "đang tạm khóa (đang rao bán lại)",
  CHECKED_IN: "đã check-in",
  REVOKED: "đã thu hồi",
  REFUNDED: "đã hoàn tiền",
};

const ORDER_STATUS: Readonly<Record<string, string>> = {
  PENDING: "đang xử lý",
  AWAITING_PAYMENT: "chờ thanh toán",
  CONFIRMED: "đã xác nhận",
  EXPIRED: "đã hết hạn",
  FAILED: "thất bại",
  CANCELLED: "đã hủy",
  REFUND_REQUIRED: "đang chờ hoàn tiền",
  REFUNDED: "đã hoàn tiền",
};

const vnd = (amount: number | string): string =>
  `${new Intl.NumberFormat("vi-VN").format(Number(amount))} VND`;
const shortId = (id: string): string => id.slice(0, 8);
const vnTime = (iso: string): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "không rõ";
  return new Intl.DateTimeFormat("vi-VN", {
    timeZone: "Asia/Ho_Chi_Minh",
    dateStyle: "short",
    timeStyle: "short",
  }).format(date);
};

export function renderTickets(page: TicketPage): ToolReply {
  if (page.items.length === 0) {
    return {
      tool: "list_my_tickets",
      reason: "TOOL_TICKETS",
      answer: "Tài khoản của bạn chưa có vé nào.",
      links: [MY_TICKETS],
      requiresLogin: false,
    };
  }
  const lines = page.items.map(
    (t) =>
      `• Vé ${shortId(t.id)}: ${TICKET_STATUS[t.status] ?? t.status}, giá ${vnd(t.unit_price_vnd)}`,
  );
  const more = page.next_cursor ? ["Bạn còn vé khác, xem đầy đủ tại trang Vé của tôi."] : [];
  const events = [...new Set(page.items.map((t) => t.event_id))].slice(0, 3);
  return {
    tool: "list_my_tickets",
    reason: "TOOL_TICKETS",
    answer: [`Một số vé của bạn (${page.items.length}):`, ...lines, ...more].join("\n"),
    links: [
      MY_TICKETS,
      ...events.map((id, i) => ({ label: `Xem sự kiện ${i + 1}`, url: `/events/${id}` })),
    ],
    requiresLogin: false,
  };
}

export function renderOrder(order: OrderView): ToolReply {
  const waiting = order.status === "PENDING" || order.status === "AWAITING_PAYMENT";
  const lines = [
    `Đơn hàng ${shortId(order.order_id)}: ${ORDER_STATUS[order.status] ?? order.status}.`,
    `Tổng tiền: ${vnd(order.total_amount_vnd)} (vé ${vnd(order.ticket_amount_vnd)}, merch ${vnd(order.merch_amount_vnd)}).`,
    ...(waiting ? [`Hạn thanh toán: ${vnTime(order.expires_at)} (giờ Việt Nam).`] : []),
  ];
  return {
    tool: "get_my_order",
    reason: "TOOL_ORDER",
    answer: lines.join("\n"),
    links: [{ label: "Xem sự kiện", url: `/events/${order.event_id}` }, MY_TICKETS],
    requiresLogin: false,
  };
}

const TEXT = {
  loginRequired: "Để xem thông tin đơn hàng hoặc vé của bạn, vui lòng đăng nhập trước.",
  orderIdRequired:
    "Bạn hãy gửi kèm mã đơn hàng (dạng xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx) để mình tra cứu, hoặc xem tại trang Vé của tôi.",
  orderNotFound:
    "Mình không tìm thấy đơn hàng này trong tài khoản của bạn. Bạn kiểm tra lại mã đơn nhé.",
  rateLimited: "Bạn tra cứu hơi nhanh, vui lòng thử lại sau ít phút hoặc xem tại trang Vé của tôi.",
  unavailable:
    "Hiện chưa tra cứu được dữ liệu của bạn. Bạn có thể xem vé và đơn hàng tại trang Vé của tôi.",
} as const;

export interface PersonalToolRequest {
  /** Câu hỏi gốc (chỉ dùng để chọn công cụ và trích UUID). */
  question: string;
  userId: string | null;
  accessToken: string | null;
}

/** Chọn công cụ, kiểm rate limit, gọi API bằng JWT người dùng và dựng câu trả lời theo mẫu. */
export class PersonalToolRunner {
  constructor(
    private readonly client: PersonalDataClient,
    private readonly limiter: FixedWindowRateLimiter,
  ) {}

  async run(request: PersonalToolRequest): Promise<ToolReply> {
    if (!request.userId || !request.accessToken) return loginRequired();
    const selection = selectTool(request.question);
    if (selection.kind === "order_id_required") {
      return fixed(null, "ORDER_ID_REQUIRED", TEXT.orderIdRequired);
    }
    if (!this.limiter.tryAcquire(request.userId)) {
      return fixed(selection.tool, "TOOL_RATE_LIMITED", TEXT.rateLimited);
    }
    try {
      switch (selection.tool) {
        case "list_my_tickets":
          return renderTickets(await this.client.listTickets(request.accessToken));
        case "get_my_order":
          return renderOrder(await this.client.getOrder(request.accessToken, selection.orderId));
      }
    } catch (error: unknown) {
      if (!(error instanceof PersonalLookupError)) {
        return fixed(selection.tool, "PERSONAL_LOOKUP_UNAVAILABLE", TEXT.unavailable);
      }
      if (error.kind === "UNAUTHORIZED") return loginRequired();
      if (error.kind === "NOT_FOUND" && selection.tool === "get_my_order") {
        return fixed(selection.tool, "ORDER_NOT_FOUND", TEXT.orderNotFound);
      }
      return fixed(selection.tool, "PERSONAL_LOOKUP_UNAVAILABLE", TEXT.unavailable);
    }
  }
}

export function loginRequired(): ToolReply {
  return {
    tool: null,
    reason: "LOGIN_REQUIRED",
    answer: TEXT.loginRequired,
    links: [LOGIN],
    requiresLogin: true,
  };
}

function fixed(tool: ChatToolName | null, reason: ToolReason, answer: string): ToolReply {
  return { tool, reason, answer, links: [MY_TICKETS], requiresLogin: false };
}

/** Bản lưu vào `chat_messages`: chỉ tên công cụ và mã lý do, không có dữ liệu đơn/vé. */
export function storedToolAnswer(reply: ToolReply): string {
  return `[TOOL_RESULT:${reply.tool ?? "none"}:${reply.reason}]`;
}
