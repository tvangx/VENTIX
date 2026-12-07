import type { ReactNode } from "react";
import { Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TONE_CLASS, type TicketLine } from "@/lib/booking/ticket-lines";
import { formatVnd } from "@/lib/catalog/format";
import { cn } from "@/lib/utils";

const STEPS = ["Chọn vé", "Giỏ hàng", "Thanh toán"];

/** Khung chung của giỏ hàng và đơn hàng (V-105 `Checkout-D`/`Checkout-M`). */
export function CheckoutLayout({
  step,
  title,
  emphasis,
  aside,
  children,
}: {
  step: 2 | 3;
  title: string;
  emphasis: string;
  aside?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div>
      <section className="bg-stage text-stage-foreground">
        <div className="mx-auto flex max-w-[82rem] flex-col gap-6 px-4 pt-6 pb-8 md:px-8 md:pt-8 md:pb-10 xl:px-16">
          <ol
            aria-label="Các bước"
            className="m-0 flex list-none flex-wrap gap-2 p-0 text-sm font-bold md:gap-3 md:text-[0.9375rem]"
          >
            {STEPS.map((name, i) => (
              <li
                key={name}
                aria-current={i + 1 === step ? "step" : undefined}
                className={cn(
                  "px-3 py-2 md:px-[1.125rem]",
                  i + 1 < step && "bg-stage-muted",
                  i + 1 === step && "rotate-1 bg-tier-1 text-tier-1-foreground",
                  i + 1 > step && "outline-2 -outline-offset-2 outline-current outline-dashed",
                )}
              >
                {name}
                {i + 1 < step ? " ✓" : ""}
              </li>
            ))}
          </ol>
          <h1 className="m-0 text-[3.5rem] leading-[0.88] font-extrabold tracking-[-0.055em] md:text-[5.5rem]">
            {title}{" "}
            <span className="font-serif font-medium text-stage-emphasis italic">{emphasis}</span>
          </h1>
        </div>
      </section>
      <div className="mx-auto flex max-w-[82rem] flex-wrap items-start gap-10 px-4 py-6 md:px-8 md:py-10 lg:gap-14 xl:px-16">
        <div className="flex min-w-0 flex-[999_1_35rem] flex-col items-start gap-8">{children}</div>
        {aside ? (
          <aside className="flex flex-[1_1_20rem] flex-col gap-5 self-start">{aside}</aside>
        ) : null}
      </div>
    </div>
  );
}

export function TicketList({ label, lines }: { label: string; lines: readonly TicketLine[] }) {
  return (
    <ul aria-label={label} className="m-0 flex w-full list-none flex-col gap-4 p-0">
      {lines.map((line, i) => (
        <li
          key={line.id}
          className={cn(
            "flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-5 py-5 md:px-7",
            TONE_CLASS[line.tone],
            i % 2 ? "rotate-[0.6deg]" : "-rotate-[0.6deg]",
          )}
        >
          <span className="min-w-0">
            <b className="block text-2xl font-extrabold tracking-[-0.03em] md:text-[2rem]">
              {line.name}
              {line.seats.length > 0 ? ` · ${line.seats.join(", ")}` : ""}
            </b>
            <span className="font-serif text-[1.0625rem] italic">
              {line.quantity} × {formatVnd(line.price / line.quantity)}
            </span>
          </span>
          <b className="text-2xl font-extrabold">{formatVnd(line.price)}</b>
        </li>
      ))}
    </ul>
  );
}

/** Chọn số lượng của một món. */
export function Stepper({
  label,
  quantity,
  max,
  onChange,
}: {
  label: string;
  quantity: number;
  max: number;
  onChange: (by: number) => void;
}) {
  return (
    <span className="flex items-center gap-3">
      <Button
        type="button"
        size="icon"
        variant="secondary"
        aria-label={`Bớt ${label}`}
        disabled={quantity === 0}
        onClick={() => onChange(-1)}
      >
        <Minus aria-hidden="true" />
      </Button>
      <output
        aria-label={`Số lượng ${label}`}
        className="min-w-6 text-center text-xl font-extrabold tabular-nums"
      >
        {quantity}
      </output>
      <Button
        type="button"
        size="icon"
        variant="secondary"
        aria-label={`Thêm ${label}`}
        disabled={quantity >= max}
        onClick={() => onChange(1)}
      >
        <Plus aria-hidden="true" />
      </Button>
    </span>
  );
}

/** Cuống vé ghi tổng tiền. */
export function Receipt({ total, children }: { total: number; children?: ReactNode }) {
  return (
    <section
      aria-label="Hóa đơn"
      className="flex -rotate-1 flex-col gap-4 bg-secondary px-6 py-6 text-secondary-foreground md:px-7"
    >
      {children}
      <p className="m-0 flex flex-wrap items-end justify-between gap-2 border-dashed border-current not-first:border-t-[3px] not-first:pt-4">
        <span className="text-[1.0625rem]">Tổng cộng</span>
        <b className="text-4xl font-extrabold tracking-[-0.04em]">{formatVnd(total)}</b>
      </p>
    </section>
  );
}
