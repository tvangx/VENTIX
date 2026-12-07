import { Link, useParams } from "react-router-dom";
import { ChevronLeft } from "lucide-react";
import { PayoutBreakdown } from "@/components/finance/payout-breakdown";
import { useOrgPayout } from "@/lib/finance/payouts";
import { QueryState } from "../admin/admin-layout";
import { useOrganizer } from "./organizer-context";

/** Chi tiết một đợt quyết toán của ban tổ chức. */
export function OrganizerPayoutDetailPage() {
  const { organizerId } = useOrganizer();
  const { id = "" } = useParams();
  const payout = useOrgPayout(organizerId, id);
  return (
    <div className="flex w-full flex-col gap-6">
      <Link
        to="/organizer/payouts"
        className="inline-flex w-fit items-center gap-1 rounded-full text-[0.9375rem] font-bold text-link no-underline outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/60"
      >
        <ChevronLeft aria-hidden="true" className="size-4" />
        Quyết toán
      </Link>
      <h1 className="m-0 text-[2.5rem] leading-[0.95] font-extrabold tracking-[-0.05em] md:text-[3.5rem]">
        Đợt <span className="font-serif font-medium text-emphasis italic">quyết toán</span>
      </h1>
      <QueryState query={payout}>{(data) => <PayoutBreakdown payout={data} />}</QueryState>
    </div>
  );
}
