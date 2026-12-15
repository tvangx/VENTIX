// @vitest-environment jsdom
import { useEffect } from "react";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StadiumViewerProps } from "@/components/seat-map/stadium-viewer";
import { supportsWebgl } from "@/lib/seatmap/stadium";
import { useAuthStore } from "@/lib/http/auth-store";
import { DEMO_USERS, issueAccessToken } from "@/mocks/db";
import { FOOTBALL_EVENT_ID } from "@/mocks/stadium-layout";
import { renderApp, setupAppHarness } from "@/test/app-harness";

// jsdom không có canvas/WebGL: thay hai sơ đồ bằng bản giả, kiểm phần nối giữa sơ đồ và trang.
// Bản thật đã chạy trên Chrome (run report V-3D-seat-map).
vi.mock("@/components/seat-map/seat-map-canvas", () => ({
  SeatMapCanvas: ({ stageLabel }: { stageLabel?: string }) => <div>2D: {stageLabel}</div>,
}));
const viewer = vi.hoisted(() => ({ fails: false }));
vi.mock("@/components/seat-map/stadium-viewer", () => ({
  default: function FakeViewer(props: StadiumViewerProps) {
    const { onReady, onFail, onPress, onSeat, stands, seatRows, seatAt, label } = props;
    const { statuses, selected } = props;
    useEffect(() => (viewer.fails ? onFail() : onReady()), [onFail, onReady]);
    const seats203 = seatRows.get("1:2")?.flat() ?? [];
    const free = seats203.find((seat) => !statuses.has(seat.key));
    const sold = seats203.find((seat) => statuses.get(seat.key) === "sold");
    const stand = stands.get("stand_203");
    return (
      <div role="img" aria-label={label}>
        <button type="button" onClick={() => stand && onPress(stand)}>
          giả lập bấm khán đài 203
        </button>
        <button type="button" value={free?.key} onClick={() => free && onSeat(free.key)}>
          giả lập bấm ghế trống khu 203
        </button>
        <button type="button" onClick={() => sold && onSeat(sold.key)}>
          giả lập bấm ghế đã bán khu 203
        </button>
        <button type="button" onClick={() => onSeat("1:4:0:1")}>
          giả lập bấm ghế A1 khu 205
        </button>
        <span data-testid="seat-at">{seatAt ?? "none"}</span>
        <span data-testid="picked">{[...selected].join(",")}</span>
        <span data-testid="seats-in-3d">{[...seatRows.values()].flat(2).length}</span>
      </div>
    );
  },
}));
vi.mock("@/lib/seatmap/stadium", async (original) => ({
  ...(await original<typeof import("@/lib/seatmap/stadium")>()),
  supportsWebgl: vi.fn(() => true),
}));

setupAppHarness();
beforeEach(() => {
  viewer.fails = false;
  vi.mocked(supportsWebgl).mockReturnValue(true);
});

const open = () => renderApp(`/events/${FOOTBALL_EVENT_ID}/seats`);
/** Khu đang mở trên mô hình: tên ở thanh thông tin; sân 3D không có hàng nút chọn khu. */
const openStand = (name: string) => {
  expect(screen.queryByRole("group", { name: "Khu" })).toBeNull();
  return screen.getByText(name, { selector: "p" });
};

describe("sơ đồ 3D trên trang chọn ghế", () => {
  it("bấm khán đài mở khu, bấm ghế trong 3D giữ đúng ghế đó, không còn sơ đồ 2D", async () => {
    const user = userEvent.setup();
    useAuthStore.getState().setAccessToken(issueAccessToken(DEMO_USERS.user.id));
    open();
    await user.click(await screen.findByRole("button", { name: "giả lập bấm khán đài 203" }));
    expect(openStand("Khu 203")).toBeTruthy();
    expect(screen.queryByText(/^2D:/)).toBeNull();
    expect(screen.getByTestId("seats-in-3d").textContent).toBe("18676");

    await screen.findByText(/còn \d+\/200 ghế/);
    await user.click(screen.getByRole("button", { name: "giả lập bấm ghế đã bán khu 203" }));
    expect(screen.getByText(/Ghế này không còn trống/)).toBeTruthy();
    const free = screen.getByRole("button", { name: "giả lập bấm ghế trống khu 203" });
    const key = free.getAttribute("value");
    await user.click(free);
    await waitFor(() => expect(screen.getByTestId("picked").textContent).toBe(key));
    expect(screen.getByRole("list", { name: "Ghế đã chọn" }).textContent).toContain("Khu 203");
  });

  it("xem từ từng ghế: đổi ở bộ chọn hoặc bấm ghế khác, chưa giữ ghế nào", async () => {
    const user = userEvent.setup();
    open();
    await user.click(await screen.findByRole("button", { name: "giả lập bấm khán đài 203" }));
    // Mở khu: mặc định là ghế giữa khu.
    await user.click(screen.getByRole("button", { name: "Xem từ ghế E11" }));
    const seatAt = screen.getByTestId("seat-at");
    expect(seatAt.textContent).toBe("1:2:4:11");
    expect(screen.getByText(/Tầm nhìn từ ghế E11 · Khu 203/)).toBeTruthy();

    await user.selectOptions(screen.getByLabelText("Hàng"), "J");
    await user.selectOptions(screen.getByLabelText("Ghế số"), "20");
    expect(seatAt.textContent).toBe("1:2:9:20");

    await user.click(screen.getByRole("button", { name: "giả lập bấm ghế A1 khu 205" }));
    expect(screen.getByText(/Tầm nhìn từ ghế A1 · Khu 205/)).toBeTruthy();
    expect(screen.getByTestId("picked").textContent).toBe("");

    await user.click(screen.getByRole("button", { name: "Về chọn ghế" }));
    expect(seatAt.textContent).toBe("none");
    expect(openStand("Khu 205")).toBeTruthy();
  });

  it("ghi nguồn mô hình theo CC BY 4.0", async () => {
    open();
    const source = await screen.findByRole("link", { name: /Camp Nou Stadium/ });
    expect(source.getAttribute("href")).toContain("sketchfab.com/3d-models/camp-nou-stadium");
    expect(source.parentElement?.textContent).toMatch(/farhad\.Guli.*CC BY 4\.0.*đã chỉnh sửa/);
  });

  it("không có WebGL thì chỉ có sơ đồ 2D", async () => {
    vi.mocked(supportsWebgl).mockReturnValue(false);
    open();
    expect(await screen.findByText("2D: Sân cỏ")).toBeTruthy();
    expect(screen.queryByRole("img", { name: /Mô hình 3D/ })).toBeNull();
    expect(screen.queryByRole("link", { name: /Camp Nou Stadium/ })).toBeNull();
  });

  it("mô hình 3D lỗi thì tự chuyển sang 2D và báo", async () => {
    viewer.fails = true;
    open();
    expect(await screen.findByText(/đã chuyển sang sơ đồ 2D/)).toBeTruthy();
    expect(screen.getByText("2D: Sân cỏ")).toBeTruthy();
    expect(screen.queryByRole("img", { name: /Mô hình 3D/ })).toBeNull();
  });
});
