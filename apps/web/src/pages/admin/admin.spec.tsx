// @vitest-environment jsdom
import { forwardRef } from "react";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, expect, it, vi } from "vitest";
import { useAuthStore } from "@/lib/http/auth-store";
import { DEMO_ORGANIZER_ID, DEMO_USERS, issueAccessToken, state, type MockOrder } from "@/mocks/db";
import type { MockOrgEvent } from "@/mocks/organizer-store";
import { renderApp, setupAppHarness } from "@/test/app-harness";

vi.mock("@/components/seat-map/seat-map-canvas", () => ({
  SeatMapCanvas: forwardRef(function FakeCanvas() {
    return null;
  }),
}));

setupAppHarness();
beforeAll(async () => {
  await Promise.all([
    import("@/pages/admin/events-page"),
    import("@/pages/admin/organizers-page"),
    import("@/pages/admin/refunds-page"),
    import("@/pages/admin/audit-page"),
    import("@/pages/admin/dlq-page"),
    import("@/pages/organizer/organizer-layout"),
    import("@/pages/organizer/wizard/wizard-page"),
  ]);
});

function open(path: string, who: keyof typeof DEMO_USERS = "admin") {
  useAuthStore.getState().setAccessToken(issueAccessToken(DEMO_USERS[who].id));
  return renderApp(path);
}
const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));

function pendingEvent(): MockOrgEvent {
  const event: MockOrgEvent = {
    id: "33000000-0000-4000-8000-000000000001",
    organizer_id: DEMO_ORGANIZER_ID,
    status: "PENDING",
    venue_id: "20000000-0000-4000-8000-000000000001",
    title: "Neon Pulse 2027",
    description: "",
    banner_key: null,
    banner_url: null,
    thumbnail_url: null,
    start_at: "2027-03-13T13:00:00.000Z",
    end_at: "2027-03-13T16:00:00.000Z",
    version: 1,
    created_at: "2026-11-20T00:00:00.000Z",
    updated_at: "2026-11-20T00:00:00.000Z",
  };
  state.organizer.events.set(event.id, event);
  return event;
}
const statusOf = (id: string) => state.organizer.events.get(id)?.status;

it("không phải Admin thì không vào được", async () => {
  open("/admin/dlq", "user");
  expect(await screen.findByRole("heading", { name: "Bạn không có quyền quản trị" })).toBeTruthy();
});

it("UC-02: gửi hồ sơ kèm giấy phép, Admin duyệt, người gửi thành ban tổ chức", async () => {
  state.applications.clear();
  const applicant = open("/organizer/events", "staff");
  await userEvent.type(await screen.findByLabelText("Tên tổ chức"), "Công ty Ánh Sao");
  await press("Tiếp tục");
  await screen.findByLabelText("Giấy phép kinh doanh");
  applicant.unmount();

  // jsdom không gửi được tệp trong form: đặt sẵn giấy phép như đã tải lên.
  const [id = ""] = state.applications.keys();
  const created_at = "2026-11-20T00:00:00.000Z";
  state.documents.set(id, [{ id: "giay-phep", doc_type: "BUSINESS_LICENSE", created_at }]);
  const waiting = open("/organizer/events", "staff");
  await screen.findByText("Hồ sơ đã gửi, đang chờ duyệt.");
  waiting.unmount();

  const admin = open("/admin/organizers");
  await screen.findByRole("button", { name: "Xem giấy phép" });
  await press("Duyệt");
  // Duyệt xong: báo kết quả, hồ sơ vẫn ở lại với trạng thái mới, không còn nút quyết định.
  await screen.findByText("Đã duyệt ban tổ chức “Công ty Ánh Sao”.");
  expect(screen.getByText("Đã duyệt")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Duyệt" })).toBeNull();
  admin.unmount();

  open("/organizer/events", "staff");
  expect(await screen.findByRole("heading", { name: "Sự kiện của bạn" })).toBeTruthy();
});

it("UC-05: từ chối phải có lý do; duyệt xong ban tổ chức công khai được", async () => {
  const { id } = pendingEvent();
  const admin = open("/admin/events");
  await screen.findByRole("heading", { name: "Neon Pulse 2027" });
  await press("Từ chối");
  expect(statusOf(id)).toBe("PENDING");
  await press("Duyệt");
  // Duyệt xong: sự kiện vẫn ở lại, đổi trạng thái, kèm thông báo.
  await screen.findByText(/Đã duyệt sự kiện “Neon Pulse 2027”/);
  expect(screen.getByRole("heading", { name: "Neon Pulse 2027" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Duyệt" })).toBeNull();
  expect(statusOf(id)).toBe("APPROVED");
  admin.unmount();

  open(`/organizer/events/${id}?step=review`, "organizer");
  await userEvent.click(await screen.findByRole("button", { name: "Công khai sự kiện" }));
  await waitFor(() => expect(statusOf(id)).toBe("PUBLISHED"));
});

it("UC-15: hoàn tiền cả sự kiện phải xác nhận trước", async () => {
  const eventId = "30000000-0000-4000-8000-000000000004";
  const order = { event_id: eventId, status: "CONFIRMED" } as MockOrder;
  state.orders.set("don-1", order);
  open("/admin/refunds");
  // Chọn sự kiện bằng ô tìm kiếm (danh sách có thể rất dài), không phải danh sách thả xuống.
  await userEvent.type(
    await screen.findByRole("combobox", { name: "Tìm sự kiện cần hoàn tiền" }),
    "Chuyến Tàu",
  );
  const options = await screen.findByRole("listbox", { name: "Sự kiện khớp" });
  await userEvent.click(await within(options).findByRole("option", { name: /Chuyến Tàu Đêm/ }));
  expect(screen.getByRole("button", { name: "Bỏ chọn sự kiện" })).toBeTruthy();
  await userEvent.type(screen.getByLabelText("Lý do"), "Hủy diễn");
  await press("Hoàn tiền cả sự kiện");
  // Chưa xác nhận thì chưa có lô (dòng tiến độ "Đã hoàn x/y đơn").
  expect(screen.queryByText(/^Đã hoàn \d+\/\d+ đơn/)).toBeNull();
  await userEvent.click(
    screen.getByRole("checkbox", { name: /Hoàn toàn bộ tiền cho mọi đơn của sự kiện này/ }),
  );
  await press("Hoàn tiền cả sự kiện");
  expect(await screen.findByText("Đã hoàn 1/1 đơn · đang xử lý 0 · lỗi 0")).toBeTruthy();
});

it("UC-15: xem nhật ký và phát lại tin lỗi", async () => {
  const audit = open("/admin/audit");
  const log = await screen.findByRole("list", { name: "Nhật ký" });
  expect(within(log).getByText("ORGANIZER_APPROVED")).toBeTruthy();
  audit.unmount();

  open("/admin/dlq");
  await userEvent.click(await screen.findByRole("button", { name: "Phát lại" }));
  await screen.findByText("Không có tin lỗi nào.");
  expect(state.dlq[0]?.status).toBe("REPLAYED");
});
