// @vitest-environment jsdom
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AI_PREFIX } from "@/lib/ai/client";
import { aiKeys } from "@/lib/ai/queries";
import { useAuthStore } from "@/lib/http/auth-store";
import { API_BASE_URL } from "@/lib/http/client";
import { activeHolds, DEMO_USERS, issueAccessToken, seatsOf } from "@/mocks/db";
import { problem } from "@/mocks/handlers/typed";
import { mockServer } from "@/mocks/node";
import { renderApp, setupAppHarness } from "@/test/app-harness";

// AI-09: widget gợi ý, ghi xem/click, lọc thể loại; AI tắt hoặc chậm thì luồng mua vé không đổi.
// Dữ liệu ai-service là mock (src/mocks/handlers/ai.ts), không gọi LLM.

setupAppHarness();

const NOW = new Date("2026-11-18T05:00:00Z");
const SONG_AM = "30000000-0000-4000-8000-000000000001"; // pop, có hàng chờ
const GIO_MUA = "30000000-0000-4000-8000-000000000002"; // pop, không hàng chờ
const KICH = "30000000-0000-4000-8000-000000000004"; // ghế ngồi, không hàng chờ, có merch
const AI_URL = `*${API_BASE_URL}${AI_PREFIX}`;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

function recordInteractions() {
  const sent: unknown[] = [];
  mockServer.use(
    http.post(`${AI_URL}/v1/interactions`, async ({ request }) => {
      sent.push(await request.json());
      return new HttpResponse(null, { status: 204 });
    }),
  );
  return sent;
}

/** Mọi API của ai-service trả 503 AI_DEGRADED như khi AI_ENABLED=false. */
function disableAi() {
  let calls = 0;
  mockServer.use(
    http.all(`${AI_URL}/*`, () => {
      calls += 1;
      return problem(503, "AI_DEGRADED", "AI features are temporarily disabled");
    }),
  );
  return () => calls;
}

describe("widget gợi ý (AI bật)", () => {
  it("hiện sự kiện tương tự, gửi CLICK khi bấm gợi ý và VIEW ở trang không có hàng chờ", async () => {
    const sent = recordInteractions();
    const { router } = renderApp(`/events/${SONG_AM}`);

    const similar = await screen.findByRole("list", { name: "Sự kiện tương tự" });
    const links = within(similar).getAllByRole("link");
    // Cùng thể loại (pop) đứng đầu; không gợi ý lại chính sự kiện đang xem.
    expect(links[0]?.textContent).toContain("Lễ hội Âm nhạc Gió Mùa 2027");
    expect(links.some((link) => link.textContent?.includes("Sóng Âm Live Concert"))).toBe(false);

    await userEvent.click(links[0] as HTMLElement);
    await waitFor(() => expect(router.state.location.pathname).toBe(`/events/${GIO_MUA}`));
    await waitFor(() =>
      expect(sent).toContainEqual(
        expect.objectContaining({ item_type: "EVENT", ref_id: GIO_MUA, kind: "VIEW" }),
      ),
    );
    expect(sent).toContainEqual(
      expect.objectContaining({ item_type: "EVENT", ref_id: GIO_MUA, kind: "CLICK" }),
    );
    for (const body of sent) {
      expect((body as { anonymous_id: string }).anonymous_id).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    }
    // Sóng Âm đang mở bán có hàng chờ (flash sale): không gửi VIEW.
    expect(sent).not.toContainEqual(expect.objectContaining({ ref_id: SONG_AM, kind: "VIEW" }));
  });

  it("trang Khám phá lọc theo chip thể loại do AI suy ra", async () => {
    const { router } = renderApp("/explore");
    const group = await screen.findByRole("group", { name: "Thể loại" });
    await userEvent.click(within(group).getByRole("button", { name: /Pop \/ V-pop/ }));

    await waitFor(() => expect(router.state.location.search).toContain("category=pop"));
    await waitFor(() => {
      const list = screen.getByTestId("catalog-results");
      const titles = within(list)
        .getAllByRole("heading", { level: 3 })
        .map((heading) => heading.textContent);
      expect(titles).toEqual(["Sóng Âm Live Concert 2026", "Lễ hội Âm nhạc Gió Mùa 2027"]);
    });
  });

  it("lọc thể loại giữ cả sự kiện đã đóng bán (scope=all), không chỉ sự kiện còn gợi ý được", async () => {
    // 19/12 18:00 giờ VN: Sóng Âm (pop) đã đóng bán nhưng chưa diễn ra; ai-service không còn gợi ý nó.
    vi.setSystemTime(new Date("2026-12-19T11:00:00Z"));
    renderApp("/explore?category=pop&status=CLOSED");
    await waitFor(() => {
      const list = screen.getByTestId("catalog-results");
      const titles = within(list)
        .getAllByRole("heading", { level: 3 })
        .map((heading) => heading.textContent);
      expect(titles).toEqual(["Sóng Âm Live Concert 2026"]);
    });
    expect(screen.queryByText(/Lọc theo thể loại tạm thời không dùng được/)).toBeNull();
  });
});

