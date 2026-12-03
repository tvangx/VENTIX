// @vitest-environment jsdom
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { API_BASE_URL } from "@/lib/http/client";
import { useAuthStore } from "@/lib/http/auth-store";
import { DEMO_USERS, issueAccessToken, mockConfig } from "@/mocks/db";
import { problem } from "@/mocks/handlers/typed";
import { mockServer } from "@/mocks/node";
import { renderApp, setupAppHarness } from "@/test/app-harness";

// Trang ghế thật cần canvas; ở đây chỉ cần biết đã chuyển tới đó.
vi.mock("@/pages/seats/seat-selection-page", () => ({
  SeatSelectionPage: () => <h1>Trang chọn ghế</h1>,
}));

setupAppHarness();

const NOW = new Date("2026-11-18T05:00:00Z");
const SONG_AM = "30000000-0000-4000-8000-000000000001"; // có hàng chờ
const KICH = "30000000-0000-4000-8000-000000000004"; // không hàng chờ
const STATUS_URL = `${API_BASE_URL}/booking/v1/queue/status`;
const JOIN_URL = `${API_BASE_URL}/booking/v1/queue/join`;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  mockConfig.queueTickMs = 1;
});
afterEach(() => vi.useRealTimers());

function openQueue(id: string) {
  useAuthStore.getState().setAccessToken(issueAccessToken(DEMO_USERS.user.id));
  return renderApp(`/events/${id}/queue`);
}

const heading = (name: RegExp) => screen.findByRole("heading", { level: 1, name });

describe("phòng chờ", () => {
  it("hiện vị trí trong hàng và thời gian ước tính", async () => {
    const waiting = { status: "waiting", position: 3481, estimated_wait_sec: 1080 };
    mockServer.use(
      http.post(JOIN_URL, () => HttpResponse.json(waiting, { status: 201 })),
      http.get(STATUS_URL, () => delay("infinite")),
    );
    openQueue(SONG_AM);
    expect(await heading(/Bạn đang đứng thứ 3\.482/)).toBeTruthy();
    expect(screen.getByText("khoảng 18 phút")).toBeTruthy();
  });

  it("tới lượt thì vào được trang chọn ghế", async () => {
    const { router } = openQueue(SONG_AM);
    await heading(/Tới lượt/);
    expect(screen.getByRole("timer").textContent).toContain("10:00");
    await userEvent.setup().click(screen.getByRole("link", { name: "Chọn ghế" }));
    await heading(/Trang chọn ghế/);
    expect(router.state.location.pathname).toBe(`/events/${SONG_AM}/seats`);
  });

  it("mất kết nối thì tự nối lại rồi vẫn tới lượt", async () => {
    let calls = 0;
    mockServer.use(
      http.get(
        STATUS_URL,
        () => {
          calls += 1;
          return problem(503, "QUEUE_UNAVAILABLE", "Tạm thời gián đoạn");
        },
        { once: true },
      ),
    );
    openQueue(SONG_AM);
    expect(await screen.findByText(/Mất kết nối, đang nối lại/)).toBeTruthy();
    expect(calls).toBe(1);
    await waitFor(() => heading(/Tới lượt/), { timeout: 4000 });
  });

  it("để quá hạn thì phải xếp hàng lại", async () => {
    openQueue(SONG_AM);
    await heading(/Tới lượt/);
    act(() => void vi.setSystemTime(NOW.getTime() + 11 * 60_000));
    await waitFor(() => heading(/đã hết hạn/), { timeout: 3000 });
    expect(screen.queryByRole("link", { name: "Chọn ghế" })).toBeNull();
    await userEvent.setup().click(screen.getByRole("button", { name: "Xếp hàng lại" }));
    await heading(/Tới lượt/);
  });

  it("đợt bán không có hàng chờ → vào thẳng trang mua", async () => {
    const { router } = openQueue(KICH);
    await waitFor(() => expect(router.state.location.pathname).toBe(`/events/${KICH}/seats`));
  });

  it("hết đợt bán → báo rõ, không cho thử lại", async () => {
    mockServer.use(http.post(JOIN_URL, () => problem(404, "EVENT_NOT_ON_SALE", "Đã đóng")));
    openQueue(SONG_AM);
    await heading(/Chưa mở/);
    expect(screen.queryByRole("button", { name: "Thử lại" })).toBeNull();
  });
});
