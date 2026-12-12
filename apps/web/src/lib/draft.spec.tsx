// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAuthStore } from "@/lib/http/auth-store";
import { clearDrafts, useDraftState, useFormDraft } from "./draft";

const tokenOf = (sub: string) => `x.${btoa(JSON.stringify({ sub }))}.x`;
const signIn = (sub: string) => act(() => useAuthStore.getState().setAccessToken(tokenOf(sub)));

beforeEach(() => {
  window.localStorage.clear();
  signIn("an");
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const open = (scope: string | null = "venue") =>
  renderHook(() => useDraftState(scope, { name: "" }));

describe("useDraftState", () => {
  it("mở lại vẫn còn nội dung, bỏ nháp thì về ban đầu", () => {
    const first = open();
    expect(first.result.current[2].restored).toBe(false);
    act(() => first.result.current[1]({ name: "Nhà hát" }));
    first.unmount();

    const second = open();
    expect(second.result.current[0]).toEqual({ name: "Nhà hát" });
    expect(second.result.current[2].restored).toBe(true);
    act(() => second.result.current[2].discard());
    expect(second.result.current[0]).toEqual({ name: "" });
    expect(second.result.current[2].restored).toBe(false);
    expect(window.localStorage).toHaveLength(0);
  });

  it("bỏ nháp rồi đóng form ngay trong cùng lượt thì nháp vẫn mất", () => {
    const form = open();
    act(() => form.result.current[1]({ name: "Nhà hát" }));
    act(() => {
      form.result.current[2].discard();
      form.unmount();
    });
    expect(window.localStorage).toHaveLength(0);
  });

  it("gửi xong (clear) hoặc scope null thì không để lại nháp", () => {
    const sent = open();
    act(() => sent.result.current[1]({ name: "Nhà hát" }));
    act(() => sent.result.current[2].clear());
    sent.unmount();
    expect(window.localStorage).toHaveLength(0);
    const readOnly = open(null);
    act(() => readOnly.result.current[1]({ name: "Nhà hát" }));
    expect(window.localStorage).toHaveLength(0);
  });

  it("tài khoản khác không thấy nháp, kể cả khi đổi tài khoản lúc form đang mở", () => {
    const form = open();
    act(() => form.result.current[1]({ name: "Nhà hát" }));
    signIn("binh");
    expect(form.result.current[0]).toEqual({ name: "" });
    signIn("an");
    expect(form.result.current[0]).toEqual({ name: "Nhà hát" });
  });

  it("nháp quá 7 ngày bị bỏ; clearDrafts không đụng dữ liệu khác", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    window.localStorage.setItem("khac", "1");
    const form = open();
    act(() => form.result.current[1]({ name: "Nhà hát" }));
    form.unmount();
    clearDrafts({ expiredOnly: true });
    expect(window.localStorage).toHaveLength(2);
    vi.setSystemTime(Date.now() + 8 * 24 * 3_600_000);
    expect(open().result.current[0]).toEqual({ name: "" });
    clearDrafts();
    expect(Object.keys(window.localStorage)).toEqual(["khac"]);
  });
});

function Form() {
  const draft = useFormDraft("form");
  return (
    <form {...draft.formProps}>
      <input aria-label="Tên" name="name" defaultValue="Cũ" />
      <input aria-label="Mật khẩu" name="password" type="password" />
      <button type="button" onClick={draft.discard}>
        {draft.restored ? "Xóa nháp" : "Trống"}
      </button>
    </form>
  );
}

it("useFormDraft lấy lại ô có name, không bao giờ lưu mật khẩu", () => {
  const first = render(<Form />);
  fireEvent.input(screen.getByLabelText("Mật khẩu"), { target: { value: "bi-mat" } });
  expect(window.localStorage).toHaveLength(0);
  fireEvent.input(screen.getByLabelText("Tên"), { target: { value: "Mới" } });
  expect(JSON.stringify({ ...window.localStorage })).not.toContain("bi-mat");
  first.unmount();

  render(<Form />);
  const name = screen.getByLabelText<HTMLInputElement>("Tên");
  expect(name.value).toBe("Mới");
  fireEvent.click(screen.getByRole("button", { name: "Xóa nháp" }));
  expect(name.value).toBe("Cũ");
  expect(window.localStorage).toHaveLength(0);
});