describe("AI tắt hoặc chậm", () => {
  it("AI tắt (503): trang sự kiện vẫn đủ, không có widget; giỏ hàng vẫn đặt được vé kèm merch", async () => {
    const aiCalls = disableAi();
    renderApp(`/events/${SONG_AM}`);
    expect(await screen.findByRole("heading", { level: 1 })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Vào phòng chờ" })).toBeTruthy();
    await waitFor(() => expect(aiCalls()).toBeGreaterThan(0));
    expect(screen.queryByRole("list", { name: "Sự kiện tương tự" })).toBeNull();

    // Luồng mua: giữ ghế → giỏ hàng (có merch) → đặt vé.
    cleanup();
    useAuthStore.getState().setAccessToken(issueAccessToken(DEMO_USERS.user.id));
    for (const seat of seatsOf(KICH).slice(0, 2)) {
      activeHolds(KICH).set(seat.id, {
        userId: DEMO_USERS.user.id,
        expiresAt: NOW.getTime() + 600_000,
      });
    }
    const { router } = renderApp(`/events/${KICH}/buy`);
    expect(await screen.findByText("Kịch bản in bản giới hạn")).toBeTruthy();
    expect(screen.queryByText("Gợi ý")).toBeNull();
    const submit = await screen.findByRole("button", { name: "Đặt vé" });
    await waitFor(() => expect((submit as HTMLButtonElement).disabled).toBe(false));
    await userEvent.click(submit);
    await screen.findByRole("heading", { level: 1, name: /Chỉ còn thanh toán/ });
    expect(router.state.location.pathname).toMatch(/^\/orders\//);
  });

  it("AI trả lời chậm hơn khoảng 1 giây: widget bị ẩn dù sau đó có dữ liệu", async () => {
    mockServer.use(
      http.get(`${AI_URL}/v1/recommendations/similar`, async () => {
        await delay(1500);
        return HttpResponse.json({
          items: [
            {
              ref_id: KICH,
              item_type: "EVENT",
              title: "Kịch: Chuyến Tàu Đêm",
              starts_at: "2026-12-05T12:00:00Z",
              category_slug: null,
              score: 1,
              source: "neighbors",
            },
          ],
        });
      }),
    );
    const { queryClient } = renderApp(`/events/${SONG_AM}`);
    expect(await screen.findByRole("heading", { level: 1 })).toBeTruthy();
    // Không có timeout phía FE thì truy vấn sẽ thành công sau 1,5 giây; ở đây phải hỏng vì quá hạn.
    await waitFor(() =>
      expect(queryClient.getQueryState(aiKeys.similar(SONG_AM))?.status).toBe("error"),
    );
    expect(screen.queryByRole("list", { name: "Sự kiện tương tự" })).toBeNull();
    expect(screen.getByRole("link", { name: "Vào phòng chờ" })).toBeTruthy();
  });
});
