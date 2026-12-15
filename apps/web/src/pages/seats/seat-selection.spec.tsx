// @vitest-environment jsdom
import { forwardRef } from "react";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { API_BASE_URL } from "@/lib/http/client";
import { useAuthStore } from "@/lib/http/auth-store";
import {
  activeHolds,
  DEMO_USERS,
  emitSeatChange,
  issueAccessToken,
  mockConfig,
  seatsOf,
} from "@/mocks/db";
import { mockServer } from "@/mocks/node";
import { problem } from "@/mocks/handlers/typed";
import { renderApp, setupAppHarness } from "@/test/app-harness";

// jsdom không có canvas nên Konva không chạy được: thay canvas bằng bản giả giữ nguyên props.
// Bấm ghế trên canvas thật đã kiểm trên Chrome (run report V-202, mục 5).
vi.mock("@/components/seat-map/seat-map-canvas", () => ({
  SeatMapCanvas: forwardRef<
    unknown,
    {
      label: string;
      selected: ReadonlySet<string>;
      statuses: ReadonlyMap<string, string>;
      onSeatPress: (key: string) => void;
    }
  >(function FakeCanvas({ label, selected, statuses, onSeatPress }, _ref) {
    return (
      <div role="img" aria-label={label}>
        <button type="button" onClick={() => onSeatPress("0:0:1:4")}>
          giả lập bấm ghế B4
        </button>
        <span data-testid="canvas-selected">{[...selected].join(",")}</span>
        <span data-testid="canvas-b4">{statuses.get("0:0:1:4") ?? "free"}</span>
        <span data-testid="canvas-count">{statuses.size}</span>
      </div>
    );
  }),
}));

setupAppHarness();

// Thứ Tư 18/11/2026, 12:00 giờ Việt Nam.
const NOW = new Date("2026-11-18T05:00:00Z");
const SONG_AM = "30000000-0000-4000-8000-000000000001"; // 10.000 ghế, giới hạn 4
const GIO_MUA = "30000000-0000-4000-8000-000000000002"; // vé đứng
const GIAO_HUONG = "30000000-0000-4000-8000-000000000003"; // sắp mở bán
const KICH = "30000000-0000-4000-8000-000000000004"; // đang mở, không hàng chờ

// Mỗi lần chọn ghế bằng bàn phím tốn ~0,5s trong jsdom (getByRole + render lại cả trang);
// chạy song song qua turbo thì vượt mặc định 5s của vitest. Chỉ nới cho hai test nặng.
const KEYBOARD_TEST_TIMEOUT = 15_000;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  mockConfig.queueTickMs = 1;
});
afterEach(() => vi.useRealTimers());

async function openSeats(id: string) {
  const view = renderApp(`/events/${id}/seats`);
  await screen.findByRole("heading", { level: 1 });
  return view;
}

/** Đăng nhập, mở trang và đợi nhận snapshot trạng thái ghế. */
async function openLive(id: string) {
  useAuthStore.getState().setAccessToken(issueAccessToken(DEMO_USERS.user.id));
  const view = await openSeats(id);
  await waitFor(() => expect(text(screen.getByTestId("canvas-count"))).not.toBe("0"));
  return view;
}

const tapMap = () =>
  userEvent.setup().click(screen.getByRole("button", { name: "giả lập bấm ghế B4" }));
/** Bấm trên sơ đồ mở block, khu rồi mới tới ghế. */
const pressB4 = async () => {
  while (!screen.queryByText("Bước 3/3: Chọn ghế")) await tapMap();
  await tapMap();
};
const status = () => text(screen.getByRole("status"));

/** UUID của ghế 0:0:1:4 (block đầu, khu đầu, hàng B, số 4) của sự kiện KICH. */
const seatB4 = async () => {
  await pressB4();
  await waitFor(() => expect(activeHolds(KICH).size).toBe(1));
  const [id] = [...activeHolds(KICH).keys()];
  await waitFor(() => expect(screen.getByRole("timer")).toBeTruthy());
  return id as string;
};

function text(element: HTMLElement | null): string {
  return element?.textContent ?? "";
}

