/**
 * T-406: Tính phí nền tảng trên doanh thu thuần (net) bằng BigInt, làm tròn half-up.
 * Tỷ lệ chính xác tối đa 4 chữ số thập phân (1 basis point = 0.0001).
 */
export function parseRateBasisPoints(rate: number, label = "Platform fee rate"): bigint {
  const basisPoints = Math.round(rate * 10000);
  if (
    !Number.isFinite(rate) ||
    rate < 0 ||
    rate > 1 ||
    Math.abs(basisPoints / 10000 - rate) > 1e-12
  ) {
    throw new Error(`${label} must be between 0 and 1 with at most four decimals`);
  }
  return BigInt(basisPoints);
}

export function splitPlatformFee(netVnd: bigint, rate: number) {
  if (netVnd < 0n) throw new Error("Net amount must be non-negative");
  const bps = parseRateBasisPoints(rate);
  const platformFee = (netVnd * bps + 5000n) / 10000n;
  return {
    net: netVnd,
    platformFee,
    organizerShare: netVnd - platformFee,
  };
}

export interface FeeAllocationInput {
  id: string;
  netVnd: bigint;
}

export interface FeeAllocationRow {
  id: string;
  netVnd: bigint;
  platformFeeVnd: bigint;
  organizerShareVnd: bigint;
}

/**
 * Phân bổ tổng phí nền tảng xuống từng dòng doanh thu theo phương pháp largest-remainder xác định.
 * Đảm bảo sum(platformFeeVnd) === total.platformFee và mỗi dòng có platformFee + organizerShare === net.
 */
export function allocatePlatformFee(
  items: readonly FeeAllocationInput[],
  rate: number,
): {
  totalNetVnd: bigint;
  totalPlatformFeeVnd: bigint;
  totalOrganizerShareVnd: bigint;
  allocations: FeeAllocationRow[];
} {
  const bps = parseRateBasisPoints(rate);
  let totalNetVnd = 0n;
  for (const item of items) {
    if (item.netVnd < 0n) throw new Error("Item net amount must be non-negative");
    totalNetVnd += item.netVnd;
  }
  const total = splitPlatformFee(totalNetVnd, rate);
  const working = items.map((item) => {
    const numerator = item.netVnd * bps;
    const floorFee = numerator / 10000n;
    const remainder = numerator % 10000n;
    return {
      id: item.id,
      netVnd: item.netVnd,
      platformFeeVnd: floorFee,
      remainder,
    };
  });
  let assignedFee = 0n;
  for (const w of working) assignedFee += w.platformFeeVnd;
  let leftover = total.platformFee - assignedFee;

  if (leftover > 0n) {
    const ranked = working
      .map((w, idx) => ({ idx, id: w.id, remainder: w.remainder }))
      .filter((r) => r.remainder > 0n)
      .sort((a, b) => {
        if (a.remainder !== b.remainder) return a.remainder > b.remainder ? -1 : 1;
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
      });
    for (const r of ranked) {
      if (leftover === 0n) break;
      working[r.idx].platformFeeVnd += 1n;
      leftover -= 1n;
    }
  }
  if (leftover !== 0n) throw new Error("Failed to allocate platform fee exactly");

  const allocations: FeeAllocationRow[] = working.map((w) => ({
    id: w.id,
    netVnd: w.netVnd,
    platformFeeVnd: w.platformFeeVnd,
    organizerShareVnd: w.netVnd - w.platformFeeVnd,
  }));

  return {
    totalNetVnd,
    totalPlatformFeeVnd: total.platformFee,
    totalOrganizerShareVnd: total.organizerShare,
    allocations,
  };
}
