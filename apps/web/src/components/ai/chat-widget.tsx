import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import {
  BookOpen,
  MessageCircle,
  SendHorizontal,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  X,
} from "lucide-react";
import { Link, useLocation } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { toProblem } from "@/lib/api";
import {
  askAssistant,
  rateAnswer,
  type ChatLink,
  type ChatResponse,
  type FeedbackRating,
} from "@/lib/ai/client";
import { matchFaq } from "@/lib/ai/faq-fallback";
import { loginPathFor } from "@/lib/auth/redirect";
import { useDraftState } from "@/lib/draft";
import { cn } from "@/lib/utils";
import type { SeedFaqItem } from "@/mocks/seed";
import { AiBoundary } from "./ai-boundary";

// Khung chat trợ lý RAG (UC-16, AI-09). Ràng buộc từ điều khoản Gemini bậc miễn phí (ADR-0026
// quyết định 7): báo rõ nội dung được gửi tới bên thứ ba, nhắc không nhập thông tin cá nhân, chỉ
// dành cho người từ 18 tuổi; người dùng phải xác nhận một lần trước khi hỏi. Lỗi thì hiện FAQ
// dự phòng ngay trong trình duyệt (A4). Chưa có streaming vì POST /v1/chat chưa hỗ trợ SSE.

const NOTICE_KEY = "ventix.ai.chat_notice.v1";
/** Khớp CHAT_MAX_QUESTION_CHARS của ai-service. */
const MAX_QUESTION_CHARS = 1000;
/** Chiều cao tối đa ô nhập (~5 dòng) trước khi cuộn nội bộ. */
const MAX_INPUT_HEIGHT_PX = 120;
/** Tách event_id (UUID) khi người dùng đang xem trang sự kiện công khai (/events/:id, /seats, /buy…). */
const EVENT_ROUTE_UUID =
  /^\/events\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\/|$)/i;

const QUICK_PROMPTS = [
  "Giữ ghế được bao lâu?",
  "Sự kiện bị hủy có hoàn tiền không?",
  "Cách bán lại vé trên VENTIX?",
] as const;

function currentEventId(pathname: string): string | null {
  return EVENT_ROUTE_UUID.exec(pathname)?.[1]?.toLowerCase() ?? null;
}

/**
 * Xóa nhãn trích nguồn nội bộ `[S1]`, `[S1][S2]`, `[S1, S2]` khi hiển thị cho người dùng
 * (backend vẫn giữ `[Sx]` để hậu kiểm trích nguồn và chống bịa số). Dùng `[ \t]*` để giữ xuống dòng.
 */
const INLINE_CITATION_MARK = /[ \t]*(?:\[\s*S\d+(?:\s*[,;]\s*S\d+)*\s*\])+/gi;

