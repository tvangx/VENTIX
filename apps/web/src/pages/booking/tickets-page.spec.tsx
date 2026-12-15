// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { API_BASE_URL } from "@/lib/http/client";
import { useAuthStore } from "@/lib/http/auth-store";
import { DEMO_USERS, issueAccessToken, seatsOf, state, type MockOrder } from "@/mocks/db";
import { openPickup } from "@/mocks/handlers/merch";
import { issueTickets } from "@/mocks/handlers/ticket";
import { problem } from "@/mocks/handlers/typed";
import { mockServer } from "@/mocks/node";
import { renderApp, setupAppHarness } from "@/test/app-harness";

setupAppHarness();

const GIO_MUA = "30000000-0000-4000-8000-000000000002"; // vé đứng
const KICH = "30000000-0000-4000-8000-000000000004"; // ghế ngồi
const TOKEN_URL = `${API_BASE_URL}/ticket/v1/tickets/:id/token`;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-18T05:00:00Z"));
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  useAuthStore.getState().setAccessToken(issueAccessToken(DEMO_USERS.user.id));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function buy(order: Partial<MockOrder>, userId: string = DEMO_USERS.user.id): void {
  issueTickets({ seat_ids: [], ga_items: [], user_id: userId, ...order } as unknown as MockOrder);
}
/** Đơn chỉ có merch: 2 món cùng loại. */
const buyMerch = (order: Partial<MockOrder> = {}) =>
  openPickup({
    id: crypto.randomUUID(),
    user_id: DEMO_USERS.user.id,
    event_id: KICH,
    merch_items: [{ sku_id: state.merch.skus[0]?.id ?? "", quantity: 2 }],
    ...order,
  } as MockOrder);
const buySeat = () => buy({ event_id: KICH, seat_ids: [seatsOf(KICH)[0]?.id ?? ""] });
const qrPath = async () =>
  (await screen.findByRole("img", { name: "Mã QR vé" })).querySelectorAll("path")[1]?.outerHTML;

