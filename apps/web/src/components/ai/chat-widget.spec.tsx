// @vitest-environment jsdom
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http } from "msw";
import { expect, it } from "vitest";
import { AI_PREFIX } from "@/lib/ai/client";
import { API_BASE_URL } from "@/lib/http/client";
import { problem } from "@/mocks/handlers/typed";
import { mockServer } from "@/mocks/node";
import { renderApp, setupAppHarness } from "@/test/app-harness";

// AI-09: khung chat trợ lý (UC-16). Câu trả lời đến từ mock ai-service (FAQ seed), không gọi LLM.

setupAppHarness();

async function openChat(user: ReturnType<typeof userEvent.setup>) {
  renderApp("/about");
  await user.click(await screen.findByRole("button", { name: "Hỏi trợ lý" }));
  return screen.getByRole("dialog", { name: "Trợ lý VENTIX" });
}

async function ask(user: ReturnType<typeof userEvent.setup>, question: string) {
  await user.type(screen.getByRole("textbox", { name: "Câu hỏi cho trợ lý" }), question);
  await user.click(screen.getByRole("button", { name: "Gửi" }));
}

it("phải đồng ý thông báo bên thứ ba trước khi hỏi; câu trả lời có trích nguồn", async () => {
  const user = userEvent.setup();
  const dialog = await openChat(user);
  expect(within(dialog).getByText(/dịch vụ AI bên thứ ba/)).toBeTruthy();
  expect(within(dialog).getByText(/Đừng nhập CCCD, số điện thoại, email/)).toBeTruthy();
  expect(within(dialog).queryByRole("textbox")).toBeNull();

  await user.click(within(dialog).getByRole("button", { name: /từ 18 tuổi/ }));
  await ask(user, "Ghế được giữ cho tôi bao lâu?");

  const sources = await within(dialog).findByRole("list", { name: "Nguồn trích dẫn" });
  expect(within(dialog).getByText(/Ghế được giữ riêng cho bạn trong 10 phút/)).toBeTruthy();
  const source = within(sources).getByRole("link");
  expect(source.textContent).toContain("Sau khi chọn ghế");
  expect(source.getAttribute("href")).toBe("/about#faq");
});

it("ai-service tắt (503): hiện FAQ dự phòng khớp câu hỏi ngay trong trình duyệt", async () => {
  mockServer.use(
    http.post(`*${API_BASE_URL}${AI_PREFIX}/v1/chat`, () =>
      problem(503, "AI_DEGRADED", "AI features are temporarily disabled"),
    ),
  );
  window.localStorage.setItem("ventix.ai.chat_notice.v1", "1");
  const user = userEvent.setup();
  const dialog = await openChat(user);
  await ask(user, "Thanh toán thất bại thì sao?");

  expect(await within(dialog).findByText(/Trợ lý AI đang tạm tắt/)).toBeTruthy();
  const faqs = within(dialog).getByRole("list", { name: "Câu hỏi thường gặp gợi ý" });
  expect(within(faqs).getAllByRole("listitem")[0]?.textContent).toContain(
    "Thanh toán thất bại thì đơn của tôi có bị hủy không?",
  );
  expect(
    within(dialog)
      .getByRole("link", { name: "Xem tất cả câu hỏi thường gặp" })
      .getAttribute("href"),
  ).toBe("/about#faq");
});
