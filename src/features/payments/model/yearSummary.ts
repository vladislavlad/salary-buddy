import type { LocalDate, Payment, SickLeave, Vacation } from "@/shared/types";
import { dateToKey } from "@/shared/lib/utils";

export interface YearSummary {
  /** Карта "ключ даты → true" для дней отпуска в этом году (для подсветки в календаре). */
  vacationDays: Map<string, boolean>;
  /** Карта "ключ даты → true" для дней больничного в этом году (для подсветки в календаре). */
  sickLeaveDays: Map<string, boolean>;
  totalGross: number;
  totalNdfl: number;
  totalNet: number;
}

function daysInYear(absences: readonly { dates: LocalDate[] }[], year: number) {
  const days = new Map<string, boolean>();
  for (const absence of absences) {
    for (const date of absence.dates) {
      if (date.year === year) days.set(dateToKey(date), true);
    }
  }
  return days;
}

// Выплаты уже отобраны по году выплаты, отсутствия могут переходить через его границу.
export function calculateYearSummary(
  payments: readonly Payment[],
  vacations: readonly Vacation[],
  sickLeaves: readonly SickLeave[],
  year: number,
): YearSummary {
  let totalGross = 0;
  let totalNdfl = 0;
  for (const payment of payments) {
    if (payment.type === "surcharge") continue;
    totalGross += payment.fact ?? payment.gross;
    totalNdfl += payment.ndfl;
  }
  return {
    vacationDays: daysInYear(vacations, year),
    sickLeaveDays: daysInYear(sickLeaves, year),
    totalGross,
    totalNdfl,
    totalNet: totalGross - totalNdfl,
  };
}
