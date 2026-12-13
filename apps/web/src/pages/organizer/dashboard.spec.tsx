// @vitest-environment jsdom
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { formatVnd } from "@/lib/catalog/format";
import { DEMO_USERS, seatsOf, setRefreshSession, state } from "@/mocks/db";
import { mockServer } from "@/mocks/node";
import { seedEvents } from "@/mocks/seed";
import { renderApp, setupAppHarness } from "@/test/app-harness";

setupAppHarness();

const TIME = "2026-11-20T00:00:00.000Z";
const META = { version: 0, created_at: TIME, updated_at: TIME };

/** Đưa một sự kiện seed (có ghế và merch) vào khu ban tổ chức của mock. */
function seedPublished() {
  const event = seedEvents.find((e) => e.title === "Hòa nhạc Giao hưởng Mùa Xuân");
  const ticketClass = event?.ticket_classes[0];
  if (!event || !ticketClass) throw new Error("Seed thiếu sự kiện");
  const { id, organizer_id, venue_id, title, start_at, end_at } = event;
  state.organizer.events.set(id, {
    ...META,
    id,
    organizer_id,
    venue_id,
    title,
    start_at,
    end_at,
    status: "PUBLISHED",
    description: "",
    banner_key: null,
    banner_url: null,
    thumbnail_url: null,
  });
  for (const c of event.ticket_classes) {
    state.organizer.ticketClasses.set(c.id, { ...META, ...c, event_id: id });
  }
  return { event, ticketClass };
}

/** Đặt số ghế đã bán, tính từ ghế đầu của hạng đầu tiên. */
function sellSeats(eventId: string, count: number) {
  const seats = seatsOf(eventId).slice(0, count);
  state.sold.set(eventId, new Set(seats.map((seat) => seat.id)));
}

const classRow = async (name: string) => {
  const list = await screen.findByRole("list", { name: "Vé theo hạng" }, { timeout: 4000 });
  return within(list).getByText(name).closest("li") as HTMLElement;
};

