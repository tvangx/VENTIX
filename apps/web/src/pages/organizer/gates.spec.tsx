// @vitest-environment jsdom
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, expect, it } from "vitest";
import { DEMO_ORGANIZER_ID, DEMO_USERS, setRefreshSession, state } from "@/mocks/db";
import { renderApp, setupAppHarness } from "@/test/app-harness";

setupAppHarness();
beforeAll(async () => {
  await Promise.all([
    import("@/pages/organizer/organizer-layout"),
    import("@/pages/organizer/gates-page"),
  ]);
});

const EVENT_ID = "33000000-0000-4000-8000-000000000021";
const TIME = "2026-11-20T00:00:00.000Z";

function seed() {
  state.organizer.events.set(EVENT_ID, {
    id: EVENT_ID,
    organizer_id: DEMO_ORGANIZER_ID,
    venue_id: "20000000-0000-4000-8000-000000000001",
    status: "PUBLISHED",
    title: "Đêm Soát Vé",
    description: "",
    banner_key: null,
    banner_url: null,
    thumbnail_url: null,
    start_at: "2027-03-13T13:00:00.000Z",
    end_at: "2027-03-13T16:00:00.000Z",
    version: 0,
    created_at: TIME,
    updated_at: TIME,
  });
  for (const n of [1, 2]) sell(n);
}

function sell(n: number) {
  state.tickets.push({
    id: `60000000-0000-4000-8000-00000000000${n}`,
    user_id: DEMO_USERS.user.id,
    order_id: "61000000-0000-4000-8000-000000000001",
    event_id: EVENT_ID,
    seat_id: null,
    item_type: "TICKET_GA",
    ref_id: "62000000-0000-4000-8000-000000000001",
    unit_price_vnd: "100000",
    status: "ACTIVE",
    secret_version: 1,
  });
}

function open() {
  setRefreshSession(DEMO_USERS.organizer.id);
  return renderApp(`/organizer/gates?event=${EVENT_ID}`);
}

it("tạo cổng, phân công nhân viên, gán vé đã bán rồi gán tiếp vé bán sau", async () => {
  seed();
  const user = userEvent.setup();
  const { queryClient } = open();

  expect(await screen.findByText("2 vé đã bán chưa có cổng nên chưa soát được.")).toBeTruthy();
  expect(screen.getByLabelText("Tên cổng")).toHaveProperty("value", "Cổng chính");
  await user.click(screen.getByRole("button", { name: "Tạo cổng" }));

  const card = await screen.findByRole("region", { name: "Cổng chính" });
  // Chỉ có một nhân viên nên được chọn sẵn.
  await user.click(await within(card).findByRole("button", { name: "Phân công" }));
  const list = await within(card).findByRole("list", { name: "Nhân viên ở Cổng chính" });
  expect(list.textContent).toContain(DEMO_USERS.staff.email);

  await user.click(within(card).getByRole("button", { name: "Gán 2 vé vào Cổng chính" }));
  expect(await screen.findByText("Mọi vé đã bán đều đã có cổng.")).toBeTruthy();
  expect(within(card).getByText("2 vé")).toBeTruthy();

  sell(3);
  await queryClient.invalidateQueries();
  await user.click(await within(card).findByRole("button", { name: "Gán 1 vé vào Cổng chính" }));
  await within(card).findByText("3 vé");

  await user.click(
    within(card).getByRole("button", {
      name: `Rút ${DEMO_USERS.staff.email} khỏi Cổng chính`,
    }),
  );
  await within(card).findByText("Chưa phân công nhân viên.");
});

it("báo lỗi khi trùng tên cổng", async () => {
  seed();
  state.gates.push({
    id: "70000000-0000-4000-8000-000000000001",
    event_id: EVENT_ID,
    name: "Cổng chính",
    staff_user_ids: [],
    ticket_ids: [],
  });
  const user = userEvent.setup();
  open();

  const input = await screen.findByLabelText("Tên cổng");
  await user.type(input, "Cổng chính");
  await user.click(screen.getByRole("button", { name: "Tạo cổng" }));
  await waitFor(() =>
    expect(screen.getByRole("alert").textContent).toContain("Sự kiện đã có cổng tên này"),
  );
});