function formatAnswerText(answer: string): string {
  return answer
    .replace(INLINE_CITATION_MARK, "")
    .replace(/[ \t]+([.,;:!?])/g, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .trim();
}

/** Tránh lặp `title: heading` khi FAQ dùng chính câu hỏi làm cả tiêu đề lẫn mục con. */
function formatCitationName(title: string, heading: string | null): string {
  const cleanTitle = title.trim();
  const cleanHeading = heading?.trim() ?? "";
  if (!cleanHeading || cleanHeading.toLowerCase() === cleanTitle.toLowerCase()) {
    return cleanTitle;
  }
  return `${cleanTitle}: ${cleanHeading}`;
}

const THIRD_PARTY_NOTICE =
  "Câu hỏi của bạn được gửi tới dịch vụ AI bên thứ ba (Google Gemini) để tạo câu trả lời; " +
  "nhà cung cấp có thể lưu và dùng nội dung này để cải thiện dịch vụ. Đừng nhập CCCD, số điện " +
  "thoại, email hay thông tin cá nhân khác. Trợ lý dành cho người từ 18 tuổi, chỉ trả lời theo " +
  "tài liệu của VENTIX và có thể sai: hãy kiểm tra nguồn được trích.";

type Entry =
  | { id: number; role: "user"; text: string }
  | { id: number; role: "assistant"; reply: ChatResponse }
  | { id: number; role: "fallback"; reason: string; faqs: SeedFaqItem[] };

function readAccepted(): boolean {
  try {
    return window.localStorage.getItem(NOTICE_KEY) === "1";
  } catch {
    return false;
  }
}

/** Chỉ nhận đường dẫn nội bộ "/…" hoặc URL http(s); còn lại (javascript:, //host…) bị bỏ. */
function safeHref(url: string | null | undefined): { internal: boolean; href: string } | null {
  if (!url) return null;
  if (url.startsWith("/") && !url.startsWith("//") && !url.startsWith("/\\")) {
    return { internal: true, href: url };
  }
  return /^https?:\/\//i.test(url) ? { internal: false, href: url } : null;
}

function fallbackReason(error: unknown): string {
  const status = toProblem(error)?.status;
  if (status === 503) return "Trợ lý AI đang tạm tắt.";
  if (status === 429) return "Bạn đang hỏi hơi nhanh, thử lại sau ít phút nhé.";
  return "Trợ lý chưa trả lời được lúc này.";
}

function SmartLink({
  href,
  children,
  className: extraClass,
}: {
  href: string;
  children: ReactNode;
  className?: string;
}) {
  const safe = safeHref(href);
  if (!safe) return <>{children}</>;
  const className = cn(
    "font-semibold text-link underline decoration-link/40 underline-offset-2 transition-colors hover:decoration-link",
    extraClass,
  );
  return safe.internal ? (
    <Link to={safe.href} className={className}>
      {children}
    </Link>
  ) : (
    <a href={safe.href} target="_blank" rel="noreferrer noopener" className={className}>
      {children}
    </a>
  );
}

function AssistantAvatar({ pulsing = false }: { pulsing?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-tier-1 text-emphasis shadow-xs ring-1 ring-emphasis/20",
        pulsing && "animate-pulse",
      )}
    >
      <Sparkles className="size-3.5" />
    </span>
  );
}

/** 👍/👎 (AI-12): phản hồi màu sắc + hiệu ứng bật ngay trên giao diện; gửi lỗi thì bỏ qua. */
function AnswerFeedback({ reply }: { reply: ChatResponse }) {
  const [rating, setRating] = useState<FeedbackRating | null>(null);
  const [pulseCount, setPulseCount] = useState(0);

  const rate = (value: FeedbackRating) => {
    const next: FeedbackRating | null = rating === value ? null : value;
    setRating(next);
    if (next !== null) setPulseCount((c) => c + 1);
    rateAnswer(reply.message_id, reply.session_id, next).catch(() => undefined);
  };

  const baseButton =
    "inline-flex h-8 min-w-8 cursor-pointer items-center justify-center gap-1 rounded-full border px-2 text-xs font-semibold outline-none transition-[transform,background-color,border-color,color,box-shadow] duration-150 active:scale-95 focus-visible:ring-4 focus-visible:ring-ring";

  return (
    <div className="mt-1 flex items-center justify-between gap-2 border-t border-foreground/8 pt-2">
      <span
        key={rating ?? "idle"}
        className={cn(
          "text-[0.75rem] leading-tight animate-[fade-up_180ms_ease-out]",
          rating === "up"
            ? "font-semibold text-emphasis"
            : rating === "down"
              ? "font-semibold text-destructive"
              : "text-muted-foreground",
        )}
      >
        {rating === "up"
          ? "Cảm ơn phản hồi của bạn!"
          : rating === "down"
            ? "Đã ghi nhận để cải thiện"
            : "Hữu ích với bạn chứ?"}
      </span>
      <div role="group" aria-label="Đánh giá câu trả lời" className="flex items-center gap-1.5">
        <button
          type="button"
          aria-label="Câu trả lời hữu ích"
          aria-pressed={rating === "up"}
          title={rating === "up" ? "Bấm lần nữa để bỏ chọn" : "Câu trả lời hữu ích"}
          onClick={() => rate("up")}
          className={cn(
            baseButton,
            rating === "up"
              ? "border-emphasis/40 bg-tier-1 text-emphasis shadow-xs"
              : "border-foreground/10 bg-card/80 text-muted-foreground hover:scale-105 hover:border-emphasis/35 hover:bg-accent hover:text-emphasis",
          )}
        >
          <ThumbsUp
            key={rating === "up" ? `up-${pulseCount}` : "up"}
            aria-hidden="true"
            className={cn(
              "size-3.5",
              rating === "up" &&
                "fill-current animate-[chat-thumb-pop_320ms_cubic-bezier(0.34,1.56,0.64,1)]",
            )}
          />
          {rating === "up" ? <span>Hữu ích</span> : null}
        </button>
        <button
          type="button"
          aria-label="Câu trả lời chưa tốt"
          aria-pressed={rating === "down"}
          title={rating === "down" ? "Bấm lần nữa để bỏ chọn" : "Câu trả lời chưa tốt"}
          onClick={() => rate("down")}
          className={cn(
            baseButton,
            rating === "down"
              ? "border-destructive/40 bg-destructive-soft text-destructive shadow-xs"
              : "border-foreground/10 bg-card/80 text-muted-foreground hover:scale-105 hover:border-destructive/35 hover:bg-destructive-soft/80 hover:text-destructive",
          )}
        >
          <ThumbsDown
            key={rating === "down" ? `down-${pulseCount}` : "down"}
            aria-hidden="true"
            className={cn(
              "size-3.5",
              rating === "down" &&
                "fill-current animate-[chat-thumb-pop_320ms_cubic-bezier(0.34,1.56,0.64,1)]",
            )}
          />
          {rating === "down" ? <span>Chưa tốt</span> : null}
        </button>
      </div>
    </div>
  );
}

