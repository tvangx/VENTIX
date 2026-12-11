// Kiểm tra tài khoản ngân hàng giống DTO của finance (mã ngân hàng 2–32 ký tự chữ/số/_-, tên 2–120
// ký tự, số tài khoản 6–34 chữ/số) để báo lỗi ngay trên form trước khi gửi.

export interface BankFields {
  bank_code: string;
  bank_name: string;
  branch_name: string;
  account_holder_name: string;
  account_number: string;
  tax_code: string;
  note: string;
}

export const EMPTY_BANK: BankFields = {
  bank_code: "",
  bank_name: "",
  branch_name: "",
  account_holder_name: "",
  account_number: "",
  tax_code: "",
  note: "",
};

/** Số tài khoản như server chuẩn hóa: bỏ khoảng trắng và dấu gạch ngang (ví dụ "0011-0022 3344"). */
export const normalizeAccountNumber = (value: string) => value.replace(/[\s-]+/g, "");

/** Bỏ trường rỗng và khoảng trắng, đúng dạng body của API. */
export function bankBody(fields: BankFields) {
  const clean = (value: string) => value.trim() || undefined;
  return {
    bank_code: fields.bank_code.trim().toUpperCase(),
    bank_name: fields.bank_name.trim(),
    branch_name: clean(fields.branch_name),
    account_holder_name: fields.account_holder_name.trim(),
    account_number: normalizeAccountNumber(fields.account_number),
    tax_code: clean(fields.tax_code),
    note: clean(fields.note),
  };
}

export function bankErrors(
  fields: BankFields,
  withTax = true,
): Partial<Record<keyof BankFields, string>> {
  const body = bankBody(fields);
  const errors: Partial<Record<keyof BankFields, string>> = {};
  if (!/^[A-Za-z0-9_-]{2,32}$/.test(body.bank_code)) {
    errors.bank_code = "Mã ngân hàng 2–32 ký tự chữ hoặc số, ví dụ VCB";
  }
  if (body.bank_name.length < 2 || body.bank_name.length > 120)
    errors.bank_name = "Nhập tên ngân hàng";
  if (body.account_holder_name.length < 2 || body.account_holder_name.length > 120) {
    errors.account_holder_name = "Nhập tên chủ tài khoản";
  }
  if (!/^[A-Za-z0-9]{6,34}$/.test(body.account_number)) {
    errors.account_number = "Số tài khoản gồm 6–34 chữ hoặc số";
  }
  if (withTax && body.tax_code && body.tax_code.length > 32) errors.tax_code = "Tối đa 32 ký tự";
  return errors;
}
