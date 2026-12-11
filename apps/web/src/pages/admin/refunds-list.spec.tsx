// @vitest-environment jsdom
import { screen, within } from "@testing-library/react";
import { beforeAll, describe, expect, it } from "vitest";
import { useAuthStore } from "@/lib/http/auth-store";
import { DEMO_USERS, issueAccessToken, state } from "@/mocks/db";
import { renderApp, setupAppHarness } from "@/test/app-harness";
import { sortNewestFirst } from "./refunds-page";

setupAppHarness();

beforeAll(async () => {
  await Promise.all([import("@/pages/admin/admin-layout"), import("@/pages/admin/refunds-page")]);
});

type Refund = (typeof state.refunds)[number];

function refund(n: number, patch: Partial<Refund>): Refund {
  return {
    id: `52000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    payment_id: `50000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    order_id: `40000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    batch_id: null,
    amount_vnd: "100000",
    reason: `Lý do ${n}`,
    status: "PENDING",
    attempts: 0,
    next_attempt_at: null,
    last_error: null,
    provider_refund_id: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    ...patch,
  } as Refund;
}

describe("sortNewestFirst", () => {
  it("mới nhất trước, thiếu ngày thì xuống cuối", () => {
    const sorted = sortNewestFirst([
      { id: "a", created_at: "2026-01-01T00:00:00Z" },
      { id: "b", created_at: null },
      { id: "c", created_at: "2026-03-01T00:00:00Z" },
    ]);
    expect(sorted.map((x) => x.id)).toEqual(["c", "a", "b"]);
  });
});

describe("danh sách hoàn tiền", () => {
  it("mặc định hiện mọi trạng thái, mới nhất trước, cảnh báo khoản chờ lâu và NEEDS_MANUAL", async () => {
    state.refunds.push(
      refund(1, { reason: "Cũ nhất", created_at: "2026-01-01T00:00:00.000Z" }),
      refund(2, {
        reason: "Cần tay",
        status: "NEEDS_MANUAL",
        created_at: "2026-02-01T00:00:00.000Z",
      }),
      refund(3, { reason: "Mới nhất", status: "SUCCEEDED" }),
    );
    useAuthStore.getState().setAccessToken(issueAccessToken(DEMO_USERS.admin.id));
    renderApp("/admin/refunds");
    const list = await screen.findByRole("list", { name: "Các khoản hoàn tiền" });
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(items[0]?.textContent).toContain("Mới nhất");
    expect(items[2]?.textContent).toContain("Cũ nhất");
    expect(screen.getByText(/VNPAY_REFUND_ENABLED/)).toBeTruthy();
    expect(screen.getByText(/không tự đánh dấu là đã hoàn/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Thử lại đối soát" })).toBeTruthy();
  }, 20_000);

  it("không cảnh báo VNPAY khi khoản chờ còn mới", async () => {
    state.refunds.push(refund(4, { reason: "Vừa tạo" }));
    useAuthStore.getState().setAccessToken(issueAccessToken(DEMO_USERS.admin.id));
    renderApp("/admin/refunds");
    await screen.findByRole("list", { name: "Các khoản hoàn tiền" });
    expect(screen.queryByText(/VNPAY_REFUND_ENABLED/)).toBeNull();
  }, 20_000);
});
