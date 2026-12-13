import { useState, type FormEvent } from "react";

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

const formatLimit = (control: Control, limit: string) =>
  control.type === "number" ? Number(limit).toLocaleString("vi-VN") : limit;

/** Câu tiếng Việt cho ràng buộc HTML (required, min, max, pattern…) mà ô đang vi phạm. */
export function constraintMessage(control: Control): string | undefined {
  const { validity } = control;
  if (validity.valid) return undefined;
  const { min = "", max = "" } = control instanceof HTMLInputElement ? control : {};
  if (validity.badInput) return "Nhập một số hợp lệ.";
  if (validity.valueMissing) {
    if (control.type === "checkbox") return "Đánh dấu ô này để tiếp tục.";
    if (control.type === "file") return "Chọn tệp.";
    return control instanceof HTMLSelectElement ? "Chọn một mục." : "Không được để trống.";
  }
  if (validity.typeMismatch && control.type === "email") return "Email chưa đúng định dạng.";
  if (validity.patternMismatch && !control.value.trim()) return "Không được để trống.";
  if (validity.rangeUnderflow) return `Giá trị nhỏ nhất là ${formatLimit(control, min)}.`;
  if (validity.rangeOverflow) return `Giá trị lớn nhất là ${formatLimit(control, max)}.`;
  if (validity.stepMismatch) return "Nhập số nguyên.";
  return "Giá trị chưa đúng định dạng.";
}

/**
 * Form dùng ràng buộc HTML (không có `noValidate`): thay bong bóng báo lỗi của trình duyệt bằng chữ đỏ
 * dưới ô. `error` do form tự kiểm tra được ưu tiên. Gắn `onInvalid` và `onInput` vào ô nhập.
 */
export function useNativeError(error?: string) {
  const [native, setNative] = useState<string>();
  return {
    error: error ?? native,
    onInvalid: (event: FormEvent<Control>) => {
      event.preventDefault();
      const control = event.currentTarget;
      setNative(constraintMessage(control));
      // Chặn bong bóng thì trình duyệt cũng không tự đưa con trỏ tới ô sai đầu tiên.
      const first = [...(control.form?.elements ?? [])].find(
        (element) => "validity" in element && !(element as Control).validity.valid,
      );
      if (first === control) control.focus();
    },
    onInput: (event: FormEvent<Control>) => {
      if (native) setNative(constraintMessage(event.currentTarget));
    },
  };
}
