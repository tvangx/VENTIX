// @vitest-environment jsdom
import { screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { renderApp, setupAppHarness } from "@/test/app-harness";

setupAppHarness();

it("footer có mục Về VENTIX và liên hệ, không còn link của ban tổ chức", async () => {
  renderApp("/about");
  const footer = await screen.findByRole("contentinfo");
  const about = within(footer).getByRole("navigation", { name: "Về VENTIX" });
  expect(within(about).getByRole("link", { name: "Giới thiệu" }).getAttribute("href")).toBe(
    "/about",
  );
  expect(within(footer).queryByRole("link", { name: "Tạo sự kiện" })).toBeNull();
  expect(within(footer).queryByRole("navigation", { name: "Ban tổ chức" })).toBeNull();
  expect(
    within(within(footer).getByRole("region", { name: "Liên hệ" }))
      .getAllByRole("link")[0]
      ?.getAttribute("href"),
  ).toMatch(/^mailto:/);
});

it("trang Về VENTIX có câu hỏi thường gặp và liên hệ ban quản trị", async () => {
  renderApp("/about");
  await screen.findByRole("heading", { level: 1, name: "Về VENTIX" });
  const faq = screen.getByRole("region", { name: "Câu hỏi thường gặp" });
  expect(within(faq).getByText("Tôi có thể mua merch mà không mua vé không?")).toBeTruthy();
  const contact = screen.getByRole("region", { name: "Liên hệ ban quản trị" });
  expect(within(contact).getByRole("link", { name: "Gửi email cho chúng tôi" })).toBeTruthy();
});
