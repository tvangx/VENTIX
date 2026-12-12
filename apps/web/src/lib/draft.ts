import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useAccount } from "@/lib/auth/account";

// Nháp của các form nhập dở: lưu trên máy (localStorage) theo từng tài khoản để chuyển trang, tải lại hay
// đóng trình duyệt rồi quay lại vẫn còn. Xóa khi gửi thành công, khi người dùng bấm "Xóa nháp", khi
// đăng xuất, hoặc sau 7 ngày. KHÔNG dùng cho mật khẩu, CCCD, tài khoản ngân hàng hay ô tìm kiếm.

const PREFIX = "ventix.draft.v1:";
const TTL_MS = 7 * 24 * 3_600_000;

function parse(raw: string | null): unknown {
  try {
    const saved = JSON.parse(raw ?? "null") as { at: number; value: unknown } | null;
    return saved && Date.now() - saved.at < TTL_MS ? saved.value : undefined;
  } catch {
    return undefined;
  }
}

// localStorage có thể bị chặn hoặc đầy: khi đó chỉ không nhớ nháp, form vẫn dùng bình thường.
function attempt<T>(action: () => T): T | undefined {
  try {
    return action();
  } catch {
    return undefined;
  }
}

export function readDraft<T>(key: string | null): T | undefined {
  if (!key) return undefined;
  return attempt(() => parse(window.localStorage.getItem(key))) as T | undefined;
}

export function writeDraft(key: string | null, value: unknown): void {
  if (!key) return;
  attempt(() => window.localStorage.setItem(key, JSON.stringify({ at: Date.now(), value })));
}

export function removeDraft(key: string | null): void {
  if (!key) return;
  attempt(() => window.localStorage.removeItem(key));
}

/** Xóa nháp trên máy; `expiredOnly` chỉ dọn bản quá hạn hoặc hỏng. */
export function clearDrafts({ expiredOnly = false } = {}): void {
  attempt(() => {
    for (const key of Object.keys(window.localStorage)) {
      if (!key.startsWith(PREFIX)) continue;
      if (expiredOnly && parse(window.localStorage.getItem(key)) !== undefined) continue;
      window.localStorage.removeItem(key);
    }
  });
}

/** Khóa nháp của tài khoản đang dùng; `scope` null thì không lưu. */
export function useDraftKey(scope: string | null): string | null {
  const account = useAccount();
  return scope === null ? null : `${PREFIX}${account}:${scope}`;
}

export interface DraftControls {
  /** Form đang hiện nội dung lấy lại từ nháp. */
  restored: boolean;
  /** Gửi xong: bỏ nháp, không đổi nội dung đang hiện. */
  clear: () => void;
  /** Người dùng bỏ nháp: form về nội dung ban đầu. */
  discard: () => void;
}

/**
 * `useState` có lưu nháp. Form sửa dữ liệu có sẵn phải đưa version vào `scope` để nháp cũ không đè lên
 * dữ liệu mới.
 */
export function useDraftState<T>(scope: string | null, initial: T | (() => T)) {
  const key = useDraftKey(scope);
  const load = () => {
    const first = initial instanceof Function ? initial() : initial;
    const saved = readDraft<T>(key);
    return { key, first, value: saved ?? first, restored: saved !== undefined };
  };
  const [loaded, setState] = useState(load);
  let state = loaded;
  if (state.key !== key) {
    // Đổi tài khoản hoặc đổi đối tượng đang sửa: nạp nháp của khóa mới.
    state = load();
    setState(state);
  }

  const { first, value, restored } = state;
  useEffect(() => {
    if (JSON.stringify(value) === JSON.stringify(first)) removeDraft(key);
    else writeDraft(key, value);
  }, [key, first, value]);

  const setValue = useCallback(
    (next: T | ((current: T) => T)) =>
      setState((s) => ({ ...s, value: next instanceof Function ? next(s.value) : next })),
    [],
  );
  const clear = useCallback(() => removeDraft(key), [key]);
  const discard = useCallback(() => {
    // Xóa ngay, không chờ effect: form có thể đóng trong cùng lượt render.
    removeDraft(key);
    setState((s) => ({ ...s, value: s.first, restored: false }));
  }, [key]);
  const controls: DraftControls = { restored, clear, discard };
  return [value, setValue, controls] as const;
}

type TextControl = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
const SKIPPED_TYPES = new Set(["password", "file", "hidden", "checkbox", "radio"]);

/** Các ô có `name` lưu nháp được (bỏ mật khẩu và tệp). */
function textControls(form: HTMLFormElement): TextControl[] {
  return Array.from(form.elements).filter(
    (el): el is TextControl =>
      (el instanceof HTMLInputElement && !SKIPPED_TYPES.has(el.type) && el.name !== "") ||
      ((el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) && el.name !== ""),
  );
}

/** Nháp cho form không điều khiển (ô có `name`, đọc bằng FormData): gắn `formProps` vào `<form>`. */
export function useFormDraft(scope: string | null) {
  const key = useDraftKey(scope);
  const form = useRef<HTMLFormElement | null>(null);
  const [restored, setRestored] = useState(false);
  const ref = useCallback(
    (element: HTMLFormElement | null) => {
      form.current = element;
      if (!element) return;
      const saved = readDraft<Record<string, string>>(key);
      setRestored(saved !== undefined);
      if (!saved) return;
      for (const control of textControls(element)) {
        const value = saved[control.name];
        if (value !== undefined) control.value = value;
      }
    },
    [key],
  );
  const onInput = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      const controls = textControls(event.currentTarget);
      // Ô không có `name` do component tự quản lý (và tự lưu) thì bỏ qua.
      if (!controls.some((control) => control === event.target)) return;
      writeDraft(key, Object.fromEntries(controls.map((c) => [c.name, c.value])));
    },
    [key],
  );
  const clear = useCallback(() => {
    removeDraft(key);
    setRestored(false);
  }, [key]);
  const discard = useCallback(() => {
    clear();
    form.current?.reset();
  }, [clear]);
  const controls: DraftControls = { restored, clear, discard };
  return { formProps: { ref, onInput }, ...controls };
}