describe("vé của tôi", () => {
  it("người chỉ mua merch vẫn thấy mã nhận hàng, đơn của người khác thì không", async () => {
    buyMerch();
    buyMerch({ user_id: DEMO_USERS.staff.id });
    renderApp("/tickets");

    const section = await screen.findByRole("region", { name: "Merch cần nhận" });
    expect(within(section).getAllByRole("article")).toHaveLength(1);
    expect(within(section).getByText("Chưa nhận")).toBeTruthy();
    expect(within(section).getByText("2×")).toBeTruthy();
    expect(within(section).getByRole("img", { name: "Mã QR nhận merch" })).toBeTruthy();
    expect(within(section).getByText(/không dùng để vào cổng/)).toBeTruthy();
  });

  it("merch đã nhận xếp sau, hiện giờ nhận và không còn mã QR", async () => {
    buyMerch();
    buyMerch();
    const newest = state.pickups[0];
    if (!newest) throw new Error("Mock thiếu đơn merch");
    Object.assign(newest, { status: "PICKED_UP", picked_up_at: "2026-11-18T03:30:00Z" });
    renderApp("/tickets");

    const section = await screen.findByRole("region", { name: "Merch cần nhận" });
    const [waiting, done] = within(section).getAllByRole("article") as [HTMLElement, HTMLElement];
    expect(within(waiting).getByText("Chưa nhận")).toBeTruthy();
    expect(within(done).getByText(/^Đã nhận lúc .*10:30/)).toBeTruthy();
    expect(within(done).queryByRole("img", { name: "Mã QR nhận merch" })).toBeNull();
  });

  it("hiện chỗ ngồi và mã QR, không hiện vé của người khác", async () => {
    buySeat();
    buy({ event_id: KICH, seat_ids: [seatsOf(KICH)[1]?.id ?? ""] }, DEMO_USERS.staff.id);
    renderApp("/tickets");

    expect(await qrPath()).toBeTruthy();
    const pass = screen.getByRole("article", { name: "Vé đang mở" });
    await waitFor(() => expect(within(pass).getByText("Ghế").nextSibling?.textContent).toBe("1"));
    expect(screen.getByRole("timer").textContent).toMatch(/^Mã đổi sau \d+ giây$/);
    expect(screen.getByRole("button", { name: "Sắp tới · 1" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Vé khác" })).toBeNull();
  });

  it("hết bước 30 giây thì tự lấy và vẽ mã mới", async () => {
    buySeat();
    let calls = 0;
    mockServer.use(
      http.get(`*${TOKEN_URL}`, () => {
        calls += 1;
        return HttpResponse.json({
          step_seconds: 30,
          server_time: "2026-11-18T05:00:29.800Z",
          expires_at: "2026-11-18T05:00:30.000Z",
          qr_payload: `ma-${calls}`,
        });
      }),
    );
    renderApp("/tickets");
    const first = await qrPath();
    await waitFor(async () => expect(await qrPath()).not.toBe(first));
    expect(calls).toBeGreaterThan(1);
  });

  it("không lấy được mã → báo lỗi, thử lại thì có mã", async () => {
    buySeat();
    mockServer.use(
      http.get(`*${TOKEN_URL}`, () => problem(409, "TICKET_NOT_ACTIVE", "Vé chưa dùng được")),
    );
    renderApp("/tickets");
    expect((await screen.findByRole("alert")).textContent).toContain("Chưa lấy được mã vé");

    mockServer.resetHandlers();
    await userEvent.setup().click(screen.getByRole("button", { name: "Thử lại" }));
    expect(await qrPath()).toBeTruthy();
  });

  it("mở vé khác trong danh sách", async () => {
    buy({ event_id: GIO_MUA, ga_items: [{ ticket_class_id: "x", quantity: 1 }] });
    buySeat();
    renderApp("/tickets");
    const pass = async () =>
      within(await screen.findByRole("article", { name: "Vé đang mở" })).getByRole("heading")
        .textContent;
    const first = await pass();
    await userEvent.setup().click(screen.getByRole("button", { name: /Mở$/ }));
    expect(await pass()).not.toBe(first);
  });

  it("vé cùng sự kiện, cùng ngày gộp một nhóm; chuyển vé bằng nút và chấm chọn", async () => {
    buySeat();
    buy({ event_id: KICH, seat_ids: [seatsOf(KICH)[1]?.id ?? ""] });
    renderApp("/tickets");
    const user = userEvent.setup();
    const group = await screen.findByRole("group", { name: "Vé 1 trên 2" });
    expect(screen.getByRole("button", { name: "Sắp tới · 2" })).toBeTruthy();
    // Không còn trải ra ở "Vé khác".
    expect(screen.queryByRole("heading", { name: "Vé khác" })).toBeNull();
    const seat = () =>
      within(screen.getByRole("article", { name: "Vé đang mở" })).getByText("Ghế").nextSibling
        ?.textContent;
    await waitFor(() => expect(seat()).toBe("1"));
    const prev = screen.getByRole("button", { name: "Vé trước" }) as HTMLButtonElement;
    const next = screen.getByRole("button", { name: "Vé sau" }) as HTMLButtonElement;
    expect(prev.disabled).toBe(true);

    await user.click(next);
    expect(group.getAttribute("aria-label")).toBe("Vé 2 trên 2");
    await waitFor(() => expect(seat()).toBe("2"));
    expect(next.disabled).toBe(true);

    await user.click(prev);
    expect(group.getAttribute("aria-label")).toBe("Vé 1 trên 2");
    await user.click(screen.getByRole("button", { name: "Vé 2" }));
    expect(group.getAttribute("aria-label")).toBe("Vé 2 trên 2");
    expect(screen.getByRole("button", { name: "Vé 2" }).getAttribute("aria-current")).toBe("true");

    // Màn cảm ứng: vuốt phải → vé trước; chuột kéo thì không chuyển.
    const viewport = screen
      .getByRole("article", { name: "Vé đang mở" })
      .closest(".overflow-hidden") as HTMLElement;
    const swipe = (pointerType: string, from: number, to: number) => {
      fireEvent.pointerDown(viewport, { pointerId: 1, clientX: from, clientY: 100, pointerType });
      fireEvent.pointerMove(viewport, { pointerId: 1, clientX: to, clientY: 102, pointerType });
      fireEvent.pointerUp(viewport, { pointerId: 1, clientX: to, clientY: 102, pointerType });
    };
    swipe("mouse", 300, 100);
    expect(group.getAttribute("aria-label")).toBe("Vé 2 trên 2");
    swipe("touch", 100, 300);
    expect(group.getAttribute("aria-label")).toBe("Vé 1 trên 2");
  });

  it("vé đang bán lại và vé đã soát nằm ở nhóm riêng, không có mã QR", async () => {
    buySeat();
    buySeat();
    Object.assign(state.tickets[0] ?? {}, { status: "FROZEN" });
    Object.assign(state.tickets[1] ?? {}, { status: "CHECKED_IN" });
    renderApp("/tickets");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Đang bán lại · 1" }));
    expect(screen.getByText("Vé đang bán lại")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Đã qua · 1" }));
    expect(screen.getByText("Vé đã soát")).toBeTruthy();
    expect(screen.queryByRole("img", { name: "Mã QR vé" })).toBeNull();
  });
});
