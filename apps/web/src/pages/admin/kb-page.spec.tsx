// @vitest-environment jsdom
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { beforeAll, expect, it } from "vitest";
import { useAuthStore } from "@/lib/http/auth-store";
import { DEMO_USERS, issueAccessToken, state } from "@/mocks/db";
import { mockServer } from "@/mocks/node";
import { renderApp, setupAppHarness } from "@/test/app-harness";

setupAppHarness();

beforeAll(async () => {
  await Promise.all([import("@/pages/admin/admin-layout"), import("@/pages/admin/kb-page")]);
});

function openKb(who: keyof typeof DEMO_USERS = "admin") {
  useAuthStore.getState().setAccessToken(issueAccessToken(DEMO_USERS[who].id));
  return renderApp("/admin/kb");
}

it("không phải Admin thì không vào được trang quản trị kho tri thức", async () => {
  openKb("user");
  expect(await screen.findByRole("heading", { name: "Bạn không có quyền quản trị" })).toBeTruthy();
});

it("xem danh sách, xem nội dung, thêm mới (có kiểm tra hợp lệ) và lập lại chỉ mục", async () => {
  openKb();
  const user = userEvent.setup();

  const list = await screen.findByRole(
    "list",
    { name: "Tài liệu kho tri thức" },
    { timeout: 4000 },
  );
  expect(within(list).getByText("Chính sách giữ ghế và thanh toán")).toBeTruthy();

  // Mở xem nội dung Markdown của tài liệu đầu tiên.
  const firstCard = within(list).getAllByRole("listitem")[0]!;
  await user.click(within(firstCard).getByRole("button", { name: "Xem nội dung" }));
  expect(await within(firstCard).findByText(/Mỗi phiên giữ ghế tối đa 10 phút/)).toBeTruthy();

  // Mở form thêm mới và thử nhập mã nguồn không hợp lệ.
  await user.click(screen.getByRole("button", { name: "Thêm tài liệu" }));
  const formPanel = screen.getByRole("region", { name: "Thêm tài liệu kho tri thức" });
  await user.type(within(formPanel).getByLabelText("Tiêu đề tài liệu"), "Chính sách khách VIP");
  await user.type(within(formPanel).getByLabelText("Mã nguồn (source)"), "Sai Dinh Dang!");
  await user.type(
    within(formPanel).getByLabelText("Nội dung Markdown"),
    "## Quyền lợi VIP\nLối vào riêng mở trước 60 phút.",
  );
  await user.click(within(formPanel).getByRole("button", { name: "Lưu tài liệu" }));
  expect(
    within(formPanel).getByText(/Chỉ dùng chữ thường a–z, số 0–9 và dấu gạch ngang/),
  ).toBeTruthy();

  // Sửa lại mã nguồn hợp lệ và lưu.
  const sourceInput = within(formPanel).getByLabelText("Mã nguồn (source)");
  await user.clear(sourceInput);
  await user.type(sourceInput, "policy-vip");
  await user.click(within(formPanel).getByRole("button", { name: "Lưu tài liệu" }));

  expect(
    await screen.findByText(/Đã thêm tài liệu “Chính sách khách VIP” \(v1 · 1\/1 đoạn có vector\)/),
  ).toBeTruthy();
  expect(await screen.findByText("Chính sách khách VIP")).toBeTruthy();

  // Lập lại chỉ mục toàn bộ kho tri thức.
  await user.click(screen.getByRole("button", { name: "Lập lại chỉ mục tất cả" }));
  expect(
    await screen.findByText(/Đã lập lại chỉ mục 3 tài liệu đang hoạt động: 4\/4 đoạn có vector/),
  ).toBeTruthy();
}, 20_000);

