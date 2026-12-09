import type { CalendarData } from "@/shared/types";
import { localDate as ld } from "@/shared/types/local-date";
import { localDateToCalendarKey } from "@/shared/lib/utils";

const ISDAYOFF_BASE_URL = "https://isdayoff.ru/api/getdata";
const ISDAYOFF_TIMEOUT_MS = 30_000;

/** Разделяет официальные праздники (код 8) и выходные (код 1) в ответе API. */
const SEPARATE_HOLIDAY_AND_WEEKEND = 1;

/** Выделяет ковидные (карантинные) дни отдельным кодом 4 в ответе API. */
const SEPARATE_CORONAVIRUS_DAYS = 1;

// Коды дней из isdayoff.ru:
//   0 – рабочий день
//   1 – нерабочий день (выходной)
//   2 – сокращённый рабочий день
//   4 – ковидный (карантинный) день
//   8 – официальный праздник

/** Возвращает `null`, если API не предоставил полный календарь за год. */
export async function isdayoffFetch(year: number): Promise<CalendarData | null> {
  const url = `${ISDAYOFF_BASE_URL}?year=${year}&cc=ru&holiday=${SEPARATE_HOLIDAY_AND_WEEKEND}&covid=${SEPARATE_CORONAVIRUS_DAYS}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), ISDAYOFF_TIMEOUT_MS);

  let raw: string;
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) {
      throw new Error(`Не удалось загрузить календарь за ${year} год`);
    }

    raw = await response.text();
  } finally {
    clearTimeout(timeout);
  }

  const firstDay = ld(year, 1, 1);
  const digits = raw.replace(/\s/g, "");
  if (
    digits.length !== firstDay.daysInYear ||
    !/^[01248]+$/.test(digits) ||
    /^0+$/.test(digits)
  ) {
    return null;
  }

  const data = new Map<string, number>();

  for (let i = 0; i < digits.length; i++) {
    const date = firstDay.add({ days: i });
    data.set(localDateToCalendarKey(date), Number(digits.charAt(i)));
  }

  return data;
}
