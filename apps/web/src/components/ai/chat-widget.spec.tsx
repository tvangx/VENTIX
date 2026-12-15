// @vitest-environment jsdom
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { expect, it, vi } from "vitest";
import { AI_PREFIX } from "@/lib/ai/client";
import { useAuthStore } from "@/lib/http/auth-store";
import { API_BASE_URL } from "@/lib/http/client";
import { DEMO_USERS, issueAccessToken } from "@/mocks/db";
import { problem } from "@/mocks/handlers/typed";
import { mockServer } from "@/mocks/node";
import { renderApp, setupAppHarness } from "@/test/app-harness";

// AI-09: khung chat trợ lý (UC-16). Câu trả lời đến từ mock ai-service (FAQ seed), không gọi LLM.

setupAppHarness();

async function openChat(user: ReturnType<typeof userEvent.setup>) {
  renderApp("/about");
  await user.click(await screen.findByRole("button", { name: "Hỏi trợ lý" }));
  return screen.getByRole("dialog", { name: "Trợ lý VENTIX" });
}

async function ask(user: ReturnType<typeof userEvent.setup>, question: string) {
  await user.type(screen.getByRole("textbox", { name: "Câu hỏi cho trợ lý" }), question);
  await user.click(screen.getByRole("button", { name: "Gửi" }));
}

it("phải đồng ý thông báo bên thứ ba trước khi hỏi; câu trả lời có trích nguồn", async () => {
  const user = userEvent.setup();
  const dialog = await openChat(user);
  expect(within(dialog).getByText(/dịch vụ AI bên thứ ba/)).toBeTruthy();
  expect(within(dialog).getByText(/Đừng nhập CCCD, số điện thoại, email/)).toBeTruthy();
  expect(within(dialog).queryByRole("textbox")).toBeNull();

  await user.click(within(dialog).getByRole("button", { name: /từ 18 tuổi/ }));
  expect(within(dialog).queryByText(/dịch vụ AI bên thứ ba/)).toBeNull();
  await ask(user, "Ghế được giữ cho tôi bao lâu?");

  const sources = await within(dialog).findByRole("list", { name: "Nguồn trích dẫn" });
  expect(within(dialog).getByText(/Ghế được giữ riêng cho bạn trong 10 phút/)).toBeTruthy();
  const source = within(sources).getByRole("link");
  expect(source.textContent).toContain("Sau khi chọn ghế");
  expect(source.getAttribute("href")).toBe("/about#faq");
});

it("ai-service tắt (503): hiện FAQ dự phòng khớp câu hỏi ngay trong trình duyệt", async () => {
  mockServer.use(
    http.post(`*${API_BASE_URL}${AI_PREFIX}/v1/chat`, () =>
      problem(503, "AI_DEGRADED", "AI features are temporarily disabled"),
    ),
  );
  window.localStorage.setItem("ventix.ai.chat_notice.v1", "1");
  const user = userEvent.setup();
  const dialog = await openChat(user);
  await ask(user, "Thanh toán thất bại thì sao?");

  expect(await within(dialog).findByText(/Trợ lý AI đang tạm tắt/)).toBeTruthy();
  const faqs = within(dialog).getByRole("list", { name: "Câu hỏi thường gặp gợi ý" });
  expect(within(faqs).getAllByRole("listitem")[0]?.textContent).toContain(
    "Thanh toán thất bại thì đơn của tôi có bị hủy không?",
  );
  expect(
    within(dialog)
      .getByRole("link", { name: "Xem tất cả câu hỏi thường gặp" })
      .getAttribute("href"),
  ).toBe("/about#faq");
});

it("token hết hạn (401): hỏi lại đúng một lần như khách, không refresh, không chuyển trang", async () => {
  useAuthStore.getState().setAccessToken(issueAccessToken(DEMO_USERS.user.id));
  window.localStorage.setItem("ventix.ai.chat_notice.v1", "1");
  const auth: Array<string | null> = [];
  let refreshCalls = 0;
  mockServer.use(
    http.post(`*${API_BASE_URL}${AI_PREFIX}/v1/chat`, ({ request }) => {
      auth.push(request.headers.get("Authorization"));
      if (request.headers.has("Authorization")) {
        return problem(401, "UNAUTHORIZED", "Token expired");
      }
      return HttpResponse.json({
        session_id: crypto.randomUUID(),
        message_id: crypto.randomUUID(),
        intent: "PERSONAL_ORDER",
        answer_mode: "TEMPLATE",
        answer: "Để xem thông tin đơn hàng hoặc vé của bạn, vui lòng đăng nhập trước.",
        citations: [],
        links: [{ label: "Đăng nhập", url: "/login" }],
        requires_login: true,
        confidence: null,
        reason: "LOGIN_REQUIRED",
        retrieval_mode: null,
        model: null,
        prompt_version: null,
      });
    }),
    http.post("*/api/identity/v1/auth/refresh", () => {
      refreshCalls += 1;
      return HttpResponse.json({ access_token: "never-used" });
    }),
  );
  const user = userEvent.setup();
  const dialog = await openChat(user);
  await ask(user, "Vé của tôi đâu?");

  const login = await within(dialog).findByRole("link", { name: "Đăng nhập" });
  expect(login.getAttribute("href")).toBe("/login?next=%2Fabout");
  expect(auth).toHaveLength(2);
  expect(auth[0]).toMatch(/^Bearer /);
  expect(auth[1]).toBeNull();
  expect(refreshCalls).toBe(0);
  expect(window.location.pathname).not.toBe("/login");
});

