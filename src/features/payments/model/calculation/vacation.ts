import type { CalendarData, Vacation } from "@/shared/types";
import type { LocalDate } from "@/shared/types/local-date";
import { localDate as ld } from "@/shared/types/local-date";
import { Temporal } from "@js-temporal/polyfill";
import { findPreviousWorkday } from "@/features/calendar/model/calendar";
import { dateToKey } from "@/shared/lib/utils";
import { effectiveRcGross } from "./rcTax";
import { AVG_MONTH_DAYS } from "./types";
import type { IncomeRecord } from "./income";

export type { IncomeRecord } from "./income";

export function getIncomeForPeriod(
  fromDate: LocalDate,
  toDate: LocalDate,
  records: IncomeRecord[],
): number {
  let total = 0;

  for (const r of records) {
    if (
      Temporal.PlainDate.compare(r.accrualDate, fromDate) >= 0 &&
      Temporal.PlainDate.compare(r.accrualDate, toDate) < 0
    ) {
      total += r.factKop ?? r.grossKop;
    }
  }

  return total;
}

// Сумма частей РК в доходе расчётного периода (тот же период, что и getIncomeForPeriod).
export function getRcForPeriod(
  fromDate: LocalDate,
  toDate: LocalDate,
  records: IncomeRecord[],
): number {
  let total = 0;

  for (const r of records) {
    if (
      Temporal.PlainDate.compare(r.accrualDate, fromDate) >= 0 &&
      Temporal.PlainDate.compare(r.accrualDate, toDate) < 0
    ) {
      total += effectiveRcGross(r.factKop ?? r.grossKop, r.grossKop, r.rcKop ?? 0);
    }
  }

  return total;
}

// Длительность расчётного периода среднего заработка, месяцев.
const CALC_PERIOD_MONTHS = 12;

// m-й месяц расчётного периода, отсчитывая назад от месяца отпуска
// (m = 0 → месяц, предшествующий месяцу отпуска).
function calcPeriodMonth(
  vacStartYear: number,
  vacStartMonth: number,
  m: number,
): { year: number; month: number } {
  const monthNum = (vacStartMonth - 13 + m) % 12;
  const month = monthNum <= 0 ? monthNum + 12 : monthNum;
  return {
    year: month >= vacStartMonth ? vacStartYear - 1 : vacStartYear,
    month,
  };
}

export function calculateVacationPayment(
  vacation: Vacation,
  vacations: Vacation[],
  year: number,
  calendarData: CalendarData,
  paymentsForIncome: IncomeRecord[],
  calendarsByYear?: ReadonlyMap<number, CalendarData>,
): {
  grossKop: number;
  paymentDate: LocalDate;
  originalDate: LocalDate;
  /** Часть отпускных, относящаяся к РК, копейки (пропорционально доле РК в доходе периода). */
  rcKop?: number;
} | null {
  if (vacation.type !== "paid") return null;

  const datesInYear = vacation.dates.filter((d) => d.year === year);
  if (datesInYear.length <= 0) return null;

  const vacStartMonth = vacation.startDate.month;
  const vacStartYear = vacation.startDate.year;
  // Расчётный период – 12 календарных месяцев ДО месяца отпуска.
  // Для отпуска в фев 2025 это [фев 2024, фев 2025): месяц отпуска исключён,
  // прошлый год учитывается полностью.
  const periodEnd = ld(vacStartYear, vacStartMonth, 1);
  const periodStart = periodEnd.subtract({ months: CALC_PERIOD_MONTHS });

  // Отпускные за прошлые отпуска НЕ входят в доход (они не попадают в
  // paymentsForIncome), а отпускные дни исключаются из includedDays ниже –
  // поэтому отдельное вычитание отпускных из дохода не требуется.
  const includedIncomeKop = getIncomeForPeriod(
    periodStart,
    periodEnd,
    paymentsForIncome,
  );
  const includedRcKop = getRcForPeriod(periodStart, periodEnd, paymentsForIncome);

  const relevantVacations = vacations.filter((v) => {
    if (v.type !== "paid") return false;
    return v.dates.some(
      (d) =>
        Temporal.PlainDate.compare(d, periodStart) >= 0 &&
        Temporal.PlainDate.compare(d, periodEnd) < 0,
    );
  });

  let includedDays = 0;
  for (let m = 0; m < CALC_PERIOD_MONTHS; m++) {
    const { year: adjustedYear, month: adjustedMonth } = calcPeriodMonth(
      vacStartYear,
      vacStartMonth,
      m,
    );
    const monthDate = ld(adjustedYear, adjustedMonth, 1);
    const calDaysInMonth = monthDate.daysInMonth;

    const hasVacationInMonth = relevantVacations.some((v) =>
      v.dates.some(
        (d) => d.year === monthDate.year && d.month === monthDate.month,
      ),
    );

    if (!hasVacationInMonth) {
      includedDays += AVG_MONTH_DAYS;
    } else {
      const vacationDayKeys = new Set<string>();
      for (const v of relevantVacations) {
        for (const d of v.dates) {
          if (d.year === monthDate.year && d.month === monthDate.month) {
            vacationDayKeys.add(dateToKey(d));
          }
        }
      }

      let includedCalDays = 0;
      for (let d = 1; d <= calDaysInMonth; d++) {
        const dayDate = ld(monthDate.year, monthDate.month, d);
        if (!vacationDayKeys.has(dateToKey(dayDate))) {
          includedCalDays++;
        }
      }

      includedDays += (AVG_MONTH_DAYS / calDaysInMonth) * includedCalDays;
    }
  }

  if (includedDays <= 0 || includedIncomeKop <= 0) {
    return null;
  }

  const grossKop = Math.round(
    (includedIncomeKop / includedDays) * datesInYear.length,
  );

  if (grossKop <= 0) {
    return null;
  }

  // Между выплатой и началом всего отпуска оставляем три полных дня.
  const paymentDateRaw = vacation.startDate.subtract({ days: 4 });
  const adjustedPaymentDate = findPreviousWorkday(paymentDateRaw, calendarData, calendarsByYear);

  return {
    grossKop,
    paymentDate: adjustedPaymentDate,
    originalDate: paymentDateRaw,
    // Часть РК отпускных – пропорционально доле РК в доходе расчётного периода.
    rcKop:
      includedRcKop > 0
        ? Math.round((grossKop * includedRcKop) / includedIncomeKop)
        : undefined,
  };
}
