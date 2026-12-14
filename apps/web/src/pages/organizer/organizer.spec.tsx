// @vitest-environment jsdom
import { forwardRef } from "react";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DEMO_ORGANIZER_ID, DEMO_USERS, setRefreshSession, state } from "@/mocks/db";
import type { MockOrgEvent } from "@/mocks/organizer-store";
import { renderApp, setupAppHarness } from "@/test/app-harness";

// jsdom không có canvas: thay sơ đồ Konva (xem trước ở bước Sơ đồ ghế) bằng bản giả giữ nhãn.
vi.mock("@/components/seat-map/seat-map-canvas", () => ({
  SeatMapCanvas: forwardRef<unknown, { label: string }>(function FakeCanvas({ label }, _ref) {
    return <div role="img" aria-label={label} />;
  }),
}));
vi.mock("@/components/seat-map/placement-editor", () => ({
  PlacementEditor: ({ label }: { label: string }) => <div role="img" aria-label={label} />,
}));

setupAppHarness();

/** Tệp PNG giả đủ byte đầu (magic bytes) để qua bước confirm của event-service. */
function pngFile(size: number): File {
  const bytes = new Uint8Array(size);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
  return new File([bytes], "banner.png", { type: "image/png" });
}

// jsdom không có object URL (xem trước ảnh banner).
const realCreate = URL.createObjectURL;
const realRevoke = URL.revokeObjectURL;
beforeAll(async () => {
  // Các trang ban tổ chức tải lười (wizard kéo theo Konva): lần import nguội trên CI đông máy
  // có thể quá 1s mặc định của findBy*. Nạp sẵn ở đây để route lazy chỉ lấy module đã có.
  await Promise.all([
    import("@/pages/organizer/organizer-layout"),
    import("@/pages/organizer/events-page"),
    import("@/pages/organizer/wizard/wizard-page"),
  ]);

  URL.createObjectURL = () => "blob:banner-preview";
  URL.revokeObjectURL = () => undefined;
});
afterAll(() => {
  URL.createObjectURL = realCreate;
  URL.revokeObjectURL = realRevoke;
});

const VENUE = "20000000-0000-4000-8000-000000000001"; // Nhà thi đấu Ánh Sao, 12.000 chỗ

function seedDraft(over: Partial<MockOrgEvent> = {}): MockOrgEvent {
  const event: MockOrgEvent = {
    id: "33000000-0000-4000-8000-000000000001",
    organizer_id: DEMO_ORGANIZER_ID,
    status: "DRAFT",
    venue_id: VENUE,
    title: "Neon Pulse 2027",
    description: "",
    banner_key: null,
    banner_url: null,
    thumbnail_url: null,
    start_at: "2027-03-13T13:00:00.000Z",
    end_at: "2027-03-13T16:00:00.000Z",
    version: 0,
    created_at: "2026-11-20T00:00:00.000Z",
    updated_at: "2026-11-20T00:00:00.000Z",
    ...over,
  };
  state.organizer.events.set(event.id, event);
  return event;
}

function asOrganizer(path: string) {
  setRefreshSession(DEMO_USERS.organizer.id);
  return renderApp(path);
}

function text(element: HTMLElement | null): string {
  return element?.textContent ?? "";
}

/** Ô datetime-local: jsdom không gõ được từng ký tự nên đặt giá trị trực tiếp. */
function setTime(label: string | RegExp, value: string, scope: HTMLElement = document.body) {
  fireEvent.change(within(scope).getByLabelText(label), { target: { value } });
}

/** Ô ngày giờ gộp một ô (DateTimeField, datetime-local): giá trị "YYYY-MM-DDTHH:mm". */
function setDateTime(label: string, value: string, scope: HTMLElement = document.body) {
  setTime(label, value, scope);
}

async function addClass(
  user: ReturnType<typeof userEvent.setup>,
  name: string,
  kind: "Vé đứng (GA)" | "Có chỗ ngồi",
  price: string,
  capacity: string,
) {
  const row = await screen.findByRole("group", { name: "Hạng vé mới" });
  await user.type(within(row).getByLabelText("Tên hạng"), name);
  await user.selectOptions(within(row).getByLabelText("Loại"), kind);
  await user.type(within(row).getByLabelText("Giá (VND)"), price);
  await user.type(within(row).getByLabelText("Số lượng"), capacity);
  await user.click(within(row).getByRole("button", { name: "Lưu hạng vé" }));
  await screen.findByRole("group", { name: `Hạng ${name}` });
}

