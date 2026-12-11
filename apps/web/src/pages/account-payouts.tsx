import { Link } from "react-router-dom";
import { ChevronLeft } from "lucide-react";
import { SellerAccountPanel, SellerPayoutList } from "@/components/finance/seller-payout-panel";

/** Tiền bán vé resale của tôi: tài khoản nhận tiền và các khoản chờ nhận. Cần đăng nhập. */
export function AccountPayoutsPage() {
  return (
    <section className="mx-auto flex max-w-[82rem] flex-col gap-6 px-4 py-12 md:px-8 md:py-20 xl:px-16">
      <Link
        to="/account"
        className="inline-flex w-fit items-center gap-1 rounded-full text-[0.9375rem] font-bold text-link no-underline outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/60"
      >
        <ChevronLeft aria-hidden="true" className="size-4" />
        Tài khoản
      </Link>
      <h1 className="m-0 text-5xl leading-[0.9] font-extrabold tracking-[-0.04em] md:text-7xl">
        Tiền bán vé <span className="font-serif font-medium text-emphasis italic">resale</span>
      </h1>
      <div className="grid gap-6 lg:grid-cols-2">
        <SellerAccountPanel />
        <SellerPayoutList />
      </div>
    </section>
  );
}