function AssistantReply({ reply, here }: { reply: ChatResponse; here: string }) {
  // Đăng nhập xong thì quay lại trang đang xem.
  const linkUrl = (link: ChatLink) => (link.url === "/login" ? loginPathFor(here) : link.url);
  const displayAnswer = formatAnswerText(reply.answer);
  const seenSources = new Set<string>();
  const citations = reply.citations
    .map((citation) => ({
      citation,
      name: formatCitationName(citation.title, citation.heading),
    }))
    .filter(({ citation, name }) => {
      const key = `${name}|${citation.source_url ?? ""}`;
      if (seenSources.has(key)) return false;
      seenSources.add(key);
      return true;
    });
  return (
    <div className="flex items-start gap-2 animate-[fade-up_220ms_ease-out]">
      <AssistantAvatar />
      <div className="flex min-w-0 flex-1 flex-col gap-2 rounded-[1.125rem] rounded-bl-[0.35rem] border border-foreground/10 bg-field/90 px-3.5 py-2.5 shadow-[0_6px_18px_-14px_rgb(0_0_0/0.45)]">
        <p className="m-0 text-[0.9375rem] leading-relaxed whitespace-pre-line">{displayAnswer}</p>
        {citations.length > 0 ? (
          <div className="rounded-[0.75rem] bg-card/70 px-2.5 py-2 text-[0.8125rem]">
            <span className="mb-1 inline-flex items-center gap-1.5 font-bold text-foreground/85">
              <BookOpen aria-hidden="true" className="size-3.5 text-emphasis" />
              Nguồn:
            </span>
            <ul aria-label="Nguồn trích dẫn" className="m-0 flex list-none flex-col gap-0.5 p-0">
              {citations.map(({ citation, name }) => (
                <li key={citation.chunk_id} className="flex gap-1.5 leading-snug">
                  <span aria-hidden="true" className="text-emphasis">
                    •
                  </span>
                  <span>
                    {citation.source_url ? (
                      <SmartLink href={citation.source_url}>{name}</SmartLink>
                    ) : (
                      name
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {reply.links.length > 0 ? (
          <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0 text-[0.8125rem]">
            {reply.links.map((link) => (
              <li key={`${link.label}:${link.url}`}>
                <SmartLink
                  href={linkUrl(link)}
                  className="inline-flex items-center rounded-full border border-emphasis/25 bg-accent/70 px-2.5 py-1 no-underline hover:bg-accent"
                >
                  {link.label}
                </SmartLink>
              </li>
            ))}
          </ul>
        ) : null}
        <AnswerFeedback reply={reply} />
      </div>
    </div>
  );
}

function TypingIndicator() {
  return (
    <li role="status" className="flex items-start gap-2 animate-[fade-up_180ms_ease-out]">
      <AssistantAvatar pulsing />
      <div className="inline-flex items-center gap-2.5 rounded-[1.125rem] rounded-bl-[0.35rem] border border-emphasis/20 bg-accent/65 px-3.5 py-2.5 shadow-xs">
        <span aria-hidden="true" className="inline-flex items-center gap-1">
          <span
            className="size-2 rounded-full bg-emphasis animate-[chat-dot-bounce_1.15s_infinite_ease-in-out]"
            style={{ animationDelay: "0ms" }}
          />
          <span
            className="size-2 rounded-full bg-emphasis animate-[chat-dot-bounce_1.15s_infinite_ease-in-out]"
            style={{ animationDelay: "160ms" }}
          />
          <span
            className="size-2 rounded-full bg-emphasis animate-[chat-dot-bounce_1.15s_infinite_ease-in-out]"
            style={{ animationDelay: "320ms" }}
          />
        </span>
        <span className="text-[0.8125rem] font-semibold text-emphasis">Đang trả lời…</span>
      </div>
    </li>
  );
}

function FaqFallback({ reason, faqs }: { reason: string; faqs: SeedFaqItem[] }) {
  return (
    <div className="flex items-start gap-2 animate-[fade-up_220ms_ease-out]">
      <AssistantAvatar />
      <div className="flex min-w-0 flex-1 flex-col gap-2 rounded-[1.125rem] rounded-bl-[0.35rem] border-l-[5px] border-warning bg-warning-soft px-3.5 py-2.5 text-[0.9375rem]">
        <p className="m-0">
          {reason}{" "}
          {faqs.length > 0
            ? "Các câu hỏi thường gặp sau có thể giúp bạn:"
            : "Bạn có thể xem các câu hỏi thường gặp."}
        </p>
        {faqs.length > 0 ? (
          <ul
            aria-label="Câu hỏi thường gặp gợi ý"
            className="m-0 flex list-none flex-col gap-1.5 p-0"
          >
            {faqs.map((faq) => (
              <li key={faq.id}>
                <details>
                  <summary className="cursor-pointer font-semibold">{faq.question}</summary>
                  <p className="m-0 mt-1 text-[0.875rem]">{faq.answer}</p>
                </details>
              </li>
            ))}
          </ul>
        ) : null}
        <SmartLink href="/about#faq">Xem tất cả câu hỏi thường gặp</SmartLink>
      </div>
    </div>
  );
}

function ChatWidgetInner() {
  const [open, setOpen] = useState(false);
  const [accepted, setAccepted] = useState(readAccepted);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [question, setQuestion] = useDraftState("chat", "");
  const [pending, setPending] = useState(false);
  const sessionId = useRef<string | null>(null);
  const nextId = useRef(0);
  const closeButton = useRef<HTMLButtonElement>(null);
  const scrollContainer = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const titleId = useId();
  const inputId = useId();
  const { pathname, search } = useLocation();

  useEffect(() => {
    if (!open) return;
    // Mở khung thì đưa focus vào trong khung (bàn phím, trình đọc màn hình).
    closeButton.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  // Tự kéo dãn ô nhập theo nội dung (tối đa ~5 dòng rồi cuộn bên trong).
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    const nextHeight = Math.min(el.scrollHeight, MAX_INPUT_HEIGHT_PX);
    if (nextHeight > 0) el.style.height = `${nextHeight}px`;
    el.style.overflowY = el.scrollHeight > MAX_INPUT_HEIGHT_PX ? "auto" : "hidden";
  }, [question, open, accepted]);

  // Tự cuộn xuống cuối khi có tin nhắn mới, đang trả lời hoặc mở lại khung chat.
  useEffect(() => {
    if (!open) return;
    const el = scrollContainer.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [open, accepted, entries.length, pending]);

  const append = (entry: Entry) => setEntries((list) => [...list, entry]);

  const accept = () => {
    setAccepted(true);
    try {
      window.localStorage.setItem(NOTICE_KEY, "1");
    } catch {
      // Không lưu được thì lần sau hỏi lại; không chặn việc dùng trợ lý.
    }
  };

  const submitQuestion = async (overrideText?: string) => {
    const text = (overrideText ?? question).trim();
    if (text === "" || pending) return;
    if (!overrideText) setQuestion("");
    setPending(true);
    append({ id: nextId.current++, role: "user", text });
    const eventId = currentEventId(pathname);
    try {
      const reply = await askAssistant(text, sessionId.current, eventId);
      sessionId.current = reply.session_id;
      append({ id: nextId.current++, role: "assistant", reply });
    } catch (error) {
      append({
        id: nextId.current++,
        role: "fallback",
        reason: fallbackReason(error),
        faqs: matchFaq(text),
      });
    } finally {
      setPending(false);
    }
  };

  const ask = (event: FormEvent) => {
    event.preventDefault();
    void submitQuestion();
  };

  const onInputKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submitQuestion();
    }
  };

  if (!open) {
    return (
      <button
        type="button"
        aria-expanded={false}
        onClick={() => setOpen(true)}
        className="group pointer-events-auto inline-flex h-12 shrink-0 cursor-pointer items-center gap-2.5 rounded-full bg-secondary px-5 font-bold text-secondary-foreground shadow-[0_16px_32px_-12px_rgb(0_0_0/0.55)] ring-1 ring-primary/35 outline-none transition-[transform,box-shadow] duration-200 hover:-translate-y-1 hover:shadow-[0_20px_38px_-14px_rgb(17_128_74/0.65)] active:translate-y-0 focus-visible:ring-4 focus-visible:ring-ring"
      >
        <span className="relative inline-flex items-center justify-center">
          <MessageCircle
            aria-hidden="true"
            className="size-5 transition-transform duration-200 group-hover:scale-110"
          />
          <span
            aria-hidden="true"
            className="absolute -top-0.5 -right-0.5 size-2.5 rounded-full bg-primary ring-2 ring-secondary"
          />
        </span>
        Hỏi trợ lý
      </button>
    );
  }

  const canSend = !pending && question.trim() !== "";

  return (
    <section
      role="dialog"
      aria-labelledby={titleId}
      data-chat="panel"
      className="pointer-events-auto flex max-h-[37rem] min-h-0 w-[min(25rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-[1.35rem] border border-foreground/12 bg-card text-card-foreground shadow-[0_24px_64px_-20px_rgb(0_0_0/0.62)] animate-[pop-in_200ms_cubic-bezier(0.16,1,0.3,1)]"
    >
      <header className="flex items-center justify-between gap-3 bg-secondary px-4 py-3 text-secondary-foreground">
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            aria-hidden="true"
            className="relative inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/20 text-primary ring-1 ring-primary/40"
          >
            <Sparkles className="size-4.5" />
            <span className="absolute right-0 bottom-0 size-2.5 rounded-full bg-primary ring-2 ring-secondary" />
          </span>
          <div className="flex min-w-0 flex-col">
            <h2 id={titleId} className="m-0 text-base leading-tight font-extrabold">
              Trợ lý VENTIX
            </h2>
            <span className="text-[0.75rem] leading-tight text-secondary-foreground/75">
              {pending ? "Đang tìm câu trả lời…" : "Trực tuyến · Hỗ trợ 24/7"}
            </span>
          </div>
        </div>
        <button
          ref={closeButton}
          type="button"
          aria-label="Đóng trợ lý"
          onClick={() => setOpen(false)}
          className="inline-flex size-9 cursor-pointer items-center justify-center rounded-full outline-none transition-[transform,background-color] duration-150 hover:rotate-90 hover:bg-secondary-foreground/15 focus-visible:ring-4 focus-visible:ring-ring"
        >
          <X aria-hidden="true" className="size-5" />
        </button>
      </header>

      <div
        ref={scrollContainer}
        className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3.5 py-3.5"
      >
        {accepted ? (
          <ol
            aria-label="Hội thoại"
            aria-live="polite"
            className="m-0 flex list-none flex-col gap-3 p-0"
          >
            {entries.length === 0 ? (
              <li className="flex flex-col gap-3 animate-[fade-up_220ms_ease-out]">
                <div className="flex items-start gap-2">
                  <AssistantAvatar />
                  <div className="flex flex-1 flex-col gap-2 rounded-[1.125rem] rounded-bl-[0.35rem] border border-foreground/10 bg-field/90 px-3.5 py-3">
                    <p className="m-0 text-[0.9375rem] leading-snug text-foreground">
                      Bạn cần hỏi gì về đặt vé, thanh toán, bán lại vé hay check-in?
                    </p>
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {QUICK_PROMPTS.map((prompt) => (
                        <button
                          key={prompt}
                          type="button"
                          disabled={pending}
                          onClick={() => void submitQuestion(prompt)}
                          className="cursor-pointer rounded-full border border-emphasis/25 bg-card px-3 py-1.5 text-left text-[0.8125rem] font-semibold text-foreground transition-[transform,background-color,border-color] duration-150 hover:-translate-y-px hover:border-emphasis/50 hover:bg-accent hover:text-emphasis active:translate-y-0"
                        >
                          {prompt}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </li>
            ) : null}
            {entries.map((entry) => (
              <li
                key={entry.id}
                className={cn(
                  entry.role === "user" && "self-end max-w-[85%] animate-[fade-up_180ms_ease-out]",
                )}
              >
                {entry.role === "user" ? (
                  <p className="m-0 rounded-[1.125rem] rounded-br-[0.35rem] bg-primary px-3.5 py-2 text-[0.9375rem] leading-relaxed font-medium break-words whitespace-pre-wrap text-primary-foreground shadow-[0_6px_16px_-10px_rgb(17_128_74/0.55)]">
                    {entry.text}
                  </p>
                ) : entry.role === "assistant" ? (
                  <AssistantReply reply={entry.reply} here={`${pathname}${search}`} />
                ) : (
                  <FaqFallback reason={entry.reason} faqs={entry.faqs} />
                )}
              </li>
            ))}
            {pending ? <TypingIndicator /> : null}
          </ol>
        ) : (
          <div className="flex flex-col gap-3 rounded-[1rem] border border-foreground/10 bg-field/80 p-3.5">
            <p className="m-0 text-[0.8125rem] leading-relaxed text-muted-foreground">
              {THIRD_PARTY_NOTICE}
            </p>
            <Button type="button" size="sm" className="self-start" onClick={accept}>
              Tôi từ 18 tuổi, đã hiểu và đồng ý
            </Button>
          </div>
        )}
      </div>

      {accepted ? (
        <form onSubmit={ask} className="border-t border-foreground/10 bg-card px-3 py-2.5">
          <label htmlFor={inputId} className="sr-only">
            Câu hỏi cho trợ lý
          </label>
          <div className="flex items-end gap-2 rounded-[1.35rem] border-2 border-foreground/15 bg-field p-1.5 pl-3.5 transition-colors focus-within:border-emphasis focus-within:ring-4 focus-within:ring-ring/20">
            <textarea
              ref={inputRef}
              id={inputId}
              rows={1}
              value={question}
              maxLength={MAX_QUESTION_CHARS}
              autoComplete="off"
              placeholder="Ví dụ: Giữ ghế được bao lâu?"
              onChange={(event) => setQuestion(event.target.value)}
              onKeyDown={onInputKeyDown}
              className="min-h-9 max-h-[7.5rem] min-w-0 flex-1 resize-none bg-transparent py-1.5 text-[0.9375rem] leading-snug text-foreground outline-none placeholder:text-muted-foreground"
            />
            <button
              type="submit"
              aria-label="Gửi"
              disabled={!canSend}
              className={cn(
                "inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full outline-none transition-[transform,background-color,color,box-shadow] duration-150 focus-visible:ring-4 focus-visible:ring-ring",
                canSend
                  ? "bg-primary text-primary-foreground shadow-xs hover:scale-105 hover:bg-primary/90 active:scale-95"
                  : "cursor-not-allowed bg-muted text-muted-foreground opacity-70",
              )}
            >
              <SendHorizontal aria-hidden="true" className="size-4.5" />
            </button>
          </div>
        </form>
      ) : null}
    </section>
  );
}

/** Nút mở trợ lý + khung chat, gắn trong cột nút nổi của layout chung. */
export function ChatWidget() {
  return (
    <AiBoundary>
      <ChatWidgetInner />
    </AiBoundary>
  );
}