describe("hậu trường ban tổ chức", () => {
  it("tài khoản không thuộc ban tổ chức nào thì không vào được", async () => {
    setRefreshSession(DEMO_USERS.user.id);
    renderApp("/organizer/events");
    // Test đầu tiên phải tải cả khu ban tổ chức (tải lười), máy CI chậm cần hơn 1 giây.
    const heading = { level: 1, name: "Chưa là ban tổ chức" };
    expect(await screen.findByRole("heading", heading, { timeout: 4000 })).toBeTruthy();
    // Chưa được duyệt thì không thấy menu hậu trường (Tổng quan, Doanh thu…).
    expect(screen.queryByRole("link", { name: "Tổng quan" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Sự kiện" })).toBeNull();
  });

  it("chưa đăng nhập → sang trang đăng nhập rồi quay lại", async () => {
    const { router } = renderApp("/organizer/events");
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    expect(router.state.location.search).toBe("?next=%2Forganizer%2Fevents");
  });
});

// Các test wizard gõ nhiều ô và chuyển bước bằng userEvent: máy CI chậm vượt 5 giây mặc định (issue #207).
// Chỉ nới timeout của nhóm này; không đổi assertion và không bỏ test nào.
describe("wizard tạo sự kiện", { timeout: 30_000 }, () => {
  it("lịch diễn: nhiều ngày lưu được, không có giờ kết thúc thì lưu 23:59 ngày kết thúc", async () => {
    const user = userEvent.setup();
    asOrganizer("/organizer/events/new");
    await user.type(await screen.findByLabelText("Tên sự kiện"), "Lễ hội 3 ngày");
    const end = () => screen.getByLabelText<HTMLInputElement>("Kết thúc").value;
    setDateTime("Bắt đầu", "2027-04-01T09:00");
    // Cùng ngày: dời ngày bắt đầu thì ngày kết thúc đi theo, giờ giữ nguyên.
    setDateTime("Kết thúc", "2027-04-01T22:00");
    setDateTime("Bắt đầu", "2027-04-02T09:00");
    expect(end()).toBe("2027-04-02T22:00");
    // Tự chọn ngày kết thúc khác: đổi ngày bắt đầu sau đó không ghi đè nữa.
    setDateTime("Kết thúc", "2027-04-03T22:00");
    setDateTime("Bắt đầu", "2027-04-01T09:00");
    expect(end()).toBe("2027-04-03T22:00");
    setDateTime("Kết thúc", "");

    // Thiếu giờ kết thúc → báo ngay tại ô.
    await user.selectOptions(screen.getByLabelText("Địa điểm"), "Nhà thi đấu Ánh Sao");
    await user.click(screen.getByRole("button", { name: "Lưu và tiếp: Hạng vé →" }));
    expect(await screen.findByText(/Chọn đủ ngày và giờ kết thúc/)).toBeTruthy();

    const toggle = screen.getByRole("switch", { name: /Đặt giờ kết thúc/ });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    await user.click(toggle);
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByLabelText("Kết thúc")).toBeNull();
    // Chưa có ngày kết thúc thì lấy ngày bắt đầu; sửa được cho sự kiện nhiều ngày.
    expect(screen.getByLabelText<HTMLInputElement>("Ngày kết thúc").value).toBe("2027-04-01");
    setTime("Ngày kết thúc", "2027-04-03");
    await user.click(screen.getByRole("button", { name: "Lưu và tiếp: Hạng vé →" }));
    await screen.findByRole("heading", { level: 2, name: "Hạng vé" });
    expect([...state.organizer.events.values()][0]).toMatchObject({
      start_at: "2027-04-01T02:00:00.000Z",
      end_at: "2027-04-03T16:59:00.000Z", // 23:59 ngày 03.04 giờ Việt Nam
    });
  });

  it("AI-15: gợi ý mô tả bằng AI là bản nháp, báo rõ khi thiếu tên/địa điểm và chỉ vào ô Mô tả khi bấm dùng", async () => {
    const user = userEvent.setup();
    asOrganizer("/organizer/events/new");
    const suggest = await screen.findByRole("button", { name: "Gợi ý mô tả bằng AI" });
    expect(screen.queryByLabelText(/Thể loại/)).toBeNull();
    expect(screen.queryByText(/dịch vụ AI bên thứ ba/)).toBeNull();
    expect(suggest.getAttribute("aria-disabled")).toBe("true");
    await user.click(suggest);
    expect(screen.getByRole("alert").textContent).toContain(
      "Vui lòng nhập Tên sự kiện và chọn Địa điểm",
    );

    await user.type(screen.getByLabelText("Tên sự kiện"), "Đêm nhạc");
    expect(screen.getByRole("alert").textContent).toContain("Vui lòng chọn Địa điểm");

    await user.selectOptions(screen.getByLabelText("Địa điểm"), "Nhà thi đấu Ánh Sao");
    expect(suggest.getAttribute("aria-disabled")).toBe("false");

    // Chọn mẫu khởi đầu rồi bổ sung ý tưởng tự do như khi prompt AI bình thường.
    const promptInput = screen.getByLabelText(/Yêu cầu gợi ý cho AI/) as HTMLTextAreaElement;
    const upbeatChip = screen.getByRole("button", { name: "Trẻ trung, sôi động" });
    await user.click(upbeatChip);
    expect(upbeatChip.getAttribute("aria-pressed")).toBe("true");
    expect(promptInput.value).toContain("Viết giọng trẻ trung, sôi động");
    await user.type(promptInput, " Có khách mời Hoàng Dũng, mở cửa 19h.");
    await user.click(suggest);

    expect(await screen.findByText("Bản nháp")).toBeTruthy();
    const description = screen.getByLabelText("Mô tả") as HTMLTextAreaElement;
    expect(description.value).toBe("");
    await user.click(screen.getByRole("button", { name: "Dùng bản nháp này" }));
    expect(description.value).toContain("Có khách mời Hoàng Dũng, mở cửa 19h.");
    expect(description.value).toContain("Hẹn gặp bạn tại Nhà thi đấu Ánh Sao");

    // Ô Mô tả đã có chữ: không ghi đè ngầm, organizer chọn thêm vào cuối.
    await user.clear(description);
    await user.type(description, "Mô tả tự viết");
    await user.click(screen.getByRole("button", { name: "Gợi ý mô tả bằng AI" }));
    await user.click(await screen.findByRole("button", { name: "Thêm vào cuối mô tả" }));
    expect(description.value).toMatch(/^Mô tả tự viết\n\n\[mock\] Đêm nhạc/);
    expect(state.organizer.events.size).toBe(0);
  });

  it("lịch diễn: kết thúc trước giờ bắt đầu cùng ngày thì gợi ý chọn hôm sau", async () => {
    const user = userEvent.setup();
    asOrganizer("/organizer/events/new");
    await user.type(await screen.findByLabelText("Tên sự kiện"), "Đêm nhạc");
    setDateTime("Bắt đầu", "2027-04-01T21:00");
    setDateTime("Kết thúc", "2027-04-01T01:00");
    await user.selectOptions(screen.getByLabelText("Địa điểm"), "Nhà thi đấu Ánh Sao");
    await user.click(screen.getByRole("button", { name: "Lưu và tiếp: Hạng vé →" }));
    expect(await screen.findByText(/chọn ngày kết thúc là hôm sau/)).toBeTruthy();
    expect(state.organizer.events.size).toBe(0);
  });

  it("rời trang khi đang nhập dở thì quay lại vẫn còn, lưu xong thì hết nháp", async () => {
    const user = userEvent.setup();
    const { router } = asOrganizer("/organizer/events/new");
    await user.type(await screen.findByLabelText("Tên sự kiện"), "Đêm nhạc dở dang");
    setDateTime("Bắt đầu", "2027-04-01T20:00");
    await act(() => router.navigate("/organizer/events"));
    await waitFor(() => expect(screen.queryByLabelText("Tên sự kiện")).toBeNull());
    await act(() => router.navigate("/organizer/events/new"));

    const title = await screen.findByLabelText<HTMLInputElement>("Tên sự kiện");
    expect(title.value).toBe("Đêm nhạc dở dang");
    expect(screen.getByLabelText<HTMLInputElement>("Bắt đầu").value).toBe("2027-04-01T20:00");
    expect(screen.getByText(/Đã lấy lại nội dung bạn nhập dở/)).toBeTruthy();

    setDateTime("Kết thúc", "2027-04-01T23:00");
    await user.selectOptions(screen.getByLabelText("Địa điểm"), "Nhà thi đấu Ánh Sao");
    await user.click(screen.getByRole("button", { name: "Lưu và tiếp: Hạng vé →" }));
    await screen.findByRole("heading", { level: 2, name: "Hạng vé" });
    expect(Object.keys(window.localStorage).filter((key) => key.includes("draft"))).toEqual([]);
  });

  it("đủ các bước: thông tin → hạng vé → sơ đồ → đợt bán → banner → gửi duyệt", async () => {
    const user = userEvent.setup();
    const { router } = asOrganizer("/organizer/events");
    expect(text(await screen.findByText(/Chưa có sự kiện nào/))).toContain("Tạo sự kiện");
    await user.click(screen.getByRole("link", { name: "+ Tạo sự kiện" }));

    // 1. Thông tin: lỗi tại ô khi thiếu, rồi lưu.
    await user.click(await screen.findByRole("button", { name: "Lưu và tiếp: Hạng vé →" }));
    expect(text(await screen.findByText("Nhập tên sự kiện"))).toBe("Nhập tên sự kiện");
    expect(state.organizer.events.size).toBe(0);
    await user.type(screen.getByLabelText("Tên sự kiện"), "Neon Pulse 2027");
    await user.type(screen.getByLabelText("Mô tả"), "Đêm EDM");
    setDateTime("Bắt đầu", "2027-03-13T20:00");
    setDateTime("Kết thúc", "2027-03-13T23:00");
    await user.selectOptions(screen.getByLabelText("Địa điểm"), "Nhà thi đấu Ánh Sao");
    await user.click(screen.getByRole("button", { name: "Lưu và tiếp: Hạng vé →" }));

    await screen.findByRole("heading", { level: 2, name: "Hạng vé" });
    const [created] = [...state.organizer.events.values()];
    expect(created).toMatchObject({
      title: "Neon Pulse 2027",
      status: "DRAFT",
      venue_id: VENUE,
      start_at: "2027-03-13T13:00:00.000Z", // 20:00 giờ Việt Nam
    });
    expect(router.state.location.pathname).toBe(`/organizer/events/${created?.id}`);
    expect(router.state.location.search).toBe("?step=classes");

    // 2. Hạng vé: một hạng có ghế, một hạng đứng.
    await addClass(user, "VIP", "Có chỗ ngồi", "2.000.000", "60");
    await user.click(screen.getByRole("button", { name: "+ Thêm hạng vé" }));
    await addClass(user, "Standing", "Vé đứng (GA)", "500.000", "100");
    expect(text(screen.getByText(/^Tổng \d/))).toBe("Tổng 160 / 12.000 chỗ");
    const steps = within(screen.getByRole("list", { name: "Các bước" }));
    expect(steps.getAllByRole("button").map(text)).toEqual([
      "1. Thông tinđã xong ✓",
      "2. Hạng véđang thực hiện",
      "3. Sơ đồchưa thiết lập",
      "4. Đợt mở bánchưa thiết lập",
      "5. Bannerchưa thiết lập",
      "6. Gửi duyệtchưa thiết lập",
    ]);
    await user.click(screen.getByRole("button", { name: "Tiếp →" }));

    // 3. Sơ đồ: gợi ý sẵn đúng 60 ghế cho Block A; khu đứng của Standing lấy tên hạng, đổi tên cho
    // rõ vị trí; lưu thành phiên bản 1.
    await screen.findByRole("heading", { level: 2, name: "Sơ đồ" });
    const gaName = screen.getByLabelText(/^Khu đứng của hạng Standing/);
    expect((gaName as HTMLInputElement).value).toBe("Standing");
    await user.clear(gaName);
    await user.type(gaName, "Khu đứng A – sát sân khấu");
    const blockA = screen.getByRole("group", { name: "Block A" });
    expect(text(blockA)).toContain("1 khu · 60 ghế");
    expect(text(screen.getByTestId("seat-totals"))).toBe("Tổng 60 ghế · VIP 60/60");
    expect(screen.getByRole("img").getAttribute("aria-label")).toBe(
      "Xem trước sơ đồ: 60 ghế, 1 block; khu đứng Khu đứng A – sát sân khấu.",
    );
    expect(screen.getByRole("button", { name: "Tiếp →" })).toHaveProperty("disabled", true);
    await user.click(screen.getByRole("button", { name: "Lưu sơ đồ" }));
    expect(text(await screen.findByText("Đã lưu sơ đồ phiên bản 1."))).toBe(
      "Đã lưu sơ đồ phiên bản 1.",
    );
    const [map] = [...state.organizer.seatMaps.values()];
    const standing = [...state.organizer.ticketClasses.values()].find((c) => c.kind === "GA");
    expect(map?.layout).toMatchObject({
      zones: [{ name: "Block A", blocks: [{ name: "A1" }] }],
      ga_areas: [{ name: "Khu đứng A – sát sân khấu", ticket_class_id: standing?.id }],
    });
    await user.click(screen.getByRole("button", { name: "Tiếp →" }));

    // 4. Đợt mở bán: phải kết thúc trước giờ diễn.
    await screen.findByRole("heading", { level: 2, name: "Đợt mở bán" });
    const phase = screen.getByRole("group", { name: "Đợt mới" });
    setDateTime("Mở bán", "2027-03-01T10:00", phase);
    setDateTime("Đóng bán", "2027-03-13T21:00", phase);
    await user.click(within(phase).getByRole("button", { name: "Lưu đợt mới" }));
    expect(text(within(phase).getByText("Đợt bán phải kết thúc trước giờ diễn"))).toBeTruthy();
    setDateTime("Đóng bán", "2027-03-13T19:00", phase);
    await user.click(within(phase).getByRole("button", { name: "Lưu đợt mới" }));
    await screen.findByRole("group", { name: "Đợt 1" });
    expect([...state.organizer.salePhases.values()][0]).toMatchObject({
      starts_at: "2027-03-01T03:00:00.000Z",
      ends_at: "2027-03-13T12:00:00.000Z",
      per_user_limit: 4,
    });
    await user.click(screen.getByRole("button", { name: "Tiếp: Banner →" }));

    // 5. Banner: presign → PUT vào staging → confirm gắn banner_key `public/events/...`.
    await screen.findByRole("heading", { level: 2, name: "Banner" });
    const versionBefore = state.organizer.events.get(created?.id ?? "")?.version ?? -1;
    await user.upload(screen.getByLabelText("Chọn ảnh banner"), pngFile(2048));
    await user.click(screen.getByRole("button", { name: "Tải ảnh lên" }));
    await screen.findByText("Sự kiện đã có banner.");
    const saved = state.organizer.events.get(created?.id ?? "");
    expect(saved?.banner_key).toMatch(
      new RegExp(`^public/events/${created?.id}/[0-9a-f-]{36}\\.webp$`),
    );
    expect(saved?.version).toBe(versionBefore + 1);
    expect(state.organizer.bannerPublic.get(saved?.banner_key ?? "")?.bytes.length).toBe(2048);
    expect(state.organizer.bannerStaging.size).toBe(0);
    await user.click(screen.getByRole("button", { name: "Tiếp: Gửi duyệt →" }));

    // 6. Gửi duyệt → Chờ duyệt, wizard chỉ còn xem.
    await screen.findByRole("heading", { level: 2, name: "Gửi duyệt" });
    await user.click(screen.getByRole("button", { name: "Gửi duyệt" }));
    expect(text(await screen.findByText(/^Đã gửi\./))).toBe("Đã gửi. Trạng thái: Chờ duyệt.");
    expect(state.organizer.events.get(created?.id ?? "")?.status).toBe("PENDING");
    expect(screen.queryByRole("button", { name: "Gửi duyệt" })).toBeNull();
  }, 30_000);

  it("sơ đồ ghế tự do: hàng khác số ghế, khu có hai hạng, khu không đều, tên tự đặt", async () => {
    const event = seedDraft();
    const ticket = (id: string, name: string, capacity: number) => ({
      id,
      event_id: event.id,
      name,
      kind: "SEATED" as const,
      price_vnd: 1_000_000,
      capacity,
      version: 0,
      created_at: event.created_at,
      updated_at: event.created_at,
    });
    const VIP = "31000000-0000-4000-8000-0000000000d1";
    const STD = "31000000-0000-4000-8000-0000000000d2";
    state.organizer.ticketClasses.set(VIP, ticket(VIP, "VIP", 30));
    state.organizer.ticketClasses.set(STD, ticket(STD, "Standard", 20));
    const user = userEvent.setup();
    asOrganizer(`/organizer/events/${event.id}?step=seatmap`);

    // Bản tạo nhanh: Block A (VIP, khu A1: 2 hàng × 15), Block B (Standard, khu B1: 1 hàng × 20).
    const blockA = await screen.findByRole("group", { name: "Block A" });
    const retype = async (el: HTMLElement, value: string) => {
      await user.clear(el);
      await user.type(el, value);
    };
    await retype(within(blockA).getByLabelText("Tên block"), "Tầng trệt");
    const t = () => screen.getByRole("group", { name: "Tầng trệt" });
    await retype(within(t()).getByLabelText("Tên khu"), "T1");
    const t1 = () => screen.getByRole("group", { name: "Khu T1" });

    // Hàng khác số ghế; thêm hàng C thuộc Standard trong cùng khu.
    await retype(within(t1()).getByLabelText("Số ghế hàng A"), "10");
    await retype(within(t1()).getByLabelText("Số ghế hàng B"), "20");
    await user.click(within(t1()).getByRole("button", { name: "+ Thêm hàng vào khu T1" }));
    await retype(within(t1()).getByLabelText("Số ghế hàng C"), "5");
    await user.selectOptions(within(t1()).getByLabelText("Hạng vé hàng C"), "Standard");

    // Khu thứ hai chỉ có một hàng; tên trùng thì báo lỗi.
    await user.click(within(t()).getByRole("button", { name: "+ Thêm khu vào Tầng trệt" }));
    const khu2 = within(t()).getByRole("group", { name: "Khu Tầng trệt1" });
    await retype(within(khu2).getByLabelText("Tên khu"), "T1");
    expect(text(t())).toContain("Trùng tên khu “T1” trong block");
    expect(screen.getByRole("button", { name: "Lưu sơ đồ" })).toHaveProperty("disabled", true);
    const [, second] = within(t()).getAllByRole("group", { name: "Khu T1" });
    if (!second) throw new Error("thiếu khu thứ hai");
    await retype(within(second).getByLabelText("Tên khu"), "T2");
    const t2 = () => screen.getByRole("group", { name: "Khu T2" });
    await user.click(within(t2()).getByRole("button", { name: "Xóa hàng C" }));
    await user.click(within(t2()).getByRole("button", { name: "Xóa hàng B" }));
    await retype(within(t2()).getByLabelText("Số ghế hàng A"), "15");
    await user.selectOptions(within(t2()).getByLabelText("Hạng vé hàng A"), "Standard");

    // Bỏ Block B: Standard giờ nằm ở T1 (5) và T2 (15).
    await user.click(screen.getByRole("button", { name: "Xóa Block B" }));
    expect(text(screen.getByTestId("seat-totals"))).toBe(
      "Tổng 50 ghế · VIP 30/30 · Standard 20/20",
    );
    await user.click(screen.getByRole("button", { name: "Lưu sơ đồ" }));
    await screen.findByText("Đã lưu sơ đồ phiên bản 1.");
    const [map] = [...state.organizer.seatMaps.values()];
    expect(map?.layout).toEqual({
      zones: [
        {
          name: "Tầng trệt",
          blocks: [
            {
              name: "T1",
              rows: [
                { label: "A", seats: 10, ticket_class_id: VIP },
                { label: "B", seats: 20, ticket_class_id: VIP },
                { label: "C", seats: 5, ticket_class_id: STD },
              ],
            },
            { name: "T2", rows: [{ label: "A", seats: 15, ticket_class_id: STD }] },
          ],
        },
      ],
    });
    expect(screen.getByRole("button", { name: "Tiếp →" })).toHaveProperty("disabled", false);
  }, 30_000);

  it("đổi thứ tự block và khu đứng bằng nút ↑↓, lưu đúng thứ tự (= vị trí trên sơ đồ)", async () => {
    const event = seedDraft();
    const ticket = (id: string, name: string, kind: "SEATED" | "GA", capacity: number) => ({
      id,
      event_id: event.id,
      name,
      kind,
      price_vnd: 1_000_000,
      capacity,
      version: 0,
      created_at: event.created_at,
      updated_at: event.created_at,
    });
    const VIP = "31000000-0000-4000-8000-0000000000e1";
    const STD = "31000000-0000-4000-8000-0000000000e2";
    const PIT = "31000000-0000-4000-8000-0000000000e3";
    const FAN = "31000000-0000-4000-8000-0000000000e4";
    state.organizer.ticketClasses.set(VIP, ticket(VIP, "VIP", "SEATED", 30));
    state.organizer.ticketClasses.set(STD, ticket(STD, "Standard", "SEATED", 20));
    state.organizer.ticketClasses.set(PIT, ticket(PIT, "Pit", "GA", 100));
    state.organizer.ticketClasses.set(FAN, ticket(FAN, "Fanzone", "GA", 200));
    const user = userEvent.setup();
    asOrganizer(`/organizer/events/${event.id}?step=seatmap`);

    await screen.findByRole("group", { name: "Block A" });
    // Phần tử đầu không lên được nữa, phần tử cuối không xuống được nữa.
    expect(
      screen.getByRole("button", { name: "Đưa Block A lên trước (gần sân khấu hơn)" }),
    ).toHaveProperty("disabled", true);
    expect(screen.getByRole("button", { name: "Đưa khu đứng Fanzone sang phải" })).toHaveProperty(
      "disabled",
      true,
    );

    await user.click(
      screen.getByRole("button", { name: "Đưa Block B lên trước (gần sân khấu hơn)" }),
    );
    await user.click(screen.getByRole("button", { name: "Đưa khu đứng Fanzone sang trái" }));
    const blocks = screen.getByRole("list", { name: "Các block" });
    expect(
      within(blocks)
        .getAllByLabelText("Tên block")
        .map((el) => (el as HTMLInputElement).value),
    ).toEqual(["Block B", "Block A"]);

    await user.click(screen.getByRole("button", { name: "Lưu sơ đồ" }));
    await screen.findByText("Đã lưu sơ đồ phiên bản 1.");
    const [map] = [...state.organizer.seatMaps.values()];
    const layout = map?.layout as {
      zones: { name: string }[];
      ga_areas: { name: string; ticket_class_id: string }[];
    };
    expect(layout.zones.map((z) => z.name)).toEqual(["Block B", "Block A"]);
    expect(layout.ga_areas).toEqual([
      { name: "Fanzone", ticket_class_id: FAN },
      { name: "Pit", ticket_class_id: PIT },
    ]);
  }, 30_000);

  it("đủ hạng vé và đợt bán nhưng hạng có ghế chưa có sơ đồ → không gửi duyệt được", async () => {
    const event = seedDraft();
    state.organizer.ticketClasses.set("c1", {
      id: "31000000-0000-4000-8000-0000000000c1",
      event_id: event.id,
      name: "VIP",
      kind: "SEATED",
      price_vnd: 1_000_000,
      capacity: 40,
      version: 0,
      created_at: event.created_at,
      updated_at: event.created_at,
    });
    state.organizer.salePhases.set("p1", {
      id: "32000000-0000-4000-8000-0000000000a1",
      event_id: event.id,
      starts_at: "2027-03-01T03:00:00.000Z",
      ends_at: "2027-03-13T12:00:00.000Z",
      queue_enabled: false,
      admit_rate: 200,
      per_user_limit: 4,
      require_kyc: false,
      version: 0,
      created_at: event.created_at,
      updated_at: event.created_at,
    });
    asOrganizer(`/organizer/events/${event.id}?step=review`);
    const checks = await screen.findByRole("list", { name: "Kiểm tra trước khi gửi" });
    expect(within(checks).getAllByRole("listitem").map(text)).toEqual([
      "Xong:Thông tinNeon Pulse 2027 · T7 13.03.2027 · 20:00",
      "Xong:Hạng véVIP 1.000.000đ",
      "Còn thiếu:Sơ đồChưa có sơ đồ đủ ghế khớp hạng véSửa sơ đồ",
      "Xong:Đợt mở bán1 đợt",
      "Không bắt buộc:BannerChưa có banner (không bắt buộc)Sửa banner",
    ]);
    expect(screen.getByRole("button", { name: "Gửi duyệt" })).toHaveProperty("disabled", true);
  });

  it("vé vượt sức chứa địa điểm bị chặn ngay khi nhập, không lưu được", async () => {
    const event = seedDraft();
    const at = event.created_at;
    const ticketClass = (id: string, name: string, capacity: number) => ({
      id,
      event_id: event.id,
      name,
      kind: "GA" as const,
      price_vnd: 500_000,
      capacity,
      version: 0,
      created_at: at,
      updated_at: at,
    });
    // Địa điểm 12.000 chỗ, đã dùng 10.000.
    state.organizer.ticketClasses.set(
      "c1",
      ticketClass("31000000-0000-4000-8000-0000000000c1", "Thường", 10_000),
    );
    asOrganizer(`/organizer/events/${event.id}?step=classes`);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "+ Thêm hạng vé" }));
    const row = await screen.findByRole("group", { name: "Hạng vé mới" });
    await user.type(within(row).getByLabelText("Tên hạng"), "VIP");
    await user.type(within(row).getByLabelText("Giá (VND)"), "1000000");
    await user.type(within(row).getByLabelText("Số lượng"), "2001");
    expect(
      within(row).getByText("Vượt sức chứa địa điểm: hạng này còn tối đa 2.000 chỗ."),
    ).toBeTruthy();
    expect(within(row).getByRole("button", { name: "Lưu hạng vé" })).toHaveProperty(
      "disabled",
      true,
    );
    await user.clear(within(row).getByLabelText("Số lượng"));
    await user.type(within(row).getByLabelText("Số lượng"), "2000");
    await user.click(within(row).getByRole("button", { name: "Lưu hạng vé" }));
    await screen.findByRole("group", { name: "Hạng VIP" });
    expect(screen.getByRole("button", { name: "Tiếp →" })).toHaveProperty("disabled", false);
  });

  it("tổng vé đã vượt sức chứa (dữ liệu cũ): báo lỗi đỏ, khóa bước sau và nút gửi duyệt", async () => {
    const event = seedDraft();
    state.organizer.ticketClasses.set("c1", {
      id: "31000000-0000-4000-8000-0000000000c1",
      event_id: event.id,
      name: "Thường",
      kind: "GA",
      price_vnd: 500_000,
      capacity: 13_000,
      version: 0,
      created_at: event.created_at,
      updated_at: event.created_at,
    });
    const view = asOrganizer(`/organizer/events/${event.id}?step=classes`);
    expect(
      await screen.findByText(
        /Tổng số vé \(13\.000\) vượt sức chứa địa điểm/,
        {},
        { timeout: 4000 },
      ),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Tiếp →" })).toHaveProperty("disabled", true);
    view.unmount();

    asOrganizer(`/organizer/events/${event.id}?step=review`);
    const checks = await screen.findByRole("list", { name: "Kiểm tra trước khi gửi" });
    expect(within(checks).getByText("Tổng số vé vượt sức chứa địa điểm")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Gửi duyệt" })).toHaveProperty("disabled", true);
  });

  it("chỉ có vé đứng: bước Sơ đồ chỉ có khu đứng, lưu layout zones rỗng kèm ga_areas", async () => {
    const event = seedDraft();
    const GA = "31000000-0000-4000-8000-0000000000c1";
    state.organizer.ticketClasses.set(GA, {
      id: GA,
      event_id: event.id,
      name: "Standing",
      kind: "GA",
      price_vnd: 500_000,
      capacity: 100,
      version: 0,
      created_at: event.created_at,
      updated_at: event.created_at,
    });
    const user = userEvent.setup();
    asOrganizer(`/organizer/events/${event.id}?step=classes`);
    const steps = within(await screen.findByRole("list", { name: "Các bước" }));
    expect(text(steps.getByRole("button", { name: /^3\. Sơ đồ/ }))).toBe("3. Sơ đồchưa thiết lập");
    await user.click(steps.getByRole("button", { name: /^3\. Sơ đồ/ }));

    // Không có phần ghế; khu đứng lấy sẵn tên hạng.
    const area = await screen.findByLabelText(/^Khu đứng của hạng Standing · 100 vé/);
    expect(screen.queryByRole("list", { name: "Các block" })?.children.length ?? 0).toBe(0);
    expect(screen.queryByText("Tạo nhanh từ hạng vé")).toBeNull();
    expect(screen.queryByRole("button", { name: "+ Thêm block" })).toBeNull();

    // Tên rỗng thì báo lỗi, không lưu được.
    await user.clear(area);
    expect(text(screen.getByText("Nhập tên khu đứng"))).toBe("Nhập tên khu đứng");
    expect(screen.getByRole("button", { name: "Lưu sơ đồ" })).toHaveProperty("disabled", true);
    expect(screen.queryByRole("img")).toBeNull();
    await user.type(area, "Fanzone – giữa sân");
    // Xem trước: sơ đồ chỉ có khu đứng, không có ghế.
    expect(screen.getByRole("img").getAttribute("aria-label")).toBe(
      "Xem trước sơ đồ: khu đứng Fanzone – giữa sân.",
    );
    await user.click(screen.getByRole("button", { name: "Lưu sơ đồ" }));
    await screen.findByText("Đã lưu sơ đồ phiên bản 1.");
    const [map] = [...state.organizer.seatMaps.values()];
    expect(map?.layout).toEqual({
      zones: [],
      ga_areas: [{ name: "Fanzone – giữa sân", ticket_class_id: GA }],
    });
    expect(screen.getByRole("button", { name: "Tiếp →" })).toHaveProperty("disabled", false);
    await waitFor(() =>
      expect(text(steps.getByRole("button", { name: /^3\. Sơ đồ/ }))).toBe(
        "3. Sơ đồđang thực hiện",
      ),
    );
  });

  describe("sơ đồ đã lưu có vị trí (issue #106)", () => {
    const GA_A = "31000000-0000-4000-8000-0000000000d1";
    const GA_B = "31000000-0000-4000-8000-0000000000d2";

    function seedGa(eventId: string, id: string, name: string) {
      state.organizer.ticketClasses.set(id, {
        id,
        event_id: eventId,
        name,
        kind: "GA",
        price_vnd: 500_000,
        capacity: 100,
        version: 0,
        created_at: "2026-11-20T00:00:00.000Z",
        updated_at: "2026-11-20T00:00:00.000Z",
      });
    }

    function seedMap(eventId: string, layout: Record<string, unknown>) {
      state.organizer.seatMaps.set("34000000-0000-4000-8000-000000000001", {
        id: "34000000-0000-4000-8000-000000000001",
        event_id: eventId,
        layout,
        published_at: null,
        version: 1,
        created_at: "2026-11-20T00:00:00.000Z",
        updated_at: "2026-11-20T00:00:00.000Z",
      });
    }

    // Khóa xếp như jsonb trả về (ngắn trước), khác thứ tự wizard dựng ra.
    const placedLayout = (x: number) => ({
      stage: { x: 100, y: 10, shape: "rect", width: 200, height: 40 },
      zones: [],
      canvas: { width: 400, height: 300 },
      ga_areas: [
        {
          name: "Fanzone",
          position: { x, y: 100, shape: "ellipse", width: 200, height: 120, rotation: 15 },
          ticket_class_id: GA_A,
        },
      ],
    });

    it("mở lại không báo thay đổi; sửa tên rồi lưu vẫn giữ canvas, sân khấu, vị trí", async () => {
      const event = seedDraft();
      seedGa(event.id, GA_A, "Standing");
      seedMap(event.id, placedLayout(100));
      const user = userEvent.setup();
      asOrganizer(`/organizer/events/${event.id}?step=seatmap`);

      await screen.findByText("Đã lưu sơ đồ phiên bản 1.");
      expect(screen.getByTestId("placement-note")).toBeTruthy();
      const area = screen.getByLabelText(/^Khu đứng của hạng Standing/);
      await user.clear(area);
      await user.type(area, "Fanzone giữa");
      await user.click(screen.getByRole("button", { name: "Lưu sơ đồ" }));
      await screen.findByText("Đã lưu sơ đồ phiên bản 2.");
      const saved = [...state.organizer.seatMaps.values()].find((m) => m.version === 2);
      expect(saved?.layout).toEqual({
        ...placedLayout(100),
        ga_areas: [{ ...placedLayout(100).ga_areas[0], name: "Fanzone giữa" }],
      });
    });

    it("khu mới chưa có vị trí: báo lỗi, không lưu được; bỏ vị trí thì lưu được", async () => {
      const event = seedDraft();
      seedGa(event.id, GA_A, "Standing");
      seedGa(event.id, GA_B, "Standing 2");
      seedMap(event.id, placedLayout(100));
      const user = userEvent.setup();
      asOrganizer(`/organizer/events/${event.id}?step=seatmap`);

      expect(text(await screen.findByText(/“Standing 2” chưa có vị trí/))).toContain(
        "Bấm “Đặt vị trí cho khu mới”, hoặc bỏ vị trí để sơ đồ tự xếp lại.",
      );
      expect(screen.getByRole("button", { name: "Lưu sơ đồ" })).toHaveProperty("disabled", true);

      await user.click(screen.getByRole("button", { name: "Bỏ vị trí, tự xếp lại" }));
      expect(screen.queryByTestId("placement-note")).toBeNull();
      expect(screen.queryByText(/chưa có vị trí/)).toBeNull();
      await user.click(screen.getByRole("button", { name: "Lưu sơ đồ" }));
      await screen.findByText("Đã lưu sơ đồ phiên bản 2.");
      const saved = [...state.organizer.seatMaps.values()].find((m) => m.version === 2);
      expect(saved?.layout).toEqual({
        zones: [],
        ga_areas: [
          { name: "Fanzone", ticket_class_id: GA_A },
          { name: "Standing 2", ticket_class_id: GA_B },
        ],
      });
    });

    it("khu mới chưa có vị trí: “Đặt vị trí cho khu mới” đặt thêm, giữ vị trí cũ, lưu được", async () => {
      const event = seedDraft();
      seedGa(event.id, GA_A, "Standing");
      seedGa(event.id, GA_B, "Standing 2");
      seedMap(event.id, placedLayout(100));
      const user = userEvent.setup();
      asOrganizer(`/organizer/events/${event.id}?step=seatmap`);

      await screen.findByText(/“Standing 2” chưa có vị trí/);
      await user.click(screen.getByRole("button", { name: "Đặt vị trí cho khu mới" }));
      expect(screen.queryByText(/chưa có vị trí/)).toBeNull();
      await user.click(screen.getByRole("button", { name: "Lưu sơ đồ" }));
      await screen.findByText("Đã lưu sơ đồ phiên bản 2.");
      const saved = [...state.organizer.seatMaps.values()].find((m) => m.version === 2);
      const layout = saved?.layout as ReturnType<typeof placedLayout> & {
        ga_areas: { position?: { y: number; height: number } }[];
      };
      expect(layout.ga_areas[0]).toEqual(placedLayout(100).ga_areas[0]);
      const added = layout.ga_areas[1]?.position;
      expect(added).toBeDefined();
      expect((added?.y ?? 0) + (added?.height ?? 0)).toBeLessThanOrEqual(layout.canvas.height);
    });

    it("bật kéo thả, đổi hình, sửa số đo, thêm đỉnh rồi lưu", async () => {
      const event = seedDraft();
      seedGa(event.id, GA_A, "Standing");
      const user = userEvent.setup();
      asOrganizer(`/organizer/events/${event.id}?step=seatmap`);

      await user.click(await screen.findByRole("button", { name: "Tự đặt vị trí (kéo thả)" }));
      expect(screen.getByTestId("placement-note")).toBeTruthy();
      expect(
        screen.getByRole("img", {
          name: "Trình kéo thả vị trí: 0 khu ghế, 1 khu đứng, có sân khấu.",
        }),
      ).toBeTruthy();

      await user.selectOptions(
        screen.getByLabelText("Phần đang chọn"),
        screen.getByRole("option", { name: "Khu đứng Standing" }),
      );
      await user.click(screen.getByRole("button", { name: "Chữ nhật" }));
      expect(screen.getByRole("button", { name: "Chữ nhật" }).getAttribute("aria-pressed")).toBe(
        "true",
      );
      const x = screen.getByLabelText("X");
      await user.clear(x);
      await user.type(x, "50{Enter}");
      const rotation = screen.getByLabelText("Xoay (độ)");
      await user.clear(rotation);
      await user.type(rotation, "-30{Enter}");

      await user.click(screen.getByRole("button", { name: "Lưu sơ đồ" }));
      await screen.findByText("Đã lưu sơ đồ phiên bản 1.");
      const first = [...state.organizer.seatMaps.values()].find((m) => m.version === 1);
      const layout = first?.layout as {
        canvas?: unknown;
        stage?: unknown;
        ga_areas: { position: Record<string, unknown> }[];
      };
      expect(layout.canvas).toBeDefined();
      expect(layout.stage).toMatchObject({ shape: "rect" });
      expect(layout.ga_areas[0]?.position).toMatchObject({ shape: "rect", x: 50, rotation: -30 });

      // Đa giác: chữ nhật xoay thành 4 đỉnh, thêm một đỉnh, không kèm x/y/rotation.
      await user.click(screen.getByRole("button", { name: "Đa giác" }));
      expect(screen.getByText("4 đỉnh")).toBeTruthy();
      await user.click(screen.getByRole("button", { name: "Thêm đỉnh" }));
      expect(screen.getByText("5 đỉnh")).toBeTruthy();
      await user.click(screen.getByRole("button", { name: "Lưu sơ đồ" }));
      await screen.findByText("Đã lưu sơ đồ phiên bản 2.");
      const second = [...state.organizer.seatMaps.values()].find((m) => m.version === 2);
      const position = (second?.layout as typeof layout).ga_areas[0]?.position;
      expect(Object.keys(position ?? {})).toEqual(["shape"]);
      expect((position?.shape as { polygon: unknown[] }).polygon).toHaveLength(5);
    }, 30_000);

    it("khu đứng đè lên sân khấu: cảnh báo, dời ra thì hết; tắt được bắt dính lưới", async () => {
      const event = seedDraft();
      seedGa(event.id, GA_A, "Standing");
      const user = userEvent.setup();
      asOrganizer(`/organizer/events/${event.id}?step=seatmap`);

      await user.click(await screen.findByRole("button", { name: "Tự đặt vị trí (kéo thả)" }));
      expect(screen.queryByText(/chồng lên nhau/)).toBeNull();
      await user.selectOptions(
        screen.getByLabelText("Phần đang chọn"),
        screen.getByRole("option", { name: "Khu đứng Standing" }),
      );
      const y = screen.getByLabelText<HTMLInputElement>("Y");
      const before = y.value;
      await user.clear(y);
      await user.type(y, "40{Enter}");
      expect(screen.getByText("Sân khấu và Khu đứng Standing")).toBeTruthy();
      await user.clear(screen.getByLabelText("Y"));
      await user.type(screen.getByLabelText("Y"), `${before}{Enter}`);
      expect(screen.queryByText(/chồng lên nhau/)).toBeNull();

      const grid = screen.getByRole<HTMLInputElement>("checkbox", { name: /Bắt dính lưới/ });
      expect(grid.checked).toBe(true);
      await user.click(grid);
      expect(grid.checked).toBe(false);
    });

    it("hình mẫu chữ U cho khu đứng; ảnh nền sai định dạng thì báo lỗi", async () => {
      const event = seedDraft();
      seedGa(event.id, GA_A, "Standing");
      const user = userEvent.setup();
      asOrganizer(`/organizer/events/${event.id}?step=seatmap`);

      await user.click(await screen.findByRole("button", { name: "Tự đặt vị trí (kéo thả)" }));
      await user.selectOptions(
        screen.getByLabelText("Phần đang chọn"),
        screen.getByRole("option", { name: "Khu đứng Standing" }),
      );
      const presets = screen.getByRole("group", { name: "Hình mẫu" });
      await user.click(within(presets).getByRole("button", { name: "Chữ U" }));
      expect(screen.getByRole("button", { name: "Đa giác" }).getAttribute("aria-pressed")).toBe(
        "true",
      );
      expect(screen.getByText("8 đỉnh")).toBeTruthy();

      const gif = new File([new Uint8Array([71, 73, 70])], "so-do.gif", { type: "image/gif" });
      fireEvent.change(screen.getByLabelText("Chọn ảnh nền"), { target: { files: [gif] } });
      expect(await screen.findByText("Chỉ nhận ảnh PNG, JPEG hoặc WebP.")).toBeTruthy();

      await user.click(screen.getByRole("button", { name: "Lưu sơ đồ" }));
      await screen.findByText("Đã lưu sơ đồ phiên bản 1.");
      const saved = [...state.organizer.seatMaps.values()].find((m) => m.version === 1);
      const position = (saved?.layout as { ga_areas: { position: unknown }[] }).ga_areas[0]
        ?.position as { shape: { polygon: unknown[] } };
      expect(Object.keys(position)).toEqual(["shape"]);
      expect(position.shape.polygon).toHaveLength(8);
    });

    it("dùng lại sơ đồ của sự kiện cùng địa điểm: ghép hạng theo tên, giữ vị trí, lưu được", async () => {
      const SRC_SEATED = "31000000-0000-4000-8000-0000000000e1";
      const DST_SEATED = "31000000-0000-4000-8000-0000000000e2";
      const seated = (id: string, eventId: string) =>
        state.organizer.ticketClasses.set(id, {
          id,
          event_id: eventId,
          name: "VIP",
          kind: "SEATED",
          price_vnd: 900_000,
          capacity: 4,
          version: 0,
          created_at: "2026-11-20T00:00:00.000Z",
          updated_at: "2026-11-20T00:00:00.000Z",
        });
      const source = seedDraft({
        id: "33000000-0000-4000-8000-0000000000e0",
        title: "Neon Pulse 2026",
        status: "ENDED",
      });
      seated(SRC_SEATED, source.id);
      seedGa(source.id, GA_B, "Standing");
      const sourceLayout = {
        canvas: { width: 400, height: 300 },
        stage: { shape: "rect", x: 100, y: 10, width: 200, height: 40 },
        zones: [
          {
            name: "A",
            blocks: [
              {
                name: "A1",
                rows: [{ label: "1", seats: 4, ticket_class_id: SRC_SEATED }],
                position: { shape: "rect", x: 20, y: 200, width: 120, height: 60 },
              },
            ],
          },
        ],
        ga_areas: [
          {
            name: "Fanzone",
            ticket_class_id: GA_B,
            position: { shape: "ellipse", x: 200, y: 100, width: 180, height: 90 },
          },
        ],
      };
      seedMap(source.id, sourceLayout);
      const event = seedDraft();
      seated(DST_SEATED, event.id);
      seedGa(event.id, GA_A, "Standing");
      const user = userEvent.setup();
      asOrganizer(`/organizer/events/${event.id}?step=seatmap`);

      await screen.findByText("Chưa lưu sơ đồ nào.");
      await user.click(screen.getByText("Dùng lại sơ đồ của sự kiện khác"));
      const reuse = screen.getByRole("group", { name: "Dùng lại sơ đồ" });
      await user.selectOptions(
        await within(reuse).findByLabelText("Sự kiện nguồn"),
        within(reuse).getByRole("option", { name: /Neon Pulse 2026/ }),
      );
      expect(
        (await within(reuse).findByLabelText(/Hạng “VIP” \(vé ghế\)/)) as HTMLSelectElement,
      ).toHaveProperty("value", DST_SEATED);
      expect(within(reuse).getByLabelText(/Hạng “Standing” \(vé đứng\)/)).toHaveProperty(
        "value",
        GA_A,
      );
      await user.click(within(reuse).getByRole("button", { name: "Dùng sơ đồ này" }));
      expect(screen.getByTestId("placement-note")).toBeTruthy();

      await user.click(screen.getByRole("button", { name: "Lưu sơ đồ" }));
      await screen.findByText("Đã lưu sơ đồ phiên bản 1.");
      const saved = [...state.organizer.seatMaps.values()].find(
        (m) => m.event_id === event.id && m.version === 1,
      );
      expect(saved?.layout).toEqual({
        ...sourceLayout,
        zones: [
          {
            name: "A",
            blocks: [
              {
                ...sourceLayout.zones[0]?.blocks[0],
                rows: [{ label: "1", seats: 4, ticket_class_id: DST_SEATED }],
              },
            ],
          },
        ],
        ga_areas: [{ ...sourceLayout.ga_areas[0], ticket_class_id: GA_A }],
      });
    });

    it("vị trí ngoài khung sơ đồ: server (mock) trả INVALID_PLACEMENT, báo bằng tiếng Việt", async () => {
      const event = seedDraft();
      seedGa(event.id, GA_A, "Standing");
      // x + width = 500 > canvas 400: chỉ có được khi dữ liệu cũ sai, wizard vẫn gửi nguyên.
      seedMap(event.id, placedLayout(300));
      const user = userEvent.setup();
      asOrganizer(`/organizer/events/${event.id}?step=seatmap`);

      const area = await screen.findByLabelText(/^Khu đứng của hạng Standing/);
      await user.type(area, " 2");
      await user.click(screen.getByRole("button", { name: "Lưu sơ đồ" }));
      expect(text(await screen.findByText(/nằm ngoài khung sơ đồ/))).toBe(
        "Vị trí hoặc hình dạng của sân khấu, khu trên sơ đồ không hợp lệ (sai dạng hoặc nằm ngoài khung sơ đồ).",
      );
      expect([...state.organizer.seatMaps.values()].map((m) => m.version)).toEqual([1]);
    });
  });

  it("chưa có hạng vé: bước Sơ đồ chỉ cách quay lại Hạng vé", async () => {
    const event = seedDraft();
    const user = userEvent.setup();
    asOrganizer(`/organizer/events/${event.id}?step=seatmap`);
    expect(text(await screen.findByText(/chưa có hạng vé/))).toContain("Quay lại bước Hạng vé");
    expect(screen.queryByRole("button", { name: "Lưu sơ đồ" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Sửa hạng vé" }));
    await screen.findByRole("heading", { level: 2, name: "Hạng vé" });
  });

  it("dữ liệu đã đổi ở nơi khác (409) → báo lỗi và tải bản mới", async () => {
    const event = seedDraft();
    const user = userEvent.setup();
    asOrganizer(`/organizer/events/${event.id}`);
    const title = await screen.findByLabelText("Tên sự kiện");
    // Một tab khác vừa đổi tên sự kiện.
    state.organizer.events.set(event.id, { ...event, title: "Tên từ tab khác", version: 1 });
    await user.clear(title);
    await user.type(title, "Tên của tôi");
    await user.click(screen.getByRole("button", { name: "Lưu và tiếp: Hạng vé →" }));
    expect(text(await screen.findByRole("alert"))).toBe(
      "Dữ liệu vừa được thay đổi ở nơi khác. Đã tải bản mới nhất, kiểm tra rồi lưu lại.",
    );
    await waitFor(() =>
      expect((screen.getByLabelText("Tên sự kiện") as HTMLInputElement).value).toBe(
        "Tên từ tab khác",
      ),
    );
    expect(state.organizer.events.get(event.id)?.title).toBe("Tên từ tab khác");
  });

  it("ảnh banner sai loại bị chặn trước khi tải lên", async () => {
    const event = seedDraft();
    const user = userEvent.setup({ applyAccept: false });
    asOrganizer(`/organizer/events/${event.id}?step=banner`);
    const gif = new File([new Uint8Array(10)], "banner.gif", { type: "image/gif" });
    await user.upload(await screen.findByLabelText("Chọn ảnh banner"), gif);
    expect(text(screen.getByText("Chỉ nhận ảnh JPEG, PNG hoặc WebP."))).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Tải ảnh lên" })).toBeNull();
    expect(state.organizer.bannerStaging.size).toBe(0);
  });

  it("ảnh khai là PNG nhưng nội dung không phải PNG: server từ chối, không gắn banner", async () => {
    const event = seedDraft();
    const user = userEvent.setup();
    asOrganizer(`/organizer/events/${event.id}?step=banner`);
    const fake = new File([new Uint8Array(64)], "banner.png", { type: "image/png" });
    await user.upload(await screen.findByLabelText("Chọn ảnh banner"), fake);
    await user.click(screen.getByRole("button", { name: "Tải ảnh lên" }));
    expect(
      text(
        await screen.findByText("Tệp không phải ảnh JPEG, PNG hoặc WebP hợp lệ, hoặc ảnh bị hỏng."),
      ),
    ).toBeTruthy();
    expect(state.organizer.events.get(event.id)?.banner_key).toBeNull();
    expect(state.organizer.bannerStaging.size).toBe(0);
    expect(state.organizer.bannerPublic.size).toBe(0);
  });

  it("sự kiện đã gửi duyệt chỉ xem được", async () => {
    const event = seedDraft({ status: "PENDING" });
    asOrganizer(`/organizer/events/${event.id}`);
    expect(text(await screen.findByText(/chỉ xem/))).toBe(
      "Sự kiện đang ở trạng thái “Chờ duyệt” nên chỉ xem được, không sửa được.",
    );
    // Ô nằm trong <fieldset disabled>: thuộc tính disabled của ô vẫn false, kiểm bằng :disabled.
    expect(screen.getByLabelText("Tên sự kiện").matches(":disabled")).toBe(true);
    expect(screen.queryByRole("button", { name: "Lưu và tiếp: Hạng vé →" })).toBeNull();
  });

  it("danh sách sự kiện hiện trạng thái và mở lại wizard", async () => {
    const event = seedDraft();
    const user = userEvent.setup();
    const { router } = asOrganizer("/organizer/events");
    const list = await screen.findByRole("list", { name: "Danh sách sự kiện" });
    expect(text(within(list).getByRole("listitem"))).toContain("Bản nháp");
    await user.click(within(list).getByRole("link", { name: `Tiếp tục ${event.title}` }));
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/organizer/events/${event.id}`),
    );
  });
});