it("chỉnh sửa, lưu trữ có xác nhận và khôi phục tài liệu đã lưu trữ", async () => {
  openKb();
  const user = userEvent.setup();

  const list = await screen.findByRole(
    "list",
    { name: "Tài liệu kho tri thức" },
    { timeout: 4000 },
  );
  const targetHeading = within(list).getByRole("heading", {
    name: "Chính sách hoàn tiền khi sự kiện bị hủy",
  });
  const card = targetHeading.closest("li")!;

  // Chỉnh sửa tiêu đề tài liệu.
  await user.click(within(card).getByRole("button", { name: "Chỉnh sửa" }));
  const editPanel = await screen.findByRole("region", { name: "Chỉnh sửa tài liệu kho tri thức" });
  const titleInput = await within(editPanel).findByLabelText("Tiêu đề tài liệu");
  await waitFor(() =>
    expect((titleInput as HTMLInputElement).value).toBe("Chính sách hoàn tiền khi sự kiện bị hủy"),
  );
  await user.clear(titleInput);
  await user.type(titleInput, "Chính sách hoàn tiền sự kiện hủy (cập nhật)");
  await user.click(within(editPanel).getByRole("button", { name: "Lưu thay đổi" }));

  expect(
    await screen.findByText(/Đã cập nhật tài liệu “Chính sách hoàn tiền sự kiện hủy \(cập nhật\)”/),
  ).toBeTruthy();

  // Lưu trữ tài liệu: bấm lần 1 chỉ hiện cảnh báo xác nhận, chưa đổi trạng thái.
  const updatedCard = (
    await screen.findByRole("heading", { name: "Chính sách hoàn tiền sự kiện hủy (cập nhật)" })
  ).closest("li")!;
  await user.click(within(updatedCard).getByRole("button", { name: "Lưu trữ" }));
  expect(state.kbDocuments.get("13000000-0000-4000-8000-000000000002")?.status).toBe("ACTIVE");

  await user.click(within(updatedCard).getByRole("button", { name: "Xác nhận lưu trữ" }));
  expect(await screen.findByText(/Đã lưu trữ tài liệu/)).toBeTruthy();
  expect(state.kbDocuments.get("13000000-0000-4000-8000-000000000002")?.status).toBe("ARCHIVED");

  // Chuyển bộ lọc sang Đã lưu trữ rồi khôi phục lại.
  await user.selectOptions(screen.getByRole("combobox", { name: "Trạng thái" }), "ARCHIVED");
  const archivedCard = (
    await screen.findByRole("heading", { name: "Chính sách hoàn tiền sự kiện hủy (cập nhật)" })
  ).closest("li")!;
  await user.click(within(archivedCard).getByRole("button", { name: "Khôi phục & sửa" }));
  const restorePanel = await screen.findByRole("region", {
    name: "Chỉnh sửa tài liệu kho tri thức",
  });
  await user.click(await within(restorePanel).findByRole("button", { name: "Khôi phục và lưu" }));
  await waitFor(() =>
    expect(state.kbDocuments.get("13000000-0000-4000-8000-000000000002")?.status).toBe("ACTIVE"),
  );
}, 20_000);

it("hiện cảnh báo rõ ràng khi tạo vector lỗi hoặc dịch vụ AI đang tắt (503)", async () => {
  mockServer.use(
    http.post(/\/v1\/admin\/kb\/reindex$/, () =>
      HttpResponse.json({
        documents: 2,
        chunks: 3,
        embedded_chunks: 0,
        stale_documents: 0,
        embedding_error: "LLM_BUDGET_EXCEEDED",
      }),
    ),
  );
  openKb();
  const user = userEvent.setup();
  await screen.findByRole("list", { name: "Tài liệu kho tri thức" }, { timeout: 4000 });
  await user.click(screen.getByRole("button", { name: "Lập lại chỉ mục tất cả" }));
  expect(await screen.findByText(/đã hết hạn mức token trong ngày/)).toBeTruthy();

  mockServer.use(
    http.get(/\/v1\/admin\/kb\/documents$/, () =>
      HttpResponse.json(
        {
          type: "about:blank",
          title: "Service Unavailable",
          status: 503,
          code: "AI_DEGRADED",
          detail: "AI features are temporarily disabled",
        },
        { status: 503, headers: { "content-type": "application/problem+json" } },
      ),
    ),
  );
  // Tải lại màn hình khi AI đang tắt.
  const { unmount } = openKb();
  expect(
    await screen.findByText(/Dịch vụ AI hiện đang tắt hoặc tạm thời không khả dụng/),
  ).toBeTruthy();
  unmount();
}, 20_000);
