import { describe, expect, it } from "vitest";
import {
  calculateAll,
  type CalculateAllInput,
} from "@/features/payments/model/calculation-engine";
import { isDayOff } from "@/features/calendar/model/calendar";
import {
  overtimeRates,
  type Overtime,
} from "@/features/overtime/model/overtime";
import { generateFallbackCalendar } from "@/features/calendar/model/calendar-fallback";
import { DEFAULT_SALARY_PAYMENT_SETTINGS } from "@/features/salary-payment-settings/model/defaultSalaryPaymentSettings";
import { localDate } from "@/shared/types/local-date";

const date = (month: number, day: number, year = 2026) =>
  localDate(year, month, day);
const aprilCalendar = generateFallbackCalendar(2026);
const input: CalculateAllInput = {
  settings: {
    ...DEFAULT_SALARY_PAYMENT_SETTINGS,
    salaryChanges: [
      { id: "sal:2026:01", effectiveDate: date(4, 1), amount: 22_000_000 },
      { id: "sal:2026:02", effectiveDate: date(4, 20), amount: 11_000_000 },
      { id: "sal:2026:03", effectiveDate: date(5, 1), amount: 33_000_000 },
    ],
  },
  bonuses: [],
  surcharges: [],
  vacations: [],
  sickLeaves: [],
  sickLeaveSettings: { enableTopUp: false, topUpDaysLimitPerYear: 20 },
  calendarsByYear: new Map([[2026, aprilCalendar]]),
};

function calculateOvertime(
  overtime: Overtime[],
  overrides: Partial<CalculateAllInput> = {},
) {
  return calculateAll({ ...input, overtime, ...overrides }).filter(
    (payment) => payment.type === "overtime",
  );
}

describe("Оплата переработок", () => {
  it("оплачивает 8 часов в выходной по двойной дневной ставке с окончательным расчётом месяца", () => {
    const overtime: Overtime = {
      id: "ot:weekend",
      date: date(4, 18),
      hours: 8,
      multiplier: 2,
    };
    const [payment] = calculateOvertime([overtime]);

    expect(payment).toMatchObject({
      sourceId: overtime.id,
      gross: 2_000_000,
      ndfl: 260_000,
      net: 1_740_000,
    });
    expect(payment?.date.toString()).toBe("2026-05-08");
  });

  it("после перенесённого аванса берёт следующую зарплату и оклад месяца работы", () => {
    const [payment] = calculateOvertime([
      { id: "ot:after-advance", date: date(4, 25), hours: 8, multiplier: 2 },
    ]);

    expect(payment?.date.toString()).toBe("2026-05-08");
    expect(payment?.gross).toBe(1_000_000);
    expect(payment?.salaryAmount).toBe(11_000_000);
  });

  it("учитывает дробные часы и договорную ставку, разделяя первые два часа на весь день", () => {
    const payments = calculateOvertime([
      { id: "ot:triple", date: date(4, 24), hours: 2.5, multiplier: 3 },
      { id: "ot:single", date: date(4, 24), hours: 1, multiplier: 1 },
    ]);

    expect(
      payments.map((payment) => [payment.date.toString(), payment.gross]),
    ).toEqual([
      ["2026-05-08", 468_750],
      ["2026-05-08", 125_000],
    ]);
  });

  it("платит за работу 31 декабря вместе с зарплатой за декабрь в январе", () => {
    const [payment] = calculateOvertime(
      [
        {
          id: "ot:december",
          date: date(12, 31, 2025),
          hours: 8,
          multiplier: 2,
        },
      ],
      {
        settings: {
          ...input.settings,
          salaryChanges: [
            {
              id: "sal:2025:01",
              effectiveDate: date(12, 1, 2025),
              amount: 10_000_000,
            },
          ],
        },
        calendarsByYear: new Map([
          [2025, generateFallbackCalendar(2025)],
          [2026, aprilCalendar],
        ]),
      },
    );
    expect(payment?.date.toString()).toBe("2026-01-09");
  });

  it("не начисляет переработку, если на дату работы ещё не задан оклад", () => {
    const payments = calculateOvertime([
      { id: "ot:no-salary", date: date(3, 28), hours: 8, multiplier: 2 },
    ]);
    expect(payments).toEqual([]);
  });
});

it("общие первые два часа в один день и новая квота на следующий рабочий день", () => {
  const payments = calculateOvertime([
    { id: "a", date: date(4, 1), hours: 1.5, multiplier: 1 },
    { id: "b", date: date(4, 1), hours: 1, multiplier: 1 },
    { id: "c", date: date(4, 2), hours: 0.5, multiplier: 1 },
  ]);
  // Часовая ставка 1 250 ₽. Во второй записи остаётся полчаса по ×1,5.
  expect(payments.map((p) => p.gross)).toEqual([281_250, 218_750, 93_750]);
  expect(payments.every((p) => p.date.toString() === "2026-05-08")).toBe(true);
});

