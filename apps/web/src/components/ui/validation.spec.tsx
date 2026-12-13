// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { Field } from "./field";
import { CheckField, SelectField, TextField } from "./form-fields";
import { PagedList } from "./paged-list";

afterEach(cleanup);

it("ô bắt buộc để trống: chữ đỏ dưới ô thay bong bóng của trình duyệt, sửa xong thì hết", async () => {
  const onSubmit = vi.fn((event: { preventDefault: () => void }) => event.preventDefault());
  render(
    <form onSubmit={onSubmit}>
      <TextField label="Tên" required />
      <Field label="Email" type="email" required />
      <SelectField label="Hạng" required defaultValue="">
        <option value="">Chọn</option>
        <option value="a">A</option>
      </SelectField>
      <CheckField label="Đồng ý" required />
      <button type="submit">Gửi</button>
    </form>,
  );
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Gửi" }));
  expect(onSubmit).not.toHaveBeenCalled();
  const name = screen.getByLabelText("Tên");
  expect(document.activeElement).toBe(name);
  expect(name.getAttribute("aria-invalid")).toBe("true");
  expect(screen.getAllByText("Không được để trống.")).toHaveLength(2);
  expect(screen.getByText("Chọn một mục.")).toBeTruthy();
  expect(screen.getByText("Đánh dấu ô này để tiếp tục.")).toBeTruthy();

  await user.type(name, "Vé");
  expect(name.getAttribute("aria-invalid")).toBeNull();
  await user.type(screen.getByLabelText("Email"), "abc");
  expect(screen.getByText("Email chưa đúng định dạng.")).toBeTruthy();
  await user.type(screen.getByLabelText("Email"), "@ventix.test");
  await user.selectOptions(screen.getByLabelText("Hạng"), "a");
  await user.click(screen.getByLabelText("Đồng ý"));
  await user.click(screen.getByRole("button", { name: "Gửi" }));
  expect(onSubmit).toHaveBeenCalledTimes(1);
});

it("lỗi do form tự kiểm tra được ưu tiên hơn lỗi của trình duyệt", () => {
  render(<TextField label="Tên" required error="Tên đã dùng" />);
  fireEvent.invalid(screen.getByLabelText("Tên"));
  expect(screen.getByText("Tên đã dùng")).toBeTruthy();
  expect(screen.queryByText("Không được để trống.")).toBeNull();
});

it("PagedList: cắt trang, đổi số dòng hoặc bộ lọc về trang 1, danh sách ngắn thì không có thanh", async () => {
  const list = (count: number, resetKey = "") => (
    <PagedList
      items={Array.from({ length: count }, (_, i) => i + 1)}
      label="thử"
      resetKey={resetKey}
    >
      {(visible) => <p data-testid="rows">{visible.join(",")}</p>}
    </PagedList>
  );
  const rows = () => screen.getByTestId("rows").textContent;
  const user = userEvent.setup();
  const view = render(list(25));
  expect(rows()).toBe("1,2,3,4,5,6,7,8,9,10");
  await user.click(screen.getByRole("button", { name: "Trang 3" }));
  expect(rows()).toBe("21,22,23,24,25");
  // Xóa bớt tới khi trang 3 không còn dòng nào: lùi về trang 2.
  view.rerender(list(20));
  expect(rows()).toBe("11,12,13,14,15,16,17,18,19,20");
  view.rerender(list(20, "lọc"));
  expect(rows()).toBe("1,2,3,4,5,6,7,8,9,10");
  await user.selectOptions(screen.getByRole("combobox"), "20");
  expect(rows()?.split(",")).toHaveLength(20);
  view.rerender(list(10, "lọc"));
  expect(screen.queryByRole("navigation")).toBeNull();
});
