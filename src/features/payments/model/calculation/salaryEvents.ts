import { generateFallbackCalendar } from "@/features/calendar/model/calendar-fallback";
import { PAYMENT_DAYS_ERROR, validPaymentDays } from "@/shared/types/salary";
import type { Bonus } from "@/shared/types/bonus";
import { localDate as ld } from "@/shared/types/local-date";
import { divideRound } from "@/shared/lib/money";
import { dateToKey } from "@/shared/lib/utils";
import {
  findPreviousWorkday,
  countWorkdays,
} from "@/features/calendar/model/calendar";
import type { BuildSalaryParams, RawEvent, MonthPaymentDates } from "./types";
import { getSalaryForDate } from "./salary";
import { calculatePeriodSurcharge } from "./surcharge";
import { getCoefficientForDate, rcPartOfGrossKop } from "./regionalCoefficient";
import {
  calculatePeriodGross,
  calculateByWorkedDays,
  calculateFiftyFifty,
} from "./period";

export function buildSalaryEvents(params: BuildSalaryParams): {
  events: RawEvent[];
  paymentDatesByMonth: Map<string, MonthPaymentDates>;
} {
  const {
    settings,
    sortedChanges,
    sortedSurchargeChanges,
    sortedRegionalCoefficientChanges,
    vacations,
    sickLeaves,
    calendarsByYear,
    minYear,
    maxYear,
  } = params;

  const events: RawEvent[] = [];
  const paymentDatesByMonth = new Map<string, MonthPaymentDates>();

  if (!validPaymentDays(settings)) throw new Error(PAYMENT_DAYS_ERROR);
  const firstDate = sortedChanges[0]!.effectiveDate;
  for (let year = Math.max(minYear, firstDate.year); year <= maxYear; year++) {
    const calendarData = calendarsByYear.get(year) ?? null;
    if (!calendarData) continue;

    const startMonth =
      sortedChanges[0]!.effectiveDate.year === year
        ? sortedChanges[0]!.effectiveDate.month
        : 1;

    for (let month = startMonth; month <= 12; month++) {
      const totalWorkdaysInMonth = countWorkdays(
        ld(year, month, 1),
        ld(year, month, ld(year, month, 1).daysInMonth),
        calendarData,
      );

      const absenceDaysSet = new Set<string>();
      for (const v of vacations) {
        for (const d of v.dates) {
          if (d.year === year && d.month === month) {
            absenceDaysSet.add(dateToKey(d));
          }
        }
      }
      for (const sl of sickLeaves) {
        for (const d of sl.dates) {
          if (d.year === year && d.month === month) {
            absenceDaysSet.add(dateToKey(d));
          }
        }
      }

      const lastDayOfMonth = ld(year, month, 1).daysInMonth;

      const firstHalf = calculatePeriodGross(
        year,
        month,
        1,
        Math.min(15, lastDayOfMonth),
        absenceDaysSet,
        calendarData,
        sortedChanges,
        sortedRegionalCoefficientChanges,
      );

      const secondHalf = calculatePeriodGross(
        year,
        month,
        16,
        lastDayOfMonth,
        absenceDaysSet,
        calendarData,
        sortedChanges,
        sortedRegionalCoefficientChanges,
      );

      let advanceGrossKop: number;
      let salaryGrossKop: number;
      // Округляем за месяц и за аванс. Остаток до копейки входит в зарплату.
      const divisor = totalWorkdaysInMonth * 100;
      const monthGrossKop = divideRound(
        firstHalf.grossNumerator + secondHalf.grossNumerator,
        divisor,
      );
      const monthRc = divideRound(
        firstHalf.rcNumerator + secondHalf.rcNumerator,
        divisor,
      );
      const firstGross = divideRound(firstHalf.grossNumerator, divisor);
      let advanceRc = divideRound(firstHalf.rcNumerator, divisor);
      let salaryRc = monthRc - advanceRc;
      let advancePercent = firstHalf.percent;
      let salaryPercent = secondHalf.percent;

      const hasFirstPeriod =
        year !== firstDate.year ||
        month !== firstDate.month ||
        firstDate.day <= 15;
      if (settings.distribution === "fifty-fifty" && hasFirstPeriod) {
        const rc = calculateFiftyFifty(monthRc);
        advanceRc = rc.advance;
        salaryRc = rc.salary;
        // У смешанной выплаты нет единой ставки для отображения.
        if (!firstHalf.grossNumerator) advancePercent = salaryPercent;
        if (!secondHalf.grossNumerator) salaryPercent = advancePercent;
        if (advancePercent !== salaryPercent) {
          advancePercent = undefined;
          salaryPercent = undefined;
        }
        const result = calculateFiftyFifty(monthGrossKop);
        advanceGrossKop = result.advance;
        salaryGrossKop = result.salary;
      } else {
        const result = calculateByWorkedDays(
          firstGross,
          monthGrossKop - firstGross,
        );
        advanceGrossKop = result.advance;
        salaryGrossKop = result.salary;
      }

      const surcharge = calculatePeriodSurcharge(
        year,
        month,
        year === firstDate.year && month === firstDate.month
          ? firstDate.day
          : 1,
        lastDayOfMonth,
        absenceDaysSet,
        totalWorkdaysInMonth,
        calendarData,
        sortedSurchargeChanges,
        sortedRegionalCoefficientChanges,
      );

      const advanceDate = ld(
        year,
        month,
        Math.min(settings.advancePaymentDay, lastDayOfMonth),
      );
      const adjustedAdvance = hasFirstPeriod
        ? findPreviousWorkday(advanceDate, calendarData, calendarsByYear)
        : null;

      // Включая декабрь. За пределами доступных лет известны только
      // федеральные праздники и обычные выходные.
      const salaryDate = ld(year, month, settings.salaryPaymentDay).add({
        months: 1,
      });
      const salaryCalendar =
        calendarsByYear.get(salaryDate.year) ??
        generateFallbackCalendar(salaryDate.year);
      const adjustedSalary = findPreviousWorkday(
        salaryDate,
        salaryCalendar,
        calendarsByYear,
      );

      paymentDatesByMonth.set(`${year}-${String(month).padStart(2, "0")}`, {
        advanceDate: adjustedAdvance,
        salaryDate: adjustedSalary,
      });

      const monthSalaryKop = getSalaryForDate(
        hasFirstPeriod ? ld(year, month, 15) : firstDate,
        sortedChanges,
      );

      // Месяц начисления – рабочий месяц (year, month), независимо от того,
      // в каком месяце фактически выплачены аванс/зарплата.
      const accrualDate = ld(year, month, 1);

      if (adjustedAdvance) {
        events.push({
          sourceId: `sal:${year}:${String(month).padStart(2, "0")}:a`,
          date: adjustedAdvance,
          originalDate: advanceDate,
          type: "advance",
          grossKop: advanceGrossKop,
          salaryAmountKop: monthSalaryKop,
          regionalCoefficientPercent: advancePercent || undefined,
          rcKop: advanceRc || undefined,
          month,
          accrualDate,
        });
      }

      events.push({
        sourceId: `sal:${year}:${String(month).padStart(2, "0")}:b`,
        date: adjustedSalary,
        originalDate: salaryDate,
        type: "salary",
        grossKop: salaryGrossKop,
        salaryAmountKop: monthSalaryKop,
        regionalCoefficientPercent: salaryPercent || undefined,
        rcKop: salaryRc || undefined,
        month,
        accrualDate,
      });

      if (surcharge.grossKop > 0) {
        events.push({
          sourceId: `sur:${year}:${String(month).padStart(2, "0")}`,
          date: adjustedSalary,
          type: "surcharge",
          grossKop: surcharge.grossKop,
          salaryAmountKop: 0,
          rcKop: surcharge.rcKop || undefined,
          month,
          accrualDate,
        });
      }
    }
  }

  return { events, paymentDatesByMonth };
}

