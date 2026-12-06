// @vitest-environment jsdom
import { useState } from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";
import { TimeField } from "./form-parts";

afterEach(cleanup);

function Harness({ initial = "" }: { initial?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <TimeField label="Giờ bắt đầu" value={value} onChange={setValue} />
      <output aria-label="Giá trị">{value}</output>
    </>
  );
}

const valueOf = () => screen.getByRole("status", { name: "Giá trị" }).textContent;

it("hiển thị giờ dạng 12 giờ có AM/PM, giá trị trả ra vẫn 24 giờ", () => {
  render(<Harness initial="19:30" />);
  expect((screen.getByLabelText("Giờ bắt đầu") as HTMLInputElement).value).toBe("07:30 PM");
  expect(valueOf()).toBe("19:30");
});

it("gõ được cả 24 giờ lẫn 12 giờ", () => {
  render(<Harness />);
  const input = screen.getByLabelText("Giờ bắt đầu");
  fireEvent.change(input, { target: { value: "7:05 pm" } });
  expect(valueOf()).toBe("19:05");
  fireEvent.change(input, { target: { value: "09:00" } });
  expect(valueOf()).toBe("09:00");
  fireEvent.change(input, { target: { value: "12 am" } });
  expect(valueOf()).toBe("00:00");
});

it("bảng chọn có 3 cột giờ · phút · AM/PM, mỗi cột một hàng dọc", async () => {
  render(<Harness initial="08:00" />);
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Chọn giờ bắt đầu" }));
  const dialog = screen.getByRole("dialog", { name: "Chọn giờ bắt đầu" });
  const hours = within(dialog).getByRole("group", { name: "Giờ" });
  expect(within(hours).getAllByRole("button")).toHaveLength(12);
  await user.click(within(hours).getByRole("button", { name: "10" }));
  await user.click(
    within(within(dialog).getByRole("group", { name: "Phút" })).getByRole("button", { name: "45" }),
  );
  await user.click(
    within(within(dialog).getByRole("group", { name: "Buổi" })).getByRole("button", { name: "PM" }),
  );
  expect(valueOf()).toBe("22:45");
  expect((screen.getByLabelText("Giờ bắt đầu") as HTMLInputElement).value).toBe("10:45 PM");
});
