import type { CalendarData } from "@/shared/types";
import type { LocalDate } from "@/shared/types/local-date";
import { localDate as ld } from "@/shared/types/local-date";
import { Temporal } from "@js-temporal/polyfill";
import { localDateToCalendarKey } from "@/shared/lib/utils";
import { getYearHolidays } from "@/shared/lib/yearSettings";
import { generateFallbackCalendar } from "./calendar-fallback";
import { isdayoffFetch } from "./isdayoff-fetch";
import { getXmlCalendar } from "./xmlcalendar";

/** Результат загрузки календаря с метаданными об источнике. */
export interface FetchCalendarResult {
  data: CalendarData;
  isFallback: boolean;
}

/**
 * Загружает календарь за год из XMLCalendar, затем пробует isdayoff.ru.
 * Если ни один источник не дал данных, генерирует резервный календарь.
 * Пост-обработка: в режиме «без учёта ковидных дней» код 4 заменяется на 0,
 * затем праздники года (yearSettings) накладываются кодом 8.
 */
export async function fetchCalendar(
  year: number,
  accountForCoronavirus: boolean,
): Promise<FetchCalendarResult> {
  const sourceData =
    getXmlCalendar(year) ?? (await isdayoffFetch(year).catch(() => null));
  const data = sourceData ?? generateFallbackCalendar(year);

  if (!accountForCoronavirus) {
    for (const [key, code] of data) {
      if (code === 4) data.set(key, 0);
    }
  }

  applyStatutoryHolidays(data, year);

  return { data, isFallback: sourceData === null };
}

/** Накладывает праздники года (yearSettings) на календарь: код 8 независимо от кода провайдера. */
function applyStatutoryHolidays(data: CalendarData, year: number): void {
  for (const [month, day] of getYearHolidays(year)) {
    data.set(localDateToCalendarKey(ld(year, month, day)), 8);
  }
}

/** Проверяет, является ли дата выходным или праздником (по данным API). */
export function isDayOff(date: LocalDate, calendarData: CalendarData): boolean {
  const code = calendarData.get(localDateToCalendarKey(date));
  return code === 1 || code === 8;
}

/** Находит ближайший рабочий день, смещаясь назад от указанной даты. */
export function findPreviousWorkday(
  date: LocalDate,
  calendarData: CalendarData,
  calendarsByYear?: ReadonlyMap<number, CalendarData>,
): LocalDate {
  let result = date;
  let calendar = calendarsByYear?.get(result.year) ?? calendarData;
  while (isDayOff(result, calendar)) {
    const previous = result.subtract({ days: 1 });
    if (previous.year !== result.year && calendarsByYear) {
      calendar =
        calendarsByYear.get(previous.year) ??
        generateFallbackCalendar(previous.year);
    }
    result = previous;
  }

  return result;
}

/** Отсчитывает N рабочих дней назад от указанной даты. */
export function countWorkdaysBack(
  n: number,
  fromDate: LocalDate,
  calendarData: CalendarData,
): LocalDate {
  let result = fromDate;
  let counted = 0;
  while (counted < n) {
    result = result.subtract({ days: 1 });
    if (!isDayOff(result, calendarData)) {
      counted++;
    }
  }
  return result;
}

/** Подсчитывает количество рабочих дней в диапазоне дат (включительно). */
export function countWorkdays(
  start: LocalDate,
  end: LocalDate,
  calendarData: CalendarData,
): number {
  let count = 0;
  let current = start;

  while (Temporal.PlainDate.compare(current, end) <= 0) {
    if (!isDayOff(current, calendarData)) {
      count++;
    }
    current = current.add({ days: 1 });
  }

  return count;
}

/** Проверяет, является ли дата официальным нерабочим праздничным днём по ст. 112 ТК РФ. */
export function isOfficialHoliday(
  date: LocalDate,
  calendarData: CalendarData,
): boolean {
  const code = calendarData.get(localDateToCalendarKey(date));
  return code === 8;
}

/** Вычисляет массив дат отпуска: N календарных дней от startDate, исключая официальные праздники. */
export function computeVacationDates(
  startDate: LocalDate,
  calendarDays: number,
  calendarData: CalendarData,
  nextCalendar?: CalendarData,
): LocalDate[] {
  if (calendarDays < 1 || calendarDays > 28) {
    throw new Error("Количество дней отпуска должно быть от 1 до 28");
  }

  const result: LocalDate[] = [];
  let current = startDate;

  while (result.length < calendarDays) {
    const calendar =
      current.year === startDate.year
        ? calendarData
        : (nextCalendar ?? calendarData);
    if (
      current.year !== startDate.year &&
      !calendar.has(localDateToCalendarKey(current))
    ) {
      throw new Error(`Календарь за ${current.year} год не загружен`);
    }
    if (!isOfficialHoliday(current, calendar)) {
      result.push(current);
    }
    current = current.add({ days: 1 });
  }

  return result;
}
