// @vitest-environment jsdom
import { forwardRef } from "react";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeAll, expect, it, vi } from "vitest";
import { DEMO_ORGANIZER_ID, DEMO_USERS, setRefreshSession, state, userById } from "@/mocks/db";
import { mockServer } from "@/mocks/node";
import type { MockOrgEvent } from "@/mocks/organizer-store";
import { renderApp, setupAppHarness } from "@/test/app-harness";

vi.mock("@/components/seat-map/seat-map-canvas", () => ({
  SeatMapCanvas: forwardRef<unknown, { label: string }>(function FakeCanvas({ label }, _ref) {
    return <div role="img" aria-label={label} />;
  }),
}));
vi.mock("@/components/seat-map/placement-editor", () => ({
  PlacementEditor: ({ label }: { label: string }) => <div role="img" aria-label={label} />,
}));

setupAppHarness();
beforeAll(async () => {
  await Promise.all([
    import("@/pages/organizer/organizer-layout"),
    import("@/pages/organizer/staff-page"),
    import("@/pages/organizer/wizard/wizard-page"),
    import("@/pages/admin/events-page"),
  ]);
});

const EVENT_ID = "33000000-0000-4000-8000-000000000009";
const VENUE = "20000000-0000-4000-8000-000000000001";
const BANNER_KEY = `public/events/${EVENT_ID}/0b1e5c1a-1f46-4c3e-9c36-6e4d0d1d2f10.webp`;
const BANNER_URL = `http://localhost/assets/${BANNER_KEY}`;

function seedEvent(over: Partial<MockOrgEvent> = {}): MockOrgEvent {
  const event: MockOrgEvent = {
    id: EVENT_ID,
    organizer_id: DEMO_ORGANIZER_ID,
    status: "DRAFT",
    venue_id: VENUE,
    title: "Đêm Banner",
    description: "",
    banner_key: BANNER_KEY,
    banner_url: BANNER_URL,
    thumbnail_url: null,
    start_at: "2027-03-13T13:00:00.000Z",
    end_at: "2027-03-13T16:00:00.000Z",
    version: 2,
    created_at: "2026-11-20T00:00:00.000Z",
    updated_at: "2026-11-20T00:00:00.000Z",
    ...over,
  };
  state.organizer.events.set(event.id, event);
  return event;
}

function openAs(who: keyof typeof DEMO_USERS, path: string) {
  setRefreshSession(DEMO_USERS[who].id);
  return renderApp(path);
}

function problemResponse(status: number, code: string) {
  return HttpResponse.json(
    { type: "about:blank", title: code, status, code },
    { status, headers: { "Content-Type": "application/problem+json" } },
  );
}

// ---------- Banner (#235) ----------

it("wizard hiện banner đã lưu sau khi tải lại trang, gỡ banner thì xóa khỏi sự kiện", async () => {
  seedEvent();
  const user = userEvent.setup();
  openAs("organizer", `/organizer/events/${EVENT_ID}?step=banner`);
  const saved = await screen.findByAltText("Banner hiện tại của sự kiện", {}, { timeout: 4000 });
  expect(saved.getAttribute("src")).toBe(BANNER_URL);
  // Thẻ xem trước bên phải cũng dùng ảnh đã lưu, không còn chữ "Đã có banner".
  expect(screen.getByAltText("Banner đã lưu")).toBeTruthy();
  expect(screen.queryByText("Đã có banner")).toBeNull();

  await user.click(screen.getByRole("button", { name: "Gỡ banner" }));
  await waitFor(() => expect(screen.queryByAltText("Banner hiện tại của sự kiện")).toBeNull());
  const event = state.organizer.events.get(EVENT_ID);
  expect(event?.banner_key).toBeNull();
  expect(event?.banner_url).toBeNull();
  expect(screen.getByText("Sự kiện chưa có banner.")).toBeTruthy();
});

it("gỡ banner: 422 INVALID_BANNER_KEY hiện thông báo rõ", async () => {
  seedEvent();
  mockServer.use(
    http.patch("*/event/v1/organizer/events/:id", () => problemResponse(422, "INVALID_BANNER_KEY")),
  );
  const user = userEvent.setup();
  openAs("organizer", `/organizer/events/${EVENT_ID}?step=banner`);
  await user.click(await screen.findByRole("button", { name: "Gỡ banner" }, { timeout: 4000 }));
  expect(await screen.findByText(/Banner không thuộc sự kiện này/)).toBeTruthy();
});

it("Admin duyệt sự kiện thấy banner của sự kiện", async () => {
  seedEvent({ status: "PENDING", version: 1 });
  openAs("admin", "/admin/events");
  const banner = await screen.findByAltText("Banner sự kiện Đêm Banner", {}, { timeout: 4000 });
  expect(banner.getAttribute("src")).toBe(BANNER_URL);
});

it("Admin duyệt sự kiện chưa có banner thì báo chưa có", async () => {
  seedEvent({ status: "PENDING", version: 1, banner_key: null, banner_url: null });
  openAs("admin", "/admin/events");
  expect(await screen.findByText("Sự kiện chưa có banner.", {}, { timeout: 4000 })).toBeTruthy();
});

// ---------- Nhân viên (#236) ----------