export function addBonusEvents(
  bonuses: Bonus[],
  sortedChanges: BuildSalaryParams["sortedChanges"],
  sortedCoefficients: BuildSalaryParams["sortedRegionalCoefficientChanges"],
  minYear: number,
  maxYear: number,
): RawEvent[] {
  const bonusEvents: RawEvent[] = [];
  for (const b of bonuses) {
    const bonusDate = b.date;
    if (bonusDate.year < minYear || bonusDate.year > maxYear) continue;

    const salaryOnDateKop = getSalaryForDate(bonusDate, sortedChanges);
    if (b.type === "salaries" && salaryOnDateKop <= 0) continue;

    const baseGrossKop =
      b.type === "salaries" ? b.amount * salaryOnDateKop : b.amount;
    // Премия установлена без учёта РК – коэффициент применяется к базовой сумме.
    const percent = sortedCoefficients
      ? getCoefficientForDate(bonusDate, sortedCoefficients)
      : 0;
    const grossKop =
      percent > 0
        ? Math.round(baseGrossKop * (1 + percent / 100))
        : baseGrossKop;
    bonusEvents.push({
      sourceId: b.id,
      date: bonusDate,
      type: "bonus",
      grossKop,
      salaryAmountKop: b.type === "salaries" ? salaryOnDateKop : 0,
      ...(percent > 0
        ? {
            regionalCoefficientPercent: percent,
            rcKop: rcPartOfGrossKop(grossKop, percent) || undefined,
          }
        : {}),
      // Премия начисляется в месяце своей даты.
      accrualDate: ld(bonusDate.year, bonusDate.month, 1),
    });
  }
  return bonusEvents;
}