it("учитывает в норме сокращённый день и начисляет РК на базу с доплатой и премией один раз", () => {
  const calendar = new Map(aprilCalendar);
  calendar.set("20260430", 2);
  const [payment] = calculateOvertime(
    [{ id: "ot", date: date(4, 30), hours: 3, multiplier: 1 }],
    {
      calendarsByYear: new Map([[2026, calendar]]),
      surcharges: [{ id: "s", effectiveDate: date(4, 1), amount: 1_000_000 }],
      regionalCoefficients: [
        { id: "rc", effectiveDate: date(4, 1), percent: 30 },
      ],
      bonuses: [
        { id: "april", type: "custom", amount: 5_500_000, date: date(4, 10) },
        { id: "may", type: "custom", amount: 1_000_000, date: date(5, 1) },
      ],
    },
  );
  // (110 000 + 10 000 + 55 000) / 175 × (2 × 1,5 + 1 × 2) × 1,3.
  expect(payment).toMatchObject({
    gross: 650_000,
    rcGross: 150_000,
    salaryAmount: 11_000_000,
  });
});

it("для работы в праздник сверх нормы действует минимум ×2, договорная ×3 сохраняется", () => {
  const payments = calculateOvertime([
    { id: "a", date: date(5, 1), hours: 1, multiplier: 1 },
    { id: "b", date: date(5, 1), hours: 1, multiplier: 3 },
  ]);
  expect(payments.map((p) => p.gross)).toEqual([412_500, 618_750]);
});

it("доплата за работу после досрочной декабрьской выплаты не попадает на прошедшую дату", () => {
  const calendar = new Map(aprilCalendar);
  calendar.set("20261231", 1);
  const [payment] = calculateOvertime(
    [{ id: "late", date: date(12, 31), hours: 2, multiplier: 1 }],
    {
      calendarsByYear: new Map([
        [2026, calendar],
        [2027, generateFallbackCalendar(2027)],
      ]),
    },
  );
  expect(payment?.date.toString()).toBe("2027-01-11");
});

function previousHours(last: number): Overtime[] {
  const entries: Overtime[] = [];
  for (let d = date(4, 1); entries.length < 30; d = d.add({ days: 1 })) {
    if (isDayOff(d, aprilCalendar)) continue;
    entries.push({
      id: "previous-" + entries.length,
      date: d,
      hours: entries.length === 29 ? last : 4,
      multiplier: 1,
    });
  }
  return entries;
}

it("с 01.09.2026 делит запись на границе 120 ч, пропускает выходные и сбрасывает часы в январе", () => {
  const records: Overtime[] = [
    { id: "new-year", date: date(1, 11, 2027), hours: 2, multiplier: 1 },
    { id: "after", date: date(9, 2), hours: 1, multiplier: 1 },
    { id: "border", date: date(9, 1), hours: 2, multiplier: 1 },
    { id: "weekend", date: date(8, 29), hours: 8, multiplier: 1 },
    ...previousHours(3.5),
  ];
  const calendarsByYear = new Map([
    [2026, aprilCalendar],
    [2027, generateFallbackCalendar(2027)],
  ]);
  const rates = overtimeRates(records, calendarsByYear);
  expect(rates.get("weekend")).toMatchObject({ atDouble: 8, yearHours: 119.5 });
  expect(rates.get("border")).toMatchObject({
    atOneAndHalf: 0.5,
    atDouble: 1.5,
  });
  expect(rates.get("after")).toMatchObject({ atOneAndHalf: 0, atDouble: 1 });
  expect(rates.get("new-year")).toMatchObject({
    atOneAndHalf: 2,
    yearHours: 2,
  });
  const ps = calculateOvertime(records, { calendarsByYear });
  expect(ps.find((p) => p.sourceId === "border")?.gross).toBe(703_125);
  expect(ps.find((p) => p.sourceId === "after")?.gross).toBe(375_000);
});

it("до 1 сентября 2026 года не применяет новое правило 121-го часа задним числом", () => {
  const rates = overtimeRates(
    [
      ...previousHours(4),
      { id: "old", date: date(8, 31), hours: 2, multiplier: 1 },
    ],
    input.calendarsByYear,
  );
  expect(rates.get("old")?.atOneAndHalf).toBe(2);
});

it("разделение часа на две записи по полчаса не меняет сумму до копейки", () => {
  const settings = {
    ...input.settings,
    salaryChanges: [{ id: "s", effectiveDate: date(4, 1), amount: 10_000_000 }],
  };
  const half = { id: "first", date: date(4, 6), hours: 0.5, multiplier: 1 } as const;
  const split = calculateOvertime([half, { ...half, id: "second" }], { settings });
  const whole = calculateOvertime([{ ...half, hours: 1 }], { settings });
  expect(whole[0]?.gross).toBe(85_227);
  expect(split.reduce((sum, p) => sum + p.gross, 0)).toBe(85_227);
});
