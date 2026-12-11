import { useState } from "react";
import { BankAccountCard, BankAccountForm } from "@/components/finance/bank-account-form";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Badge, EmptyState, Panel } from "@/components/ui/panel";
import { formatDateTime, formatVnd } from "@/lib/catalog/format";
import { bankBody } from "@/lib/finance/bank";
import { financeErrorMessage, vnd } from "@/lib/finance/payouts";
import {
  REASON_LABELS,
  sellerAccountErrors,
  sellerStatusLabel,
  useMyResalePayouts,
  useSaveSellerAccount,
  useSellerAccount,
  type ResalePayout,
} from "@/lib/finance/resale-payouts";

// Người bán vé resale: đăng ký tài khoản nhận tiền và theo dõi các khoản chờ nhận (ADR-0025).
// Số tài khoản chỉ gửi đi một lần; sau đó chỉ hiện bản che.

export function SellerAccountPanel() {
  const account = useSellerAccount();
  const save = useSaveSellerAccount();
  const [editing, setEditing] = useState(false);
  const [formError, setFormError] = useState<string>();

  return (
    <Panel
      title="Tài khoản nhận tiền bán vé"
      description="Khi vé bạn bán được giải ngân, Admin sẽ chuyển tiền (đã trừ phí nền tảng) vào tài khoản này."
    >
      {account.isPending ? (
        <p role="status" className="m-0">
          Đang tải…
        </p>
      ) : account.isError ? (
        <Alert
          action={
            <Button type="button" variant="paper" size="sm" onClick={() => void account.refetch()}>
              Thử lại
            </Button>
          }
        >
          Lỗi: chưa tải được tài khoản nhận tiền.
        </Alert>
      ) : account.data && !editing ? (
        <div className="flex flex-col items-start gap-3">
          <BankAccountCard account={{ ...account.data, branch_name: null }} />
          <Button type="button" variant="outline" size="sm" onClick={() => setEditing(true)}>
            Đổi tài khoản
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {!account.data ? (
            <Alert tone="warning">
              Bạn chưa đăng ký tài khoản nhận tiền. Thêm tài khoản để nhận tiền bán vé.
            </Alert>
          ) : (
            <Alert tone="info">
              Đổi tài khoản chỉ áp dụng cho các khoản chưa được Admin duyệt; khoản đã duyệt vẫn
              chuyển vào tài khoản lúc duyệt.
            </Alert>
          )}
          <BankAccountForm
            submitLabel="Lưu tài khoản"
            withTax={false}
            withBranch={false}
            pending={save.isPending}
            onCancel={account.data ? () => setEditing(false) : undefined}
            onSubmit={(fields) => {
              const body = bankBody(fields);
              const input = {
                bank_code: body.bank_code,
                bank_name: body.bank_name,
                account_holder_name: body.account_holder_name,
                account_number: body.account_number,
              };
              const found = sellerAccountErrors(input);
              if (Object.keys(found).length > 0) {
                setFormError("Kiểm tra lại thông tin tài khoản.");
                return;
              }
              setFormError(undefined);
              save.mutate(input, { onSuccess: () => setEditing(false) });
            }}
          />
          {formError ? <Alert>{formError}</Alert> : null}
          {save.isError ? <Alert>{financeErrorMessage(save.error)}</Alert> : null}
        </div>
      )}
    </Panel>
  );
}

function PayoutRow({ payout }: { payout: ResalePayout }) {
  const tone =
    payout.status === "PAID"
      ? "positive"
      : payout.status === "REJECTED" || payout.status === "ON_HOLD"
        ? "strong"
        : "neutral";
  return (
    <li className="flex flex-col gap-2 py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="flex flex-col">
          <b className="tabular-nums">{formatVnd(vnd(payout.payout_amount_vnd))}</b>
          <span className="text-sm text-muted-foreground">
            Giá bán {formatVnd(vnd(payout.gross_amount_vnd))} − phí nền tảng{" "}
            {formatVnd(vnd(payout.platform_fee_vnd))} · {REASON_LABELS[payout.reason]} ·{" "}
            {formatDateTime(payout.created_at)}
          </span>
        </span>
        <Badge tone={tone}>{sellerStatusLabel(payout)}</Badge>
      </div>
      {payout.status === "PAID" && payout.paid_at ? (
        <span className="text-sm text-muted-foreground">
          Đã chuyển lúc {formatDateTime(payout.paid_at)}
          {payout.bank ? ` vào tài khoản ****${payout.bank.account_number_last4}` : ""}
          {payout.bank_reference ? ` · mã giao dịch ${payout.bank_reference}` : ""}
        </span>
      ) : null}
      {payout.status === "ON_HOLD" ? (
        <span className="text-sm text-muted-foreground">
          Khoản này đang được tạm giữ để kiểm tra. Cần hỗ trợ, hãy liên hệ bộ phận hỗ trợ.
        </span>
      ) : null}
      {payout.status === "REJECTED" && !payout.unclaimed_resolution ? (
        <span className="text-sm text-muted-foreground">
          Khoản này chưa thể chuyển cho bạn. Vui lòng liên hệ bộ phận hỗ trợ.
        </span>
      ) : null}
    </li>
  );
}

export function SellerPayoutList() {
  const list = useMyResalePayouts();
  const account = useSellerAccount();
  const rows = list.data?.pages.flatMap((page) => page.items) ?? [];
  const waiting = rows.some((r) => r.status === "PENDING_APPROVAL" || r.status === "APPROVED");
  return (
    <Panel
      title="Khoản tiền bán vé"
      description="Tiền từ các vé bạn đã bán lại, sau khi trừ phí nền tảng."
    >
      {account.data === null && waiting ? (
        <Alert tone="warning">
          Bạn có khoản đang chờ nhận nhưng chưa có tài khoản nhận tiền. Thêm tài khoản ở trên để
          Admin duyệt được.
        </Alert>
      ) : null}
      {list.isPending ? (
        <p role="status" className="m-0">
          Đang tải…
        </p>
      ) : list.isError && rows.length === 0 ? (
        <Alert
          action={
            <Button type="button" variant="paper" size="sm" onClick={() => void list.refetch()}>
              Thử lại
            </Button>
          }
        >
          Lỗi: chưa tải được danh sách khoản tiền. Danh sách trống không có nghĩa là chưa có khoản
          nào.
        </Alert>
      ) : rows.length === 0 ? (
        <EmptyState>Chưa có khoản tiền bán vé nào.</EmptyState>
      ) : (
        <ul
          aria-label="Khoản tiền bán vé"
          className="m-0 flex list-none flex-col divide-y divide-foreground/10 p-0"
        >
          {rows.map((row) => (
            <PayoutRow key={row.id} payout={row} />
          ))}
        </ul>
      )}
      {list.hasNextPage ? (
        <Button
          type="button"
          variant="outline"
          className="self-center"
          disabled={list.isFetchingNextPage}
          onClick={() => void list.fetchNextPage()}
        >
          Xem thêm
        </Button>
      ) : null}
    </Panel>
  );
}