it("AI-12: bấm 👍 gửi PUT feedback đúng message_id và session_id của câu trả lời", async () => {
  const sent: { url: string; body: unknown }[] = [];
  mockServer.use(
    http.put(
      `*${API_BASE_URL}${AI_PREFIX}/v1/chat/messages/:messageId/feedback`,
      async ({ request }) => {
        sent.push({ url: new URL(request.url).pathname, body: await request.json() });
        return new HttpResponse(null, { status: 204 });
      },
    ),
  );
  window.localStorage.setItem("ventix.ai.chat_notice.v1", "1");
  const user = userEvent.setup();
  const dialog = await openChat(user);
  await ask(user, "Ghế được giữ cho tôi bao lâu?");

  const up = await within(dialog).findByRole("button", { name: "Câu trả lời hữu ích" });
  await user.click(up);

  expect(up.getAttribute("aria-pressed")).toBe("true");
  await vi.waitFor(() => expect(sent).toHaveLength(1));
  const [call] = sent;
  expect(call?.url).toMatch(/\/v1\/chat\/messages\/[0-9a-f-]{36}\/feedback$/);
  expect(call?.body).toEqual({ session_id: expect.any(String), rating: "up" });
});

it("ô nhập là textarea: Shift+Enter xuống dòng, Enter để gửi và tự cuộn xuống cuối", async () => {
  window.localStorage.setItem("ventix.ai.chat_notice.v1", "1");
  const user = userEvent.setup();
  const dialog = await openChat(user);
  const textbox = within(dialog).getByRole("textbox", {
    name: "Câu hỏi cho trợ lý",
  }) as HTMLTextAreaElement;
  expect(textbox.tagName).toBe("TEXTAREA");

  const list = within(dialog).getByRole("list", { name: "Hội thoại" });
  const scrollBox = list.parentElement as HTMLDivElement;
  Object.defineProperty(scrollBox, "scrollHeight", { configurable: true, value: 420 });

  await user.type(textbox, "Giữ ghế{Shift>}{Enter}{/Shift}bao lâu?");
  expect(textbox.value).toBe("Giữ ghế\nbao lâu?");
  expect(within(dialog).queryByText("Nguồn:")).toBeNull();

  await user.keyboard("{Enter}");
  expect(await within(dialog).findByText(/Ghế được giữ riêng cho bạn trong 10 phút/)).toBeTruthy();
  expect(textbox.value).toBe("");
  expect(scrollBox.scrollTop).toBe(420);
});

it("AI-19: trên trang sự kiện /events/:id tự gửi kèm event_id vào POST /v1/chat", async () => {
  const bodies: unknown[] = [];
  mockServer.use(
    http.post(`*${API_BASE_URL}${AI_PREFIX}/v1/chat`, async ({ request }) => {
      bodies.push(await request.json());
      return HttpResponse.json({
        session_id: crypto.randomUUID(),
        message_id: crypto.randomUUID(),
        intent: "EVENT_INFO",
        answer_mode: "LLM",
        answer: "Sự kiện diễn ra lúc 19:30 tại Nhà hát Lớn.",
        citations: [],
        links: [],
        requires_login: false,
        confidence: 1,
        reason: null,
        retrieval_mode: null,
        model: "mock-llm",
        prompt_version: "chat-event-answer.v1+00000000",
      });
    }),
  );
  window.localStorage.setItem("ventix.ai.chat_notice.v1", "1");
  const eventId = "11111111-1111-4111-8111-111111111111";
  const user = userEvent.setup();
  renderApp(`/events/${eventId}`);
  await user.click(await screen.findByRole("button", { name: "Hỏi trợ lý" }));
  await ask(user, "Sự kiện này diễn ra mấy giờ?");

  expect(await screen.findByText(/19:30 tại Nhà hát Lớn/)).toBeTruthy();
  expect(bodies).toEqual([{ question: "Sự kiện này diễn ra mấy giờ?", event_id: eventId }]);
});

