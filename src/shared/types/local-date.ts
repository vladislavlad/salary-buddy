import { Temporal } from "@js-temporal/polyfill";
import { z } from "zod";

export type LocalDate = Temporal.PlainDate;

/** Zod-схема: строка "YYYY-MM-DD" или готовый PlainDate → PlainDate. */
export const LocalDateSchema = z.union([
  z.instanceof(Temporal.PlainDate),
  z.string().transform((s, ctx) => {
    try {
      return Temporal.PlainDate.from(s);
    } catch {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Некорректная дата",
      });
      return z.NEVER;
    }
  }),
]);

/** Создаёт PlainDate из year/month/day (month 1-based). */
export function localDate(year: number, month: number, day: number): LocalDate {
  return Temporal.PlainDate.from({ year, month, day });
}

/** Текущая дата. */
export const today = () => Temporal.Now.plainDateTimeISO().toPlainDate();

/** Конвертирует PlainDate → Date (для date-fns форматирования в UI). */
export function localToDate(ld: LocalDate): Date {
  const date = new Date(0);
  date.setHours(12, 0, 0, 0);
  date.setFullYear(ld.year, ld.month - 1, ld.day);
  return date;
}
