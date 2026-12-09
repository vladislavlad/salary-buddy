import type { CalendarData } from "@/shared/types";
import { localDateToCalendarKey } from "@/shared/lib/utils";
import { localDate } from "@/shared/types/local-date";
import { generateFallbackCalendar } from "./calendar-fallback";

const calendars = import.meta.glob<string>("./xmlcalendar-data/*.xml", {
  eager: true,
  import: "default",
  query: "?raw",
});

export function getXmlCalendar(year: number): CalendarData | null {
  const xml = calendars[`./xmlcalendar-data/${year}.xml`];
  return xml === undefined ? null : parseXmlCalendar(xml, year);
}

function isElement(
  node: Element | undefined,
  tag: string,
  attributes: string[],
): node is Element {
  return (
    node?.tagName === tag &&
    node.namespaceURI === null &&
    Array.from(node.attributes).every(
      (attribute) =>
        attribute.namespaceURI === null && attributes.includes(attribute.name),
    )
  );
}

export function parseXmlCalendar(
  xml: string,
  year: number,
): CalendarData | null {
  if (xml.length > 16_384) return null;

  // Допускаем только декларацию UTF-8. DTD, сущности и инструкции XML отсекаем до парсинга.
  const content = xml
    .trimStart()
    .replace(/^<\?xml version="1\.0" encoding="UTF-8"\?>/, "");
  if (/<[!?]|&/.test(content)) return null;

  const { documentElement: root } = new DOMParser().parseFromString(
    content,
    "application/xml",
  );
  if (
    !isElement(root, "calendar", ["year", "lang", "country", "date"]) ||
    root.getAttribute("year") !== String(year) ||
    root.getAttribute("lang") !== "ru" ||
    (root.getAttribute("country") ?? "ru") !== "ru" ||
    root.children.length !== 2
  )
    return null;

  const [holidays, days] = root.children;
  if (
    !isElement(holidays, "holidays", []) ||
    !Array.from(holidays.children).every(
      (node) =>
        isElement(node, "holiday", ["id", "title"]) && !node.hasChildNodes(),
    ) ||
    !isElement(days, "days", []) ||
    days.children.length === 0 ||
    days.children.length > 366
  )
    return null;

  const exceptions = new Map<string, number>();
  for (const node of days.children) {
    if (!isElement(node, "day", ["d", "t", "h", "f"]) || node.hasChildNodes())
      return null;

    const dateParts = /^(\d{2})\.(\d{2})$/.exec(node.getAttribute("d") ?? "");
    const type = node.getAttribute("t");
    if (!dateParts || (type !== "1" && type !== "2" && type !== "3"))
      return null;

    const month = Number(dateParts[1]);
    const day = Number(dateParts[2]);
    if (
      month < 1 ||
      month > 12 ||
      day < 1 ||
      day > localDate(year, month, 1).daysInMonth
    )
      return null;

    const date = localDate(year, month, day);
    const key = localDateToCalendarKey(date);
    if (exceptions.has(key)) return null;

    // В XMLCalendar особые нерабочие дни этих лет помечены ссылками на указы. Субботы и воскресенья сохраняем выходными.
    const holidayId = node.getAttribute("h") ?? "";
    const isSpecialDay =
      (year === 2020 && /^(9|1[0-3])$/.test(holidayId)) ||
      (year === 2021 && /^(9|10)$/.test(holidayId));
    const code =
      type === "1" && isSpecialDay && date.dayOfWeek <= 5
        ? 4
        : { "1": 1, "2": 2, "3": 0 }[type];
    exceptions.set(key, code);
  }

  const calendar = generateFallbackCalendar(year);
  for (const [key, code] of exceptions) calendar.set(key, code);
  return calendar;
}
