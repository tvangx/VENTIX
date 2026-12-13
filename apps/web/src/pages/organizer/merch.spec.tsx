// @vitest-environment jsdom
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { DEMO_USERS, setRefreshSession, state } from "@/mocks/db";
import { seedEvents } from "@/mocks/seed";
import { renderApp, setupAppHarness } from "@/test/app-harness";

setupAppHarness();

const POSTER = "Poster ký tặng bản giới hạn";
const TIME = "2026-11-20T00:00:00.000Z";

/** Sự kiện đầu của seed có 3 sản phẩm; đưa vào khu ban tổ chức của mock. */
beforeEach(() => {
  const event = seedEvents[0];
  if (!event) throw new Error("Seed thiếu sự kiện");
  const { id, organizer_id, venue_id, title, start_at, end_at } = event;
  state.organizer.events.set(id, {
    ...{ id, organizer_id, venue_id, title, start_at, end_at },
    ...{
      status: "PUBLISHED",
      description: "",
      banner_key: null,
      banner_url: null,
      thumbnail_url: null,
    },
    ...{ version: 0, created_at: TIME, updated_at: TIME },
  });
  setRefreshSession(DEMO_USERS.organizer.id);
});

function poster() {
  const product = state.merch.products.find((p) => p.name === POSTER);
  const sku = state.merch.skus.find((s) => s.product_id === product?.id);
  if (!product || !sku) throw new Error("Seed thiếu poster");
  return { product, sku };
}

const card = (name: string) => screen.findByRole("region", { name }, { timeout: 4000 });

/** Mở phần đang đóng (nút có aria-expanded) trong vùng. */
async function open(scope: HTMLElement, name: string) {
  await userEvent.click(
    within(scope).getAllByRole("button", { name, expanded: false })[0] as HTMLElement,
  );
}

async function fill(scope: HTMLElement, label: string, value: string) {
  const input = within(scope).getByLabelText(label);
  await userEvent.clear(input);
  await userEvent.type(input, value);
}

describe("merch và kho", () => {
  it("cảnh báo khi còn bằng hoặc dưới ngưỡng, nhập thêm thì hết cảnh báo", async () => {
    const { sku } = poster();
    Object.assign(sku, { on_hand: 3, available: 3, low_stock_threshold: 3 });
    renderApp("/organizer/merch");

    const region = await card(POSTER);
    expect(within(region).getByText("Sắp hết hàng")).toBeTruthy();
    await open(region, "Nhập kho, sửa giá");
    expect(screen.getByText(/Poster ký tặng bản giới hạn \(còn 3\)/)).toBeTruthy();

    await fill(region, "Thêm vào kho", "-5");
    await userEvent.click(within(region).getByRole("button", { name: "Cập nhật kho" }));
    expect((await within(region).findByRole("alert")).textContent).toContain("Không bớt được");

    await fill(region, "Thêm vào kho", "20");
    await userEvent.click(within(region).getByRole("button", { name: "Cập nhật kho" }));
    await waitFor(() => expect(within(region).queryByText("Sắp hết hàng")).toBeNull());
    expect(sku.on_hand).toBe(23);
  });

  it("sửa giá trùng lúc người khác sửa: báo lỗi và nạp lại số mới", async () => {
    const { sku } = poster();
    renderApp("/organizer/merch");
    const region = await card(POSTER);
    await open(region, "Nhập kho, sửa giá");
    const row = within(region).getByRole("button", { name: "Lưu giá và ngưỡng" })
      .parentElement as HTMLElement;
    Object.assign(sku, { price_vnd: 111000, version: 1 });

    await fill(row, "Giá (VND)", "222000");
    await userEvent.click(within(region).getByRole("button", { name: "Lưu giá và ngưỡng" }));
    expect((await within(region).findByRole("alert")).textContent).toContain("thay đổi ở nơi khác");
    expect((await within(region).findAllByText(/111\.000đ/)).length).toBeGreaterThan(0);

    const fresh = within(region).getByRole("button", { name: "Lưu giá và ngưỡng" })
      .parentElement as HTMLElement;
    await fill(fresh, "Giá (VND)", "222000");
    await userEvent.click(within(region).getByRole("button", { name: "Lưu giá và ngưỡng" }));
    expect((await within(region).findAllByText(/222\.000đ/)).length).toBeGreaterThan(0);
  });

  it("thêm sản phẩm, thêm phân loại rồi ngừng bán", async () => {
    renderApp("/organizer/merch");
    await card(POSTER);
    await userEvent.click(screen.getByRole("button", { name: "Sản phẩm mới" }));
    const form = await screen.findByRole("region", { name: "Sản phẩm mới" });
    await waitFor(() => within(form).getByLabelText("Tên sản phẩm"));
    await fill(form, "Tên sản phẩm", "Mũ lưỡi trai");
    await userEvent.click(within(form).getByRole("button", { name: "Tạo sản phẩm" }));
    // Lỗi là chữ đỏ ngay dưới từng ô, nối với ô bằng aria-describedby.
    const error = (await within(form).findByText(/Nhập giá/)).closest("p");
    const price = within(form).getByLabelText("Giá phân loại 1");
    expect(price.getAttribute("aria-describedby")).toBe(error?.id);
    expect(within(form).getByText("Nhập số nguyên không âm.")).toBeTruthy();
    await fill(form, "Giá phân loại 1", "90000");
    await fill(form, "Số lượng phân loại 1", "30");
    await userEvent.click(within(form).getByRole("button", { name: "Tạo sản phẩm" }));

    const region = await card("Mũ lưỡi trai");
    expect(await within(region).findByText("Một loại")).toBeTruthy();
    expect(within(region).getByText(/còn 30 sản phẩm/)).toBeTruthy();
    await open(region, "Thêm phân loại");
    const submit = within(region)
      .getAllByRole("button", { name: "Thêm phân loại" })
      .find((b) => b.getAttribute("type") === "submit");
    const add = submit?.parentElement as HTMLElement;
    await fill(add, "Phân loại", "Đen");
    await fill(add, "Số lượng trong kho", "50");
    await fill(add, "Giá (VND)", "150000");
    await userEvent.click(submit as HTMLElement);
    expect((await within(region).findByText("Đen")).parentElement?.textContent).toBe(
      "Đen · 150.000đ",
    );

    await open(region, "Sửa sản phẩm");
    await userEvent.selectOptions(within(region).getByLabelText("Trạng thái"), "Ngừng bán");
    await userEvent.click(within(region).getByRole("button", { name: "Lưu sản phẩm" }));
    await within(region).findByRole("heading", { name: "Mũ lưỡi trai (ngừng bán)" });
  });
});