it("nhân viên: thấy danh sách, thêm theo email, gỡ", async () => {
  const user = userEvent.setup();
  openAs("organizer", "/organizer/staff");
  const list = await screen.findByRole("list", { name: "Nhân viên" }, { timeout: 4000 });
  expect(within(list).getByText(DEMO_USERS.staff.email)).toBeTruthy();

  await user.type(screen.getByLabelText("Email của nhân viên"), "khong-phai-email");
  await user.click(screen.getByRole("button", { name: "Thêm nhân viên" }));
  expect(screen.getByText("Nhập email hợp lệ")).toBeTruthy();

  await user.clear(screen.getByLabelText("Email của nhân viên"));
  await user.type(screen.getByLabelText("Email của nhân viên"), DEMO_USERS.google.email);
  await user.click(screen.getByRole("button", { name: "Thêm nhân viên" }));
  await waitFor(() =>
    expect(
      within(screen.getByRole("list", { name: "Nhân viên" })).getByText(DEMO_USERS.google.email),
    ).toBeTruthy(),
  );
  expect(
    userById(DEMO_USERS.google.id)?.memberships.some(
      (m) => m.role === "STAFF" && m.organizer_id === DEMO_ORGANIZER_ID,
    ),
  ).toBe(true);

  await user.click(screen.getByRole("button", { name: `Gỡ ${DEMO_USERS.staff.email}` }));
  await waitFor(() =>
    expect(
      within(screen.getByRole("list", { name: "Nhân viên" })).queryByText(DEMO_USERS.staff.email),
    ).toBeNull(),
  );
});

it("nhân viên: USER_NOT_FOUND, USER_NOT_ACTIVE, STAFF_SCOPE_CONFLICT báo đúng lỗi", async () => {
  const user = userEvent.setup();
  openAs("organizer", "/organizer/staff");
  await screen.findByRole("list", { name: "Nhân viên" }, { timeout: 4000 });
  const email = screen.getByLabelText("Email của nhân viên");
  const add = () => user.click(screen.getByRole("button", { name: "Thêm nhân viên" }));

  await user.type(email, "chua-dang-ky@ventix.test");
  await add();
  expect(await screen.findByText(/Chưa có tài khoản với email này/)).toBeTruthy();

  const locked = userById(DEMO_USERS.google.id);
  if (!locked) throw new Error("thiếu người dùng demo");
  locked.status = "LOCKED";
  await user.clear(email);
  await user.type(email, DEMO_USERS.google.email);
  await add();
  expect(await screen.findByText("Tài khoản này đang bị khóa hoặc không khả dụng.")).toBeTruthy();

  const other = userById(DEMO_USERS.user.id);
  if (!other) throw new Error("thiếu người dùng demo");
  other.memberships.push({ organizer_id: "10000000-0000-4000-8000-00000000ffff", role: "STAFF" });
  await user.clear(email);
  await user.type(email, DEMO_USERS.user.email);
  await add();
  expect(await screen.findByText(/đang là nhân viên của ban tổ chức khác/)).toBeTruthy();
});

it("nhân viên: lỗi tải danh sách hiện thông báo", async () => {
  mockServer.use(
    http.get("*/identity/v1/organizers/:id/staff", () => new HttpResponse(null, { status: 500 })),
  );
  openAs("organizer", "/organizer/staff");
  expect(await screen.findByRole("alert", {}, { timeout: 4000 })).toBeTruthy();
});

// ---------- Hồ sơ organizer của tôi (#236) ----------

it("hồ sơ organizer: dùng GET /me, hồ sơ đã gửi giấy phép hiện trạng thái chờ duyệt, không dùng localStorage", async () => {
  const id = "10000000-0000-4000-8000-00000000aa01";
  state.applications.clear();
  state.applications.set(id, {
    id,
    owner_user_id: DEMO_USERS.user.id,
    company_name: "Công ty Mới",
    tax_code: null,
    status: "PENDING",
    version: 1,
    created_at: "2026-12-01T00:00:00.000Z",
    approved_at: null,
  });
  state.documents.set(id, [
    { id: "giay-phep", doc_type: "BUSINESS_LICENSE", created_at: "2026-12-01T00:00:00.000Z" },
  ]);
  openAs("user", "/organizer/events");
  expect(
    await screen.findByText("Hồ sơ đã gửi, đang chờ duyệt.", {}, { timeout: 4000 }),
  ).toBeTruthy();
  expect(screen.getByText("Tổ chức: Công ty Mới")).toBeTruthy();
  expect(
    Object.keys(localStorage).filter((k) => k.startsWith("ventix:organizer-application")),
  ).toEqual([]);
});

it("hồ sơ organizer: bị từ chối thì cho đăng ký lại", async () => {
  const id = "10000000-0000-4000-8000-00000000aa02";
  state.applications.clear();
  state.applications.set(id, {
    id,
    owner_user_id: DEMO_USERS.user.id,
    company_name: "Công ty Cũ",
    tax_code: null,
    status: "REJECTED",
    version: 2,
    created_at: "2026-12-01T00:00:00.000Z",
    approved_at: null,
  });
  const user = userEvent.setup();
  openAs("user", "/organizer/events");
  expect(await screen.findByText(/Công ty Cũ” đã bị từ chối/, {}, { timeout: 4000 })).toBeTruthy();
  await user.click(screen.getByRole("button", { name: "Đăng ký lại" }));
  expect(await screen.findByLabelText("Tên tổ chức")).toBeTruthy();
});

it("hồ sơ organizer: 409 ORGANIZER_APPLICATION_PENDING báo đã có hồ sơ chờ duyệt", async () => {
  state.applications.clear();
  mockServer.use(
    http.post("*/identity/v1/organizer-applications", () =>
      problemResponse(409, "ORGANIZER_APPLICATION_PENDING"),
    ),
  );
  const user = userEvent.setup();
  openAs("user", "/organizer/events");
  await user.type(await screen.findByLabelText("Tên tổ chức", {}, { timeout: 4000 }), "Công ty X");
  await user.click(screen.getByRole("button", { name: "Tiếp tục" }));
  expect(await screen.findByText(/Bạn đã có hồ sơ đang chờ duyệt/)).toBeTruthy();
});
