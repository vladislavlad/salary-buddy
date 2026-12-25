import { Temporal } from "@js-temporal/polyfill";
import { generateFallbackCalendar } from "@/features/calendar/model/calendar-fallback";
import { isDayOff } from "@/features/calendar/model/calendar";
import {
  overtimeRates,
  type Overtime,
} from "@/features/overtime/model/overtime";
import { localDateToCalendarKey } from "@/shared/lib/utils";
import type { CalendarData, LocalDate } from "@/shared/types";
import { getCoefficientForDate } from "./regionalCoefficient";
import { getSalaryForDate } from "./salary";
import { getSurchargeForDate } from "./surcharge";
import type { BuildSalaryParams, RawEvent } from "./types";

function monthlyHours(start: LocalDate, calendar: CalendarData): number {
  let hours = 0;
  for (let day = 1; day <= start.daysInMonth; day++) {
    const date = start.with({ day });
    if (isDayOff(date, calendar)) continue;
    hours += calendar.get(localDateToCalendarKey(date)) === 2 ? 7 : 8;
  }
  return hours;
}

export function buildOvertimeEvents(
  overtime: readonly Overtime[],
  salaryEvents: readonly RawEvent[],
  calendarsByYear: BuildSalaryParams["calendarsByYear"],
  sortedChanges: BuildSalaryParams["sortedChanges"],
  sortedCoefficients: NonNullable<
    BuildSalaryParams["sortedRegionalCoefficientChanges"]
  >,
  sortedSurcharges: BuildSalaryParams["sortedSurchargeChanges"],
): RawEvent[] {
  if (overtime.length === 0) return [];

  const payouts = new Map<string, RawEvent>();
  const bonuses = new Map<string, number>();
  for (const event of salaryEvents) {
    const month = event.accrualDate?.toString();
    if (!month) continue;
    if (event.type === "salary") payouts.set(month, event);
    if (event.type === "bonus") {
      const amount = event.grossKop - (event.rcKop ?? 0);
      bonuses.set(month, (bonuses.get(month) ?? 0) + amount);
    }
  }

  const rates = overtimeRates(overtime, calendarsByYear);
  const norms = new Map<string, number>();
  const weightedByDay = new Map<string, number>();
  const events: RawEvent[] = [];
  for (const entry of overtime) {
    const calendar = calendarsByYear.get(entry.date.year);
    const rate = rates.get(entry.id);
    const salaryKop = getSalaryForDate(entry.date, sortedChanges);
    if (!rate || !calendar || salaryKop <= 0) continue;

    const monthStart = entry.date.with({ day: 1 });
    const key = monthStart.toString();
    const payout = payouts.get(key);
    if (!payout) continue;
    const norm = norms.get(key) ?? monthlyHours(monthStart, calendar);
    norms.set(key, norm);
    if (norm === 0) continue;

    const weightedHours =
      rate.atOneAndHalf * 1.5 + rate.atDouble * 2 + rate.atTriple * 3;
    const monthlyBase =
      salaryKop +
      getSurchargeForDate(entry.date, sortedSurcharges) +
      (bonuses.get(key) ?? 0);
    // Округляем накопленный итог дня, чтобы дробление смены не меняло оплату.
    const day = entry.date.toString();
    const before = weightedByDay.get(day) ?? 0;
    const after = before + weightedHours;
    weightedByDay.set(day, after);
    const percent = getCoefficientForDate(entry.date, sortedCoefficients);
    const earned = (hours: number, pct: number) =>
      Math.round((monthlyBase * hours * (100 + pct)) / (norm * 100));
    const grossKop = earned(after, percent) - earned(before, percent);
    const baseKop = earned(after, 0) - earned(before, 0);
    if (grossKop === 0) continue;

    // После досрочной выдачи декабрьской зарплаты работа ещё возможна.
    // Не ставим доплату раньше самих часов.
    let date = payout.date;
    if (Temporal.PlainDate.compare(date, entry.date) < 0) {
      date = entry.date;
      let current = calendar;
      while (isDayOff(date, current)) {
        date = date.add({ days: 1 });
        if (date.dayOfYear === 1) {
          current =
            calendarsByYear.get(date.year) ??
            generateFallbackCalendar(date.year);
        }
      }
    }
    events.push({
      sourceId: entry.id,
      type: "overtime",
      date,
      grossKop,
      salaryAmountKop: salaryKop,
      ...(percent > 0
        ? {
            regionalCoefficientPercent: percent,
            rcKop: grossKop - baseKop,
          }
        : {}),
      accrualDate: monthStart,
    });
  }
  return events;
}
