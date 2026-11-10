import type { PaymentType } from "@/shared/types";
import { getYearSettings } from "@/shared/lib/yearSettings";

const AVERAGE_EARNINGS_PAYMENT_TYPES = new Set<PaymentType>([
  "vacation",
  "sick-leave",
  "sick-leave-topup",
]);

export function usesSeparateRcBase(year: number, type: PaymentType): boolean {
  const category = AVERAGE_EARNINGS_PAYMENT_TYPES.has(type)
    ? "averageEarnings"
    : "salary";
  return getYearSettings(year).rcSeparateBase[category];
}

export function effectiveRcGross(
  grossKop: number,
  plannedGrossKop: number,
  plannedRcKop: number,
): number {
  return plannedRcKop > 0 && plannedGrossKop > 0
    ? Math.round((grossKop * plannedRcKop) / plannedGrossKop)
    : 0;
}
