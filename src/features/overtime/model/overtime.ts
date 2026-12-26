import { Temporal } from "@js-temporal/polyfill";
import { isDayOff } from "@/features/calendar/model/calendar";
import type { CalendarData, LocalDate } from "@/shared/types";
import { z } from "zod";
import { MAX_DISPLAY_YEAR, MIN_DISPLAY_YEAR } from "@/shared/lib/yearSettings";
import { LocalDateSchema } from "@/shared/types/local-date";

// Значение 1 означает применение минимальных ставок по ТК РФ.
export const OVERTIME_MULTIPLIERS = [1, 2, 3] as const;

export const OvertimeInputSchema = z.object({
  date: LocalDateSchema.refine(
    (date) => date.year >= MIN_DISPLAY_YEAR && date.year <= MAX_DISPLAY_YEAR,
    `Выберите дату с ${MIN_DISPLAY_YEAR} по ${MAX_DISPLAY_YEAR} год`,
  ),
  hours: z.number().finite().positive().max(24),
  multiplier: z.union([z.literal(1), z.literal(2), z.literal(3)]),
});

export const OvertimeSchema = OvertimeInputSchema.extend({
  id: z.string(),
});

export type OvertimeInput = z.infer<typeof OvertimeInputSchema>;
export type Overtime = z.infer<typeof OvertimeSchema>;

export function overtimeDayError(
  entries: readonly OvertimeInput[],
): string | null {
  const totals = new Map<string, number>();
  for (const { date, hours } of entries) {
    const day = date.toString();
    const total = (totals.get(day) ?? 0) + hours;
    // Например, 0,1 + 16,1 + 7,8 даёт 24,000000000000004.
    if (total - 24 > 1e-10) {
      return `За ${date.toLocaleString("ru-RU")} нельзя указать больше 24 часов переработки`;
    }
    totals.set(day, total);
  }
  return null;
}

export interface OvertimeRates {
  atOneAndHalf: number;
  atDouble: number;
  atTriple: number;
  dayOff: boolean;
  dayHours: number;
  yearHours: number;
}

// Порядок записей одного дня задаёт порядок часов внутри смены.
// Ставка договора может повысить оплату, но не снизить минимум по ТК.
export function overtimeRates(
  entries: readonly Overtime[],
  calendars: ReadonlyMap<number, CalendarData>,
): Map<string, OvertimeRates> {
  const rates = new Map<string, OvertimeRates>();
  let previous: LocalDate | undefined;
  let dayHours = 0;
  let yearHours = 0;
  const sorted = [...entries].sort((a, b) =>
    Temporal.PlainDate.compare(a.date, b.date),
  );

  for (const { id, date, hours, multiplier } of sorted) {
    const calendar = calendars.get(date.year);
    if (!calendar) continue;
    if (previous?.year !== date.year) yearHours = 0;
    if (!previous?.equals(date)) dayHours = 0;
    previous = date;

    // Ст. 153: работа сверх нормы в выходной не входит в часы ст. 152.
    const dayOff = isDayOff(date, calendar);
    const annualLimitApplies =
      Temporal.PlainDate.compare(date, "2026-09-01") >= 0;
    const atOneAndHalf =
      dayOff || multiplier >= 2
        ? 0
        : Math.max(
            0,
            Math.min(
              hours,
              2 - dayHours,
              annualLimitApplies ? 120 - yearHours : hours,
            ),
          );
    const atTriple = multiplier === 3 ? hours : 0;
    dayHours += hours;
    if (!dayOff) yearHours += hours;
    rates.set(id, {
      atOneAndHalf,
      atDouble: hours - atOneAndHalf - atTriple,
      atTriple,
      dayOff,
      dayHours,
      yearHours,
    });
  }
  return rates;
}
