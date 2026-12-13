// @vitest-environment jsdom
import { useState } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it } from "vitest";
import { groupThousands, isGroupedInteger, parseIntegerInput } from "@/lib/organizer/forms";
import { MONEY_SEPARATOR_ERROR, MoneyField } from "./form-fields";

afterEach(cleanup);

function Harness() {
  const [value, setValue] = useState("");
  return (
    <>
      <MoneyField label="Giá (VND)" value={value} onChange={setValue} />
      <output aria-label="Giá trị">{value}</output>
    </>
  );
}

it("chèn dấu chấm ngăn nghìn", () => {
  expect(groupThousands("")).toBe("");
  expect(groupThousands("999")).toBe("999");
  expect(groupThousands("1000")).toBe("1.000");
  expect(groupThousands("1500000")).toBe("1.500.000");
});

it("ô tiền hiện dấu chấm ngay khi gõ (chưa Enter), chỉ nhận chữ số, giá trị không có dấu chấm", async () => {
  render(<Harness />);
  const user = userEvent.setup();
  const input = screen.getByLabelText("Giá (VND)") as HTMLInputElement;
  await user.type(input, "1000");
  expect(input.value).toBe("1.000");
  await user.type(input, "5ab");
  expect(input.value).toBe("10.005");
  expect(screen.getByRole("status", { name: "Giá trị" }).textContent).toBe("10005");
});

it("gõ dấu . , hoặc - không bị lọc âm thầm: ô giữ nguyên, báo lỗi, giá trị thô để form từ chối", async () => {
  render(<Harness />);
  const user = userEvent.setup();
  const input = screen.getByLabelText("Giá (VND)") as HTMLInputElement;
  const value = () => screen.getByRole("status", { name: "Giá trị" }).textContent;

  await user.type(input, "1,5");
  expect(input.value).toBe("1,5");
  expect(value()).toBe("1,5");
  expect(screen.getByText(MONEY_SEPARATOR_ERROR)).toBeTruthy();

  // Xóa dấu phẩy thì về lại chế độ thường, hết lỗi.
  await user.clear(input);
  await user.type(input, "15");
  expect(input.value).toBe("15");
  expect(screen.queryByText(MONEY_SEPARATOR_ERROR)).toBeNull();

  await user.clear(input);
  await user.type(input, "1.5");
  expect(value()).toBe("1.5");
  await user.clear(input);
  await user.type(input, "-5");
  expect(value()).toBe("-5");
  expect(screen.getByText(MONEY_SEPARATOR_ERROR)).toBeTruthy();
});

it("chuỗi có dấu chấm đúng nhóm ba (giá trị cũ, dán '1.500.000') vẫn hợp lệ", () => {
  expect(isGroupedInteger("1.500.000")).toBe(true);
  expect(isGroupedInteger("1500000")).toBe(true);
  expect(isGroupedInteger("1.5")).toBe(false);
  expect(isGroupedInteger("1,5")).toBe(false);
  expect(parseIntegerInput("1.5")).toBeNull();
  expect(parseIntegerInput("1.500.000")).toBe(1500000);
});
