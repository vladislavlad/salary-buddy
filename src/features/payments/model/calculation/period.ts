import type { CalendarData, RegionalCoefficientChange, SalaryChange } from "@/shared/types";
import type { LocalDate } from "@/shared/types/local-date";
import { localDate as ld } from "@/shared/types/local-date";
import { isDayOff } from "@/features/calendar/model/calendar";
import { dateToKey } from "@/shared/lib/utils";
import { divideRound } from "@/shared/lib/money";
import { getSalaryForDate } from "./salary";
import { getCoefficientForDate } from "./regionalCoefficient";

export function getWorkdaysInRange(
  year: number,
  month: number,
  startDay: number,
  endDay: number,
  calendarData: CalendarData,
): LocalDate[] {
  const result: LocalDate[] = [];
  for (let d = startDay; d <= endDay; d++) {
    const date = ld(year, month, d);
    if (!isDayOff(date, calendarData)) {
      result.push(date);
    }
  }
  return result;
}

export function calculatePeriodGross(
  year: number,
  month: number,
  startDay: number,
  endDay: number,
  absenceDaysSet: Set<string>,
  calendarData: CalendarData,
  sortedChanges: readonly SalaryChange[],
  sortedCoefficients?: readonly RegionalCoefficientChange[],
): { grossNumerator: number; rcNumerator: number; percent?: number } {
  const workdays = getWorkdaysInRange(
    year,
    month,
    startDay,
    endDay,
    calendarData,
  );
  let grossNumerator = 0;
  let rcNumerator = 0;
  const rates = new Set<number>();

  for (const day of workdays) {
    if (absenceDaysSet.has(dateToKey(day))) continue;

    const salaryKop = getSalaryForDate(day, sortedChanges);
    if (salaryKop <= 0) continue;

    const pct = getCoefficientForDate(day, sortedCoefficients ?? []);
    rates.add(pct);
    grossNumerator += salaryKop * (100 + pct);
    rcNumerator += salaryKop * pct;
  }

  return {
    grossNumerator,
    rcNumerator,
    percent: rates.size === 1 ? rates.values().next().value : undefined,
  };
}

export function calculateByWorkedDays(
  advanceGrossKop: number,
  salaryGrossKop: number,
): { advance: number; salary: number } {
  return {
    advance: Math.max(0, advanceGrossKop),
    salary: Math.max(0, salaryGrossKop),
  };
}

export function calculateFiftyFifty(monthGrossKop: number): {
  advance: number;
  salary: number;
} {
  const half = divideRound(monthGrossKop, 2);
  return {
    advance: half,
    salary: monthGrossKop - half,
  };
}
