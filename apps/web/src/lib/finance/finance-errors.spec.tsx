// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor, act } from "@testing-library/react";
import { AxiosError, AxiosHeaders } from "axios";
import type { ReactNode } from "react";
import { describe, expect, it, vi, afterEach } from "vitest";
import { useIdempotentMutation } from "@/lib/idempotency";
import { newUuid } from "@/lib/uuid";
import { normalizeAccountNumber, bankErrors, EMPTY_BANK } from "./bank";
import { financeErrorMessage } from "./payouts";

afterEach(() => vi.unstubAllGlobals());

function problemError(status: number, code: string, detail?: string) {
  const config = { headers: new AxiosHeaders() };
  return new AxiosError("x", "ERR", config, null, {
    status,
    statusText: "",
    headers: {},
    config,
    data: { type: "t", title: "t", status, code, detail },
  });
}

describe("financeErrorMessage", () => {
  it("mã đã biết dùng câu của FE, kể cả mã mới bổ sung", () => {
    expect(financeErrorMessage(problemError(409, "EVENT_NOT_ENDED"))).toContain("chưa kết thúc");
    expect(financeErrorMessage(problemError(409, "SELLER_ACCOUNT_REQUIRED"))).toContain(
      "sung công",
    );
    expect(financeErrorMessage(problemError(409, "INSUFFICIENT_PLATFORM_CASH"))).toContain(
      "Đối soát",
    );
  });

  it("mã lạ thì dùng detail tiếng Việt của server; 5xx và không có detail thì câu chung", () => {
    expect(financeErrorMessage(problemError(409, "MA_LA", "Lý do cụ thể"))).toBe("Lý do cụ thể");
    expect(financeErrorMessage(problemError(500, "MA_LA", "stack trace"))).toContain(
      "chưa thực hiện được",
    );
    expect(financeErrorMessage(problemError(409, "MA_LA"))).toContain("chưa thực hiện được");
    expect(financeErrorMessage(new Error("mạng"))).toContain("chưa thực hiện được");
  });
});

describe("số tài khoản", () => {
  it("bỏ khoảng trắng và dấu gạch ngang như server", () => {
    expect(normalizeAccountNumber("0011-0022 3344")).toBe("001100223344");
    expect(
      bankErrors({
        ...EMPTY_BANK,
        bank_code: "VCB",
        bank_name: "Vietcombank",
        account_holder_name: "AB",
        account_number: "0011-0022-3344",
      }),
    ).toEqual({});
  });
});

describe("newUuid", () => {
  it("rơi về getRandomValues khi không có randomUUID (ngữ cảnh không an toàn)", () => {
    vi.stubGlobal("crypto", { getRandomValues: crypto.getRandomValues.bind(crypto) });
    expect(newUuid()).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });
});

describe("useIdempotentMutation", () => {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
  );

  it("retry cùng dữ liệu dùng lại khóa; đổi dữ liệu hoặc sau thành công thì khóa mới", async () => {
    const keys: string[] = [];
    let fail = true;
    const { result } = renderHook(
      () =>
        useIdempotentMutation({
          fn: (_: { n: number }, key: string) => {
            keys.push(key);
            return fail ? Promise.reject(new Error("mạng")) : Promise.resolve("ok");
          },
        }),
      { wrapper },
    );
    await act(async () => void result.current.mutateAsync({ n: 1 }).catch(() => {}));
    await act(async () => void result.current.mutateAsync({ n: 1 }).catch(() => {}));
    expect(keys[1]).toBe(keys[0]);
    await act(async () => void result.current.mutateAsync({ n: 2 }).catch(() => {}));
    expect(keys[2]).not.toBe(keys[0]);
    fail = false;
    await act(async () => void result.current.mutateAsync({ n: 2 }));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(keys[3]).toBe(keys[2]);
    await act(async () => void result.current.mutateAsync({ n: 2 }));
    expect(keys[4]).not.toBe(keys[3]);
  });
});