describe("tổng quan của ban tổ chức", () => {
  it("chưa có sự kiện công khai", async () => {
    setRefreshSession(DEMO_USERS.organizer.id);
    renderApp("/organizer/dashboard");
    expect(
      await screen.findByText("Chưa có sự kiện nào được công khai.", {}, { timeout: 4000 }),
    ).toBeTruthy();
  });

  it("số liệu tự cập nhật khi có đơn mới; mất kết nối thì giữ số cũ và báo lỗi", async () => {
    const { event, ticketClass } = seedPublished();
    sellSeats(event.id, 2);
    setRefreshSession(DEMO_USERS.organizer.id);
    renderApp("/organizer/dashboard");

    const row = async () => (await classRow(ticketClass.name)).textContent;
    const revenue = () => screen.getByText("Doanh thu đã thanh toán").parentElement?.textContent;
    expect(await row()).toContain(`2 / ${ticketClass.capacity}`);
    expect(revenue()).toContain(formatVnd(2 * ticketClass.price_vnd));
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(event.title);
    expect(await screen.findByRole("list", { name: "Merch còn lại" })).toBeTruthy();
    // V-508: tiến độ check-in, doanh thu theo ngày và đơn gần đây ngay trên trang tổng quan.
    expect(await screen.findByRole("img", { name: /^Đã check-in \d+%$/ })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Doanh thu theo ngày" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Đơn gần đây" })).toBeTruthy();

    sellSeats(event.id, 5);
    await waitFor(async () => expect(await row()).toContain(`5 / ${ticketClass.capacity}`), {
      timeout: 5000,
    });
    expect(revenue()).toContain(formatVnd(5 * ticketClass.price_vnd));

    mockServer.use(http.get("*/finance/v1/organizer/events/:id/stats", () => HttpResponse.error()));
    await screen.findByText(/^Lỗi: mất kết nối, số liệu lúc/, {}, { timeout: 8000 });
    expect(await row()).toContain(`5 / ${ticketClass.capacity}`);
  }, 20_000);

  it("trang Doanh thu: chưa có sự kiện công khai thì doanh thu bằng 0 và gợi ý tạo sự kiện", async () => {
    setRefreshSession(DEMO_USERS.organizer.id);
    renderApp("/organizer/revenue");
    expect(
      await screen.findByRole("heading", { level: 1, name: "Doanh thu" }, { timeout: 4000 }),
    ).toBeTruthy();
    const tiles = screen.getByRole("list", { name: "Tổng doanh thu" });
    expect(within(tiles).getByText("Tổng doanh thu").parentElement?.textContent).toContain(
      formatVnd(0),
    );
    expect(screen.getByRole("link", { name: "Tạo sự kiện" }).getAttribute("href")).toBe(
      "/organizer/events/new",
    );
  });

  it("trang Doanh thu: tổng các sự kiện, doanh thu theo ngày và đơn gần đây", async () => {
    const { event, ticketClass } = seedPublished();
    sellSeats(event.id, 3);
    setRefreshSession(DEMO_USERS.organizer.id);
    renderApp("/organizer/revenue");
    const byEvent = await screen.findByRole(
      "list",
      { name: "Doanh thu theo sự kiện" },
      { timeout: 4000 },
    );
    expect(await within(byEvent).findByText(event.title)).toBeTruthy();
    await waitFor(() =>
      expect(
        within(screen.getByRole("list", { name: "Tổng doanh thu" })).getByText("Tổng doanh thu")
          .parentElement?.textContent,
      ).toContain(formatVnd(3 * ticketClass.price_vnd)),
    );
    expect(screen.getByRole("heading", { level: 2, name: event.title })).toBeTruthy();
    expect(await screen.findByText("Doanh thu theo ngày")).toBeTruthy();
    expect(await screen.findByText("Chưa có đơn nào được thanh toán.")).toBeTruthy();
  });

  it("trang Doanh thu: lọc theo ngày, tháng, quý, năm", async () => {
    const { event } = seedPublished();
    setRefreshSession(DEMO_USERS.organizer.id);
    // Một đơn trong năm nay, một đơn năm ngoái.
    const year = new Date(Date.now() + 7 * 3_600_000).getUTCFullYear();
    const today = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
    mockServer.use(
      http.get("*/v1/organizer/events/:id/daily-sales", () =>
        HttpResponse.json({
          event_id: event.id,
          time_zone: "Asia/Ho_Chi_Minh",
          days: [
            { date: `${year - 1}-02-10`, sold: 4, revenue_vnd: "4000000" },
            { date: today, sold: 1, revenue_vnd: "700000" },
          ],
        }),
      ),
    );
    const user = userEvent.setup();
    renderApp("/organizer/revenue");
    const filter = within(
      await screen.findByRole("group", { name: "Lọc theo thời gian" }, { timeout: 4000 }),
    );
    const tiles = () => screen.getByRole("list", { name: "Tổng doanh thu" }).textContent;

    for (const unit of ["Ngày", "Tháng", "Quý", "Năm"]) {
      await user.click(filter.getByRole("button", { name: unit }));
      await waitFor(() => expect(tiles()).toContain(formatVnd(700_000)));
    }
    expect(screen.getByText("Doanh thu theo tháng")).toBeTruthy();
    expect(tiles()).not.toContain("Từ merch");

    await user.selectOptions(filter.getByLabelText("Chọn năm"), String(year - 1));
    await waitFor(() => expect(tiles()).toContain(formatVnd(4_000_000)));

    await user.click(filter.getByRole("button", { name: "Tất cả" }));
    await waitFor(() => expect(tiles()).toContain("Từ merch"));
  }, 15_000);

  it("AI-15: tóm tắt bán vé bằng AI kèm số liệu gốc để đối chiếu", async () => {
    const { event, ticketClass } = seedPublished();
    sellSeats(event.id, 3);
    setRefreshSession(DEMO_USERS.organizer.id);
    renderApp("/organizer/revenue");
    const panel = await screen.findByRole("region", { name: "Tóm tắt bằng AI" }, { timeout: 4000 });
    within(panel).getByRole("button", { name: "Tạo tóm tắt" }).click();

    expect(await within(panel).findByText(/đã bán 3 vé/)).toBeTruthy();
    expect(within(panel).getByText("Doanh thu gộp").parentElement?.textContent).toContain(
      `${(3 * ticketClass.price_vnd).toLocaleString("vi-VN")} VND`,
    );
  });
});
