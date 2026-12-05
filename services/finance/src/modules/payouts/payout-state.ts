export const PAYOUT_STATUSES = [
  "PENDING_APPROVAL",
  "APPROVED",
  "ON_HOLD",
  "PAID",
  "REJECTED",
  "CANCELLED",
] as const;

export type PayoutStatus = (typeof PAYOUT_STATUSES)[number];

export const ACTIVE_PAYOUT_STATUSES: readonly PayoutStatus[] = [
  "PENDING_APPROVAL",
  "APPROVED",
  "ON_HOLD",
];

export const TERMINAL_PAYOUT_STATUSES: readonly PayoutStatus[] = ["PAID", "REJECTED", "CANCELLED"];

export function isActivePayoutStatus(status: string): boolean {
  return (ACTIVE_PAYOUT_STATUSES as readonly string[]).includes(status);
}

export function resolveReleaseHoldTarget(ledgerAccrued: boolean): "APPROVED" | "PENDING_APPROVAL" {
  return ledgerAccrued ? "APPROVED" : "PENDING_APPROVAL";
}

export function canTransitionPayout(
  from: PayoutStatus,
  to: PayoutStatus,
  ledgerAccrued: boolean,
): boolean {
  if (from === "PENDING_APPROVAL") {
    return to === "APPROVED" || to === "REJECTED" || to === "ON_HOLD" || to === "CANCELLED";
  }
  if (from === "APPROVED") {
    return to === "PAID" || to === "ON_HOLD" || to === "CANCELLED";
  }
  if (from === "ON_HOLD") {
    if (to === "CANCELLED") return true;
    return to === resolveReleaseHoldTarget(ledgerAccrued);
  }
  return false;
}