async function openArea(user: ReturnType<typeof userEvent.setup>, zone: string, area: string) {
  const blocks = within(screen.getByRole("group", { name: "Block" }));
  await user.click(blocks.getByRole("button", { name: new RegExp(`^${zone} `) }));
  const areas = within(screen.getByRole("group", { name: "Khu" }));
  await user.click(areas.getByRole("button", { name: area }));
}

async function pickSeat(
  user: ReturnType<typeof userEvent.setup>,
  block: string,
  row: string,
  seat: string,
) {
  const [zone = "", area = ""] = block.split(" · ");
  await openArea(user, zone, area);
  await user.selectOptions(screen.getByLabelText("Hàng"), row);
  await user.selectOptions(screen.getByLabelText("Ghế số"), seat);
  await user.click(screen.getByRole("button", { name: "Chọn ghế này" }));
}

describe("trang chọn ghế", () => {
  it("sơ đồ 10.000 ghế: block, chú thích hạng vé, giới hạn của đợt bán", async () => {
    await openSeats(SONG_AM);
    expect(text(screen.getByRole("heading", { level: 1 }))).toBe("Chọn chỗ ngồi");
    expect(screen.getByRole("img").getAttribute("aria-label")).toContain(
      "Sơ đồ 10.000 ghế, 4 block",
    );
    const zones = within(screen.getByRole("group", { name: "Block" })).getAllByRole("button");
    expect(zones.map(text)).toEqual([
      "Block A · SVIP",
      "Block B · VIP",
      "Block C · Standard",
      "Block D · Economy",
    ]);
    const legend = within(screen.getByRole("list", { name: "Chú thích" })).getAllByRole("listitem");
    expect(legend.map(text)).toEqual([
      "SVIP · 3.500.000đ",
      "VIP · 2.500.000đ",
      "Standard · 1.500.000đ",
      "Economy · 800.000đ",
      "Bạn chọn",
      "Người khác đang giữ",
      "Đã bán",
    ]);
    expect(text(screen.getByRole("region", { name: "Ghế của bạn" }))).toContain("0 / 4 ghế");
  });

  it(
    "chọn bằng bàn phím: danh sách ghế, tạm tính, bỏ chọn",
    async () => {
      await openLive(SONG_AM);
      const user = userEvent.setup();
      await pickSeat(user, "Block A · Khu A1", "A", "1");
      await pickSeat(user, "Block B · Khu B2", "C", "7");

      const list = screen.getByRole("list", { name: "Ghế đã chọn" });
      expect(within(list).getAllByRole("listitem").map(text)).toEqual([
        "A1 SVIP · Block A · Khu A13.500.000đ",
        "C7 VIP · Block B · Khu B22.500.000đ",
      ]);
      expect(text(screen.getByTestId("seat-total"))).toBe("6.000.000đ");
      expect(text(screen.getByRole("region", { name: "Ghế của bạn" }))).toContain("2 / 4 ghế");
      // Canvas nhận đúng tập ghế đang chọn để tô màu.
      expect(text(screen.getByTestId("canvas-selected"))).toBe("0:0:0:1,1:1:2:7");

      await user.click(screen.getByRole("button", { name: "Bỏ ghế A1" }));
      expect(text(screen.getByTestId("seat-total"))).toBe("2.500.000đ");
      expect(text(screen.getByTestId("canvas-selected"))).toBe("1:1:2:7");
    },
    KEYBOARD_TEST_TIMEOUT,
  );

  it("bấm ghế trên sơ đồ: chọn rồi bấm lần nữa để bỏ", async () => {
    await openLive(SONG_AM);
    await pressB4();
    expect(text(screen.getByRole("list", { name: "Ghế đã chọn" }))).toContain(
      "B4 SVIP · Block A · Khu A1",
    );
    await screen.findByRole("link", { name: "Tiếp tục đặt vé" });
    await pressB4();
    expect(screen.queryByRole("list", { name: "Ghế đã chọn" })).toBeNull();
    await waitFor(() => expect(activeHolds(SONG_AM).size).toBe(0));
  });

  it(
    "không vượt giới hạn 4 ghế; chọn lại ghế đã chọn bằng bàn phím thì báo, không bỏ",
    async () => {
      await openLive(SONG_AM);
      const user = userEvent.setup();
      for (const seat of ["1", "2", "3", "4"]) await pickSeat(user, "Block A · Khu A1", "A", seat);
      await pickSeat(user, "Block A · Khu A1", "A", "6");
      expect(text(screen.getByRole("status"))).toBe("Bạn đã chọn đủ số ghế tối đa của đợt mở bán.");
      expect(
        within(screen.getByRole("list", { name: "Ghế đã chọn" })).getAllByRole("listitem"),
      ).toHaveLength(4);

      await pickSeat(user, "Block A · Khu A1", "A", "2");
      expect(text(screen.getByRole("status"))).toBe("Bạn đã chọn ghế này rồi.");
      expect(
        within(screen.getByRole("list", { name: "Ghế đã chọn" })).getAllByRole("listitem"),
      ).toHaveLength(4);
    },
    KEYBOARD_TEST_TIMEOUT,
  );

  it("sự kiện chưa mở bán: xem được sơ đồ nhưng chưa chọn được", async () => {
    await openSeats(GIAO_HUONG);
    expect(text(screen.getByRole("region", { name: "Ghế của bạn" }))).toContain("Chưa mở bán");
    await pressB4();
    expect(
      (screen.getByRole("button", { name: "Chọn ghế này" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(text(screen.getByRole("status"))).toContain("chưa chọn ghế được");
  });

  it("chọn block, rồi khu, rồi mới giữ ghế; xem toàn bộ thì quay về bước 1", async () => {
    await openLive(SONG_AM);
    screen.getByText("Bước 1/3: Chọn block");
    expect(screen.queryByRole("group", { name: "Khu" })).toBeNull();
    await tapMap();
    screen.getByText("Bước 2/3: Chọn khu");
    expect(screen.queryByRole("button", { name: "Chọn ghế này" })).toBeNull();
    await tapMap();
    screen.getByText("Bước 3/3: Chọn ghế");
    expect(activeHolds(SONG_AM).size).toBe(0);
    await tapMap();
    await waitFor(() => expect(activeHolds(SONG_AM).size).toBe(1));
    await userEvent.setup().click(screen.getByRole("button", { name: "Xem toàn bộ sơ đồ" }));
    screen.getByText("Bước 1/3: Chọn block");
    expect(activeHolds(SONG_AM).size).toBe(1);
  });

  it("vé đứng: không cần chọn ghế", async () => {
    await openSeats(GIO_MUA);
    expect(text(screen.getByRole("alert"))).toBe("Sự kiện này bán vé đứng, không cần chọn ghế.");
    expect(screen.getByRole("link", { name: "Về trang sự kiện" }).getAttribute("href")).toBe(
      `/events/${GIO_MUA}`,
    );
  });
});

describe("giữ ghế realtime", () => {
  it("chưa đăng nhập: không giữ ghế, có nút đăng nhập quay lại đúng trang", async () => {
    await openSeats(KICH);
    const login = await screen.findByRole("link", { name: "Đăng nhập để chọn ghế" });
    expect(login.getAttribute("href")).toBe(
      `/login?next=${encodeURIComponent(`/events/${KICH}/seats`)}`,
    );
    await pressB4();
    expect(status()).toBe("Đăng nhập để chọn và giữ ghế.");
    expect(activeHolds(KICH).size).toBe(0);
  });

  it("bấm là giữ ghế trên booking, có đếm ngược; mở lại trang vẫn còn ghế", async () => {
    const view = await openLive(KICH);
    await seatB4();
    expect(text(screen.getByRole("timer"))).toBe("Giữ ghế trong 10:00");
    view.unmount();
    await openLive(KICH);
    await screen.findByRole("button", { name: "Bỏ ghế B4" });
  });

  it("người khác giữ rồi nhả ghế: sơ đồ đổi theo, ghế đang bị giữ không chọn được", async () => {
    await openLive(KICH);
    const id = await seatB4();
    await pressB4();
    await waitFor(() => expect(activeHolds(KICH).size).toBe(0));
    await waitFor(() => expect(text(screen.getByTestId("canvas-b4"))).toBe("free"));

    activeHolds(KICH).set(id, { userId: "other", expiresAt: Date.now() + 60_000 });
    emitSeatChange(KICH, [`H:${id}`]);
    await waitFor(() => expect(text(screen.getByTestId("canvas-b4"))).toBe("held"));
    await pressB4();
    expect(status()).toBe("Ghế này không còn trống, hãy chọn ghế khác.");

    activeHolds(KICH).delete(id);
    emitSeatChange(KICH, [`A:${id}`]);
    await waitFor(() => expect(text(screen.getByTestId("canvas-b4"))).toBe("free"));
  });

  it("hai người bấm cùng lúc: người thua thấy thông báo, ghế không vào danh sách", async () => {
    await openLive(KICH);
    // Người kia đã giữ mọi ghế còn trống nhưng delta chưa tới trình duyệt này.
    for (const seat of seatsOf(KICH)) {
      activeHolds(KICH).set(seat.id, { userId: "other", expiresAt: Date.now() + 60_000 });
    }
    await pressB4();
    await waitFor(() => expect(status()).toBe("Ghế B4 vừa có người khác giữ. Hãy chọn ghế khác."));
    expect(screen.queryByRole("list", { name: "Ghế đã chọn" })).toBeNull();
  });

  it("ghế đang giữ bị thu hồi: bỏ khỏi danh sách và báo cho người dùng", async () => {
    await openLive(KICH);
    const id = await seatB4();
    activeHolds(KICH).delete(id);
    emitSeatChange(KICH, [`A:${id}`]);
    await waitFor(() => expect(status()).toBe("Ghế B4 không còn được giữ cho bạn."));
    expect(screen.queryByRole("list", { name: "Ghế đã chọn" })).toBeNull();
  });

  it("mất luồng realtime: báo đang nối lại rồi tự nhận snapshot mới", async () => {
    mockServer.use(
      http.get(
        `*${API_BASE_URL}/booking/v1/events/:id/seat-stream`,
        () => problem(503, "SEAT_STATUS_UNAVAILABLE", "down"),
        { once: true },
      ),
    );
    useAuthStore.getState().setAccessToken(issueAccessToken(DEMO_USERS.user.id));
    await openSeats(KICH);
    await screen.findByText(/Mất kết nối/);
    await waitFor(() => expect(screen.queryByText(/Mất kết nối/)).toBeNull(), { timeout: 4000 });
    expect(text(screen.getByTestId("canvas-count"))).not.toBe("0");
  });

  it("access token hết hạn: luồng realtime tự làm mới token", async () => {
    useAuthStore.getState().setAccessToken("expired");
    mockServer.use(
      http.post(`*${API_BASE_URL}/identity/v1/auth/refresh`, () =>
        Response.json({ access_token: issueAccessToken(DEMO_USERS.user.id) }),
      ),
    );
    await openSeats(KICH);
    await waitFor(() => expect(text(screen.getByTestId("canvas-count"))).not.toBe("0"));
  });
});

describe("đường vào trang chọn ghế từ trang chi tiết", () => {
  it("nút Chọn ghế và link Xem sơ đồ ghế", async () => {
    const { router } = renderApp(`/events/${KICH}`);
    await screen.findByRole("heading", { level: 1 });
    expect(screen.getByRole("link", { name: "Xem sơ đồ ghế" }).getAttribute("href")).toBe(
      `/events/${KICH}/seats`,
    );
    await userEvent.setup().click(screen.getByRole("link", { name: "Chọn ghế" }));
    await waitFor(() => expect(router.state.location.pathname).toBe(`/events/${KICH}/seats`));
    expect(text(await screen.findByRole("heading", { level: 1, name: /Chọn/ }))).toBe(
      "Chọn chỗ ngồi",
    );
  });
});

it("chưa xác thực số điện thoại: không giữ được ghế, có đường dẫn sang trang xác thực", async () => {
  vi.stubEnv("VITE_PHONE_VERIFICATION", "true");
  try {
    await openLive(KICH);
    const link = await screen.findByRole("link", { name: "Xác thực số điện thoại để chọn ghế" });
    expect(link.getAttribute("href")).toBe(
      `/account?verify=phone&next=${encodeURIComponent(`/events/${KICH}/seats`)}`,
    );
    await pressB4();
    expect(await screen.findByText("Xác thực số điện thoại để chọn và giữ ghế.")).toBeTruthy();
    expect(activeHolds(KICH).size).toBe(0);
  } finally {
    vi.unstubAllEnvs();
  }
});
