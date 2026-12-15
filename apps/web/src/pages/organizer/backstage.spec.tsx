// @vitest-environment jsdom
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it } from "vitest";
import { useAuthStore } from "@/lib/http/auth-store";
import { backgroundPlacement } from "@/lib/organizer/seat-map-image";
import {
  DEMO_ORGANIZER_ID,
  DEMO_USERS,
  issueAccessToken,
  setRefreshSession,
  state,
  type MockOrder,
  type MockPickup,
} from "@/mocks/db";
import { openPickup } from "@/mocks/handlers/merch";
import { seedEvents } from "@/mocks/seed";
import { renderApp, setupAppHarness } from "@/test/app-harness";

setupAppHarness();

// V-510 (#187): combo vé + merch, hủy sự kiện, quản lý địa điểm, vị trí ảnh nền sơ đồ ghế.

beforeAll(async () => {
  await Promise.all([
    import("@/pages/organizer/organizer-layout"),
    import("@/pages/organizer/merch-page"),
    import("@/pages/organizer/events-page"),
    import("@/pages/organizer/venues-page"),
  ]);
});

const TIME = "2026-10-01T00:00:00.000Z";
const META = { version: 0, created_at: TIME, updated_at: TIME };

/** Đưa sự kiện seed (có merch và hạng vé) vào khu ban tổ chức với trạng thái cho trước. */
function seedOrgEvent(title: string, status: "PUBLISHED" | "DRAFT" = "PUBLISHED") {
  const event = seedEvents.find((e) => e.title === title);
  if (!event) throw new Error("Seed thiếu sự kiện");
  const { id, venue_id, start_at, end_at } = event;
  state.organizer.events.set(id, {
    ...META,
    id,
    organizer_id: DEMO_ORGANIZER_ID,
    venue_id,
    title,
    start_at,
    end_at,
    status,
    description: "",
    banner_key: null,
    banner_url: null,
    thumbnail_url: null,
  });
  for (const c of event.ticket_classes) {
    state.organizer.ticketClasses.set(c.id, { ...META, ...c, event_id: id });
  }
  return event;
}

function asOrganizer(path: string) {
  setRefreshSession(DEMO_USERS.organizer.id);
  useAuthStore.getState().setAccessToken(issueAccessToken(DEMO_USERS.organizer.id));
  return renderApp(path);
}

