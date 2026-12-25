import { Temporal } from "@js-temporal/polyfill";
import type { Payment } from "@/shared/types";
import { calculateNdflForPayment } from "../ndfl";
import { effectiveRcGross, usesSeparateRcBase } from "./rcTax";
import { generatePaymentId } from "./paymentId";
import type { NdflPhaseParams } from "./types";

export function buildPaymentsWithNdfl(params: NdflPhaseParams): Payment[] {
  const { events, existingPayments, recalcFrom, factBySource, minYear } =
    params;

  // Если есть recalcFrom – сохраняем платежи до этой даты из existingPayments
  let preservedPreRecalc: Payment[] = [];
  let initialAccumulatedIncomeKop = 0;
  let initialRcAccumulatedIncomeKop = 0;
  let startYear = minYear - 1;

  if (recalcFrom && existingPayments.length > 0) {
    preservedPreRecalc = existingPayments.filter(
      (p) => Temporal.PlainDate.compare(p.date, recalcFrom) < 0,
    );
    if (preservedPreRecalc.length > 0) {
      const lastPre = preservedPreRecalc[preservedPreRecalc.length - 1]!;
      initialRcAccumulatedIncomeKop = lastPre.yearToDateRcGross ?? 0;
      // yearToDateGross хранит полный gross (основная база + часть РК).
      initialAccumulatedIncomeKop =
        lastPre.yearToDateGross - initialRcAccumulatedIncomeKop;
      startYear = lastPre.date.year;
    }
  }

  // Сортируем копию: входной массив аргументов не мутируем.
  const sortedEvents = [...events].sort((a, b) =>
    Temporal.PlainDate.compare(a.date, b.date),
  );

  const recalculatedPayments: Payment[] = [];
  let accumulatedIncomeKop = initialAccumulatedIncomeKop;
  let rcAccumulatedIncomeKop = initialRcAccumulatedIncomeKop;
  let currentYear = startYear;
  const idCounter = new Map<string, number>();

  for (const event of sortedEvents) {
    const eventYear = event.date.year;

    if (recalcFrom && Temporal.PlainDate.compare(event.date, recalcFrom) < 0) {
      continue;
    }

    if (eventYear !== currentYear) {
      accumulatedIncomeKop = 0;
      rcAccumulatedIncomeKop = 0;
      currentYear = eventYear;
    }

    const effectiveGrossKop =
      factBySource.get(event.sourceId) ?? event.grossKop;

    if (event.type === "surcharge") {
      recalculatedPayments.push({
        id: generatePaymentId(event.date, idCounter),
        sourceId: event.sourceId,
        date: event.date,
        type: "surcharge",
        salaryAmount: 0,
        gross: event.grossKop,
        ndfls: [],
        ndfl: 0,
        net: effectiveGrossKop,
        yearToDateGross: accumulatedIncomeKop + rcAccumulatedIncomeKop,
        yearToDateRcGross: rcAccumulatedIncomeKop,
        month: event.month,
      });
      continue;
    }

    // СФР часть больничного – без НДФЛ (СФР удержит самостоятельно).
    if (event.type === "sick-leave-sfr") {
      recalculatedPayments.push({
        id: generatePaymentId(event.date, idCounter),
        sourceId: event.sourceId,
        date: event.date,
        ...(event.originalDate ? { originalDate: event.originalDate } : {}),
        type: "sick-leave-sfr",
        salaryAmount: 0,
        gross: event.grossKop,
        ndfls: [],
        ndfl: 0,
        net: effectiveGrossKop,
        yearToDateGross: accumulatedIncomeKop + rcAccumulatedIncomeKop,
        yearToDateRcGross: rcAccumulatedIncomeKop,
      });
      continue;
    }

    // Часть РК пересчитывается пропорционально, если подтверждён фактический gross.
    const eventRcKop = event.rcKop ?? 0;
    const rcKop = effectiveRcGross(
      effectiveGrossKop,
      event.grossKop,
      eventRcKop,
    );
    const separateRcBase = usesSeparateRcBase(currentYear, event.type);

    const ndflResult = calculateNdflForPayment(
      effectiveGrossKop,
      accumulatedIncomeKop,
      currentYear,
      {
        rcKop,
        previousRcAccumulatedKop: rcAccumulatedIncomeKop,
        separateRcBase,
      },
    );

    const payment: Payment = {
      id: generatePaymentId(event.date, idCounter),
      sourceId: event.sourceId,
      date: event.date,
      ...(event.originalDate ? { originalDate: event.originalDate } : {}),
      type: event.type,
      salaryAmount: event.salaryAmountKop,
      ...(event.regionalCoefficientPercent !== undefined
        ? { regionalCoefficientPercent: event.regionalCoefficientPercent }
        : {}),
      gross: event.grossKop,
      rcGross: eventRcKop,
      ndfls: ndflResult.breakdown,
      ndfl: ndflResult.ndfl,
      net: effectiveGrossKop - ndflResult.ndfl,
      yearToDateGross:
        ndflResult.newAccumulatedIncome + ndflResult.newRcAccumulatedIncome,
      yearToDateRcGross: ndflResult.newRcAccumulatedIncome,
      ...(event.month !== undefined ? { month: event.month } : {}),
    };

    recalculatedPayments.push(payment);
    accumulatedIncomeKop = ndflResult.newAccumulatedIncome;
    rcAccumulatedIncomeKop = ndflResult.newRcAccumulatedIncome;
  }

  return [...preservedPreRecalc, ...recalculatedPayments];
}
