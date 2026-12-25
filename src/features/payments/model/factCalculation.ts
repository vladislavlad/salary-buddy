import { z } from "zod";
import type { Payment } from "@/shared/types";
import {
  grossFromNet,
  type GrossFromNetRcOptions,
} from "./calculation/netGross";
import { effectiveRcGross, usesSeparateRcBase } from "./calculation/rcTax";

export const FactNetSchema = z
  .string()
  .trim()
  .regex(/^(?:\d+|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)(?:[.,]\d{1,2})?$/)
  .transform((value) => {
    const [rubles, kopecks = ""] = value.replace(/\s/g, "").split(/[.,]/);
    return Number(rubles + kopecks.padEnd(2, "0"));
  })
  .pipe(z.number().int().positive().safe());

export function getFactCalculationContext(payment: Payment) {
  if (payment.type === "surcharge" || payment.type === "sick-leave-sfr") {
    return { noNdfl: true as const };
  }

  const effectiveGross = payment.net + payment.ndfl;
  const plannedRcKop = payment.rcGross ?? 0;
  const separateRcBase = usesSeparateRcBase(payment.date.year, payment.type);
  const effectiveRc = separateRcBase
    ? effectiveRcGross(effectiveGross, payment.gross, plannedRcKop)
    : 0;
  const previousRcAccumulatedKop =
    (payment.yearToDateRcGross ?? 0) - effectiveRc;
  const priorYtdGrossKop =
    payment.yearToDateGross - effectiveGross - previousRcAccumulatedKop;
  const rc: GrossFromNetRcOptions = {
    plannedGrossKop: payment.gross,
    plannedRcKop,
    previousRcAccumulatedKop,
    separateRcBase,
  };
  return {
    noNdfl: false as const,
    priorYtdGrossKop,
    year: payment.date.year,
    rc,
  };
}

export function factGrossFromNet(payment: Payment, netKop: number): number {
  const context = getFactCalculationContext(payment);
  return context.noNdfl
    ? netKop
    : grossFromNet(netKop, context.priorYtdGrossKop, context.year, context.rc);
}