describe("hậu trường ban tổ chức", () => {
  it("combo: kiểm tra form, tạo combo hiện trong danh sách và bán ra ngoài; xóa được", async () => {
    const event = seedOrgEvent("Sóng Âm Live Concert 2026");
    asOrganizer(`/organizer/merch?event=${event.id}`);
    const user = userEvent.setup();
    const panel = await screen.findByRole(
      "region",
      { name: "Combo vé + merch" },
      { timeout: 4000 },
    );
    await user.click(within(panel).getByRole("button", { name: "Combo mới" }));
    const form = await within(panel).findByRole("form", { name: "Combo mới" });
    await user.click(within(form).getByRole("button", { name: "Lưu combo" }));
    expect(within(form).getByText("Đặt tên combo")).toBeTruthy();
    expect(within(form).getByText("Chọn ít nhất một món merch")).toBeTruthy();

    await user.type(within(form).getByLabelText("Tên combo"), "Combo áo + lightstick");
    const classSelect = within(form).getByRole("combobox", { name: /Khi mua hạng vé/ });
    const firstClass = within(classSelect).getAllByRole("option")[1] as HTMLOptionElement;
    await user.selectOptions(classSelect, firstClass.value);
    const item = within(form).getByRole("combobox", { name: "Món 1" });
    await user.selectOptions(
      item,
      (within(item).getAllByRole("option")[1] as HTMLOptionElement).value,
    );
    await user.click(within(form).getByRole("button", { name: "Lưu combo" }));

    const list = await within(panel).findByRole("list", { name: "Các combo" });
    expect(within(list).getByText("Combo áo + lightstick")).toBeTruthy();
    expect(state.merch.combos.some((c) => c.name === "Combo áo + lightstick")).toBe(true);

    await user.click(within(list).getByRole("button", { name: "Xóa combo Combo áo + lightstick" }));
    await waitFor(() =>
      expect(state.merch.combos.some((c) => c.name === "Combo áo + lightstick")).toBe(false),
    );
  }, 20_000);

  it("phát hàng: nhập mã, xem các món, phát một lần; QR vé bị từ chối", async () => {
    const event = seedOrgEvent("Sóng Âm Live Concert 2026");
    const sku = state.merch.skus.find((item) =>
      state.merch.products.some((p) => p.id === item.product_id && p.event_id === event.id),
    );
    openPickup({
      id: crypto.randomUUID(),
      user_id: DEMO_USERS.user.id,
      event_id: event.id,
      merch_items: [{ sku_id: sku?.id ?? "", quantity: 3 }],
    } as MockOrder);
    const pickup = state.pickups[0] as MockPickup;
    asOrganizer(`/organizer/merch?event=${event.id}`);
    const user = userEvent.setup();
    const panel = await screen.findByRole("region", { name: "Phát hàng" }, { timeout: 4000 });
    const enter = async (text: string) => {
      const input = within(panel).getByRole("textbox", { name: /nhập mã/ });
      await user.clear(input);
      await user.click(input);
      await user.paste(text);
      await user.click(within(panel).getByRole("button", { name: "Tìm đơn" }));
    };

    await enter('{"version":1,"ticket_id":"x","token":"123456"}');
    expect(await within(panel).findByText(/Đây là QR vé vào cổng/)).toBeTruthy();

    await enter(pickup.code.toLowerCase());
    await within(panel).findByRole("heading", { name: "Đưa cho khách" });
    expect(within(panel).getByText("3×")).toBeTruthy();
    await user.click(within(panel).getByRole("button", { name: "Đã phát hàng" }));
    expect(await within(panel).findByText(/khách nhận đủ/)).toBeTruthy();
    expect(pickup.status).toBe("PICKED_UP");

    await user.click(within(panel).getByRole("button", { name: "Quét mã khác" }));
    await enter(pickup.qr_payload);
    expect(await within(panel).findByText("Đơn này đã nhận hàng")).toBeTruthy();
    expect(within(panel).queryByRole("button", { name: "Đã phát hàng" })).toBeNull();
  }, 20_000);

  it("hủy sự kiện: phải có lý do và đánh dấu xác nhận", async () => {
    const event = seedOrgEvent("Hòa nhạc Giao hưởng Mùa Xuân");
    asOrganizer("/organizer/events");
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole("button", { name: `Hủy sự kiện ${event.title}` }, { timeout: 4000 }),
    );
    const form = screen.getByRole("form", { name: `Hủy sự kiện ${event.title}` });
    await user.click(within(form).getByRole("button", { name: "Xác nhận hủy sự kiện" }));
    expect(within(form).getByText("Nhập lý do hủy")).toBeTruthy();
    await user.type(within(form).getByLabelText("Lý do hủy"), "Nghệ sĩ hủy lịch");
    await user.click(within(form).getByRole("button", { name: "Xác nhận hủy sự kiện" }));
    expect(within(form).getByText("Đánh dấu xác nhận trước khi hủy")).toBeTruthy();
    expect(within(form).getByText(/mọi đơn đã thanh toán được hoàn tiền/)).toBeTruthy();
    await user.click(within(form).getByRole("checkbox"));
    await user.click(within(form).getByRole("button", { name: "Xác nhận hủy sự kiện" }));
    await waitFor(() => expect(state.organizer.events.get(event.id)?.status).toBe("CANCELLED"));
  });

  it("địa điểm: sửa sức chứa; địa điểm đang có sự kiện thì không xóa được", async () => {
    const event = seedOrgEvent("Hòa nhạc Giao hưởng Mùa Xuân", "DRAFT");
    asOrganizer("/organizer/venues");
    const user = userEvent.setup();
    const list = await screen.findByRole("list", { name: "Các địa điểm" }, { timeout: 4000 });
    const used = state.organizer.venues.get(event.venue_id);
    const card = within(list)
      .getAllByRole("listitem")
      .find((li) => li.textContent?.includes(used?.name ?? "")) as HTMLElement;
    expect(within(card).getByRole("button", { name: "Xóa" })).toHaveProperty("disabled", true);

    await user.click(within(card).getByRole("button", { name: "Sửa" }));
    const capacity = within(card).getByLabelText("Sức chứa");
    await user.clear(capacity);
    await user.type(capacity, "0");
    await user.click(within(card).getByRole("button", { name: "Lưu" }));
    expect(within(card).getByText("Sức chứa là số nguyên lớn hơn 0")).toBeTruthy();
    await user.clear(capacity);
    await user.type(capacity, "640");
    await user.click(within(card).getByRole("button", { name: "Lưu" }));
    await waitFor(() => expect(state.organizer.venues.get(event.venue_id)?.capacity).toBe(640));
  });
});

it("ảnh nền: vị trí thu vừa khung sơ đồ, giữ tỉ lệ, đặt giữa", () => {
  const key = "public/seat-maps/30000000-0000-4000-8000-000000000001/a.webp";
  expect(
    backgroundPlacement(key, { width: 2000, height: 1000 }, { width: 1000, height: 1000 }, 0.5),
  ).toEqual({
    image_key: key,
    x: 0,
    y: 250,
    width: 1000,
    height: 500,
    opacity: 0.5,
  });
});
