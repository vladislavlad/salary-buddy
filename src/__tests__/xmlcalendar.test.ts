import { describe, expect, it, vi } from "vitest";
import { fetchCalendar } from "@/features/calendar/model/calendar";
import {
  getXmlCalendar,
  parseXmlCalendar,
} from "@/features/calendar/model/xmlcalendar";

function xml(days: string) {
  return `<calendar year="2027" lang="ru" country="ru"><holidays/><days>${days}</days></calendar>`;
}

describe("XMLCalendar", () => {
  it.each([2020, 2021, 2022, 2023, 2024, 2025, 2026, 2027])(
    "даёт календарь на весь %i год без похода в сеть",
    async (year) => {
      const fetch = vi
        .spyOn(globalThis, "fetch")
        .mockRejectedValue(new Error("Нет сети"));
      try {
        const result = await fetchCalendar(year, false);
        expect(result.isFallback).toBe(false);
        expect(result.data.size).toBe(year % 4 === 0 ? 366 : 365);
        expect(result.data.get(`${year}0101`)).toBe(8);
        expect(fetch).not.toHaveBeenCalled();
      } finally {
        fetch.mockRestore();
      }
    },
  );

  it("различает переносы, рабочие субботы и предпраздничные дни", () => {
    const result = getXmlCalendar(2027);
    expect(result?.get("20270220")).toBe(2);
    expect(result?.get("20270222")).toBe(1);
    expect(result?.get("20271105")).toBe(1);
    expect(result?.get("20271231")).toBe(1);
    expect(getXmlCalendar(2024)?.get("20240427")).toBe(0);
  });

  it.each([
    [2020, "20200330", "20200404"],
    [2021, "20210504", "20211030"],
  ] as const)(
    "сохраняет настройку ковидных дней в %i году",
    async (year, covid, weekend) => {
      expect((await fetchCalendar(year, true)).data.get(covid)).toBe(4);
      const { data } = await fetchCalendar(year, false);
      expect(data.get(covid)).toBe(0);
      expect(data.get(weekend)).toBe(1);
    },
  );

  it.each([
    ["DTD", `<!DOCTYPE calendar>${xml('<day d="02.22" t="1"/>')}`],
    [
      "инструкция XML",
      `<?xml-stylesheet href="example.xml"?>${xml('<day d="02.22" t="1"/>')}`,
    ],
    ["сущность", xml('<day d="02.22" t="&#49;"/>')],
    ["вложенный элемент", xml('<day d="02.22" t="1"><script/></day>')],
    ["атрибут обработчика", xml('<day d="02.22" t="1" onload="ignored"/>')],
    ["неверный год", xml('<day d="02.22" t="1"/>').replace("2027", "2026")],
    ["некорректная дата", xml('<day d="02.29" t="1"/>')],
    ["неизвестный тип дня", xml('<day d="02.22" t="9"/>')],
    ["повтор даты", xml('<day d="02.22" t="1"/><day d="02.22" t="2"/>')],
    ["обрезанный XML", xml('<day d="02.22" t="1"/>').slice(0, -4)],
    ["слишком большой XML", " ".repeat(16_384) + xml('<day d="02.22" t="1"/>')],
  ])("отклоняет данные, если найден %s", (_, input) => {
    expect(parseXmlCalendar(input, 2027)).toBeNull();
  });
});
