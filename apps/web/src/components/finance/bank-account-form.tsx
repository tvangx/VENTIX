import { useState, type FormEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { bankErrors, EMPTY_BANK, type BankFields } from "@/lib/finance/bank";
import { TextField } from "@/pages/organizer/wizard/form-parts";

// Form tài khoản ngân hàng (ban tổ chức, ghi đè theo sự kiện, tài khoản sàn). Số tài khoản chỉ gửi
// đi, không bao giờ hiện lại (server lưu mã hóa, trả bản che).

export function BankAccountForm({
  submitLabel,
  pending,
  withTax = true,
  withBranch = true,
  extra,
  onSubmit,
  onCancel,
}: {
  submitLabel: string;
  pending: boolean;
  withTax?: boolean;
  /** Ẩn ô chi nhánh (tài khoản người bán resale không có chi nhánh). */
  withBranch?: boolean;
  /** Trường riêng của từng nơi dùng (ví dụ cổng thanh toán của tài khoản sàn). */
  extra?: ReactNode;
  onSubmit: (fields: BankFields) => void;
  onCancel?: () => void;
}) {
  const [fields, setFields] = useState<BankFields>(EMPTY_BANK);
  const [errors, setErrors] = useState<Partial<Record<keyof BankFields, string>>>({});
  const set = (key: keyof BankFields) => (value: string) =>
    setFields((f) => ({ ...f, [key]: value }));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found = bankErrors(fields, withTax);
    setErrors(found);
    if (Object.keys(found).length === 0) onSubmit(fields);
  };

  return (
    <form noValidate onSubmit={submit} className="flex max-w-2xl flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)]">
        <TextField
          label="Mã ngân hàng"
          placeholder="VCB"
          value={fields.bank_code}
          maxLength={32}
          onChange={(e) => set("bank_code")(e.target.value)}
          error={errors.bank_code}
        />
        <TextField
          label="Tên ngân hàng"
          placeholder="Vietcombank"
          value={fields.bank_name}
          maxLength={120}
          onChange={(e) => set("bank_name")(e.target.value)}
          error={errors.bank_name}
        />
      </div>
      {withBranch ? (
        <TextField
          label="Chi nhánh (không bắt buộc)"
          value={fields.branch_name}
          maxLength={120}
          onChange={(e) => set("branch_name")(e.target.value)}
        />
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="Chủ tài khoản"
          placeholder="CONG TY TNHH ..."
          value={fields.account_holder_name}
          maxLength={120}
          onChange={(e) => set("account_holder_name")(e.target.value)}
          error={errors.account_holder_name}
        />
        <TextField
          label="Số tài khoản"
          inputMode="numeric"
          autoComplete="off"
          value={fields.account_number}
          maxLength={40}
          onChange={(e) => set("account_number")(e.target.value)}
          error={errors.account_number}
          hint="Được mã hóa khi lưu; sau đó chỉ hiện 4 số cuối."
        />
      </div>
      {withTax ? (
        <TextField
          label="Mã số thuế (không bắt buộc)"
          value={fields.tax_code}
          maxLength={32}
          onChange={(e) => set("tax_code")(e.target.value)}
          error={errors.tax_code}
        />
      ) : null}
      {extra}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? "Đang lưu…" : submitLabel}
        </Button>
        {onCancel ? (
          <Button type="button" variant="ghost" onClick={onCancel}>
            Hủy
          </Button>
        ) : null}
      </div>
    </form>
  );
}

/** Tài khoản đã lưu: chỉ hiện bản che (server không trả số đầy đủ). */
export function BankAccountCard({
  account,
}: {
  account: {
    bank_name: string;
    bank_code: string;
    branch_name?: string | null;
    account_holder_name: string;
    account_number_masked: string;
  };
}) {
  return (
    <div className="flex flex-col gap-1 rounded-[1rem] border border-foreground/12 bg-field px-4 py-3">
      <b className="text-lg tabular-nums">{account.account_number_masked}</b>
      <span>{account.account_holder_name}</span>
      <span className="text-sm text-muted-foreground">
        {account.bank_name} ({account.bank_code})
        {account.branch_name ? ` · ${account.branch_name}` : ""}
      </span>
    </div>
  );
}