it("ẩn nhãn [S1][S2], dọn khoảng trắng thừa và không lặp tiêu đề FAQ trong danh sách Nguồn", async () => {
  mockServer.use(
    http.post(`*${API_BASE_URL}${AI_PREFIX}/v1/chat`, () =>
      HttpResponse.json({
        session_id: crypto.randomUUID(),
        message_id: crypto.randomUUID(),
        intent: "PUBLIC_FAQ",
        answer_mode: "LLM",
        answer:
          "Bạn có thể bán lại vé trên nền tảng VENTIX [S1][S2]. Trần giá 120% [S1, S4], phí sàn 5% [S3].",
        citations: [
          {
            label: "S1",
            chunk_id: "00000000-0000-4000-8000-000000000001",
            document_id: "00000000-0000-4000-9000-000000000001",
            title: "Chính sách sàn bán lại vé",
            heading: "Đăng bán lại vé",
            source: "adr-0017",
            source_url: null,
          },
          {
            label: "S2",
            chunk_id: "00000000-0000-4000-8000-000000000002",
            document_id: "00000000-0000-4000-9000-000000000002",
            title: "Tôi không đi được, có bán lại vé được không?",
            heading: "Tôi không đi được, có bán lại vé được không?",
            source: "faq",
            source_url: "/about#faq",
          },
        ],
        links: [],
        requires_login: false,
        confidence: 2,
        reason: null,
        retrieval_mode: "hybrid",
        model: "mock-llm",
        prompt_version: "chat-answer.v1+00000000",
      }),
    ),
  );
  window.localStorage.setItem("ventix.ai.chat_notice.v1", "1");
  const user = userEvent.setup();
  const dialog = await openChat(user);
  await ask(user, "Tôi muốn bán lại vé");

  expect(
    await within(dialog).findByText(
      "Bạn có thể bán lại vé trên nền tảng VENTIX. Trần giá 120%, phí sàn 5%.",
    ),
  ).toBeTruthy();
  const sources = within(dialog).getByRole("list", { name: "Nguồn trích dẫn" });
  const items = within(sources)
    .getAllByRole("listitem")
    .map((li) => li.textContent);
  expect(items).toEqual([
    "•Chính sách sàn bán lại vé: Đăng bán lại vé",
    "•Tôi không đi được, có bán lại vé được không?",
  ]);
  expect(dialog.textContent).not.toMatch(/\[S\d+/);
});

it("bấm gợi ý nhanh, đổi phản hồi 👍/👎 và bấm lại nút đang chọn để bỏ chọn (gửi rating: null)", async () => {
  const ratings: Array<string | null> = [];
  mockServer.use(
    http.put(
      `*${API_BASE_URL}${AI_PREFIX}/v1/chat/messages/:messageId/feedback`,
      async ({ request }) => {
        const body = (await request.json()) as { rating: string | null };
        ratings.push(body.rating);
        return new HttpResponse(null, { status: 204 });
      },
    ),
  );
  window.localStorage.setItem("ventix.ai.chat_notice.v1", "1");
  const user = userEvent.setup();
  const dialog = await openChat(user);

  await user.click(within(dialog).getByRole("button", { name: "Giữ ghế được bao lâu?" }));
  expect(await within(dialog).findByText(/Ghế được giữ riêng cho bạn trong 10 phút/)).toBeTruthy();

  const up = within(dialog).getByRole("button", { name: "Câu trả lời hữu ích" });
  const down = within(dialog).getByRole("button", { name: "Câu trả lời chưa tốt" });
  await user.click(up);
  expect(up.getAttribute("aria-pressed")).toBe("true");
  expect(within(dialog).getByText("Cảm ơn phản hồi của bạn!")).toBeTruthy();

  // Bấm lại 👍 đang chọn → bỏ chọn, gửi rating: null.
  await user.click(up);
  expect(up.getAttribute("aria-pressed")).toBe("false");
  expect(within(dialog).getByText("Hữu ích với bạn chứ?")).toBeTruthy();

  // Chọn 👎 rồi bấm lại 👎 → bỏ chọn.
  await user.click(down);
  expect(down.getAttribute("aria-pressed")).toBe("true");
  expect(within(dialog).getByText("Đã ghi nhận để cải thiện")).toBeTruthy();

  await user.click(down);
  expect(down.getAttribute("aria-pressed")).toBe("false");
  expect(within(dialog).getByText("Hữu ích với bạn chứ?")).toBeTruthy();

  await vi.waitFor(() => expect(ratings).toEqual(["up", null, "down", null]));
});
