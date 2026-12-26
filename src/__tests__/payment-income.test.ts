import { indexFacts } from "@/features/payments/model/calculation/paymentId";
import { expect, it } from "vitest";
import { prepareIncome } from "@/features/payments/model/calculation/income";
import {
  getIncomeForPeriod,
  getRcForPeriod,
} from "@/features/payments/model/calculation/vacation";
import type { RawEvent } from "@/features/payments/model/calculation/types";
import { calculateYearSummary } from "@/features/payments/model/yearSummary";
import { localDate as ld } from "@/shared/types/local-date";
import type { Payment } from "@/shared/types";

const event: RawEvent = {
  sourceId: "sal:2026:12:b",
  type: "salary",
  date: ld(2027, 1, 15),
  accrualDate: ld(2026, 12, 1),
  grossKop: 130_000,
  rcKop: 30_000,
  salaryAmountKop: 100_000,
};

it.each([
  [undefined, 130_000, 30_000],
  [65_000, 65_000, 15_000],
  [0, 0, 0],
] as const)(
  "в доходе учитывает месяц начисления, факт %s и долю РК",
  (fact, total, rc) => {
    const facts = indexFacts([
      { ...event, type: "bonus", fact: 777 },
      { ...event, fact },
    ]);
    const records = prepareIncome([event], facts);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      factKop: fact,
      grossKop: 130_000,
      rcKop: 30_000,
    });
    const start = ld(2026, 12, 1);
    const end = ld(2027, 1, 1);
    expect(getIncomeForPeriod(start, end, records)).toBe(total);
    expect(getRcForPeriod(start, end, records)).toBe(rc);
  },
);

it("при отсутствии месяца начисления берёт дату события", () => {
  const records = prepareIncome(
    [{ ...event, accrualDate: undefined }],
    new Map(),
  );
  expect(records[0]?.accrualDate).toBe(event.date);
});

it("итоги года используют факты, исключают доплаты и выделяют только дни нужного года", () => {
  const payment: Payment = {
    id: "p",
    sourceId: "s",
    type: "salary",
    date: ld(2026, 1, 15),
    salaryAmount: 100_000,
    gross: 100_000,
    ndfls: [],
    ndfl: 13_000,
    net: 87_000,
    yearToDateGross: 100_000,
  };
  const startDate = ld(2025, 12, 31);
  const vacation = {
    id: "v",
    startDate,
    calendarDays: 2,
    dates: [startDate, ld(2026, 1, 9)],
  };
  const sickStart = ld(2026, 12, 31);
  const result = calculateYearSummary(
    [
      payment,
      { ...payment, id: "bonus", type: "bonus", fact: 0, ndfl: 0 },
      { ...payment, id: "ot", type: "overtime", fact: 50_000, ndfl: 6_500 },
      { ...payment, id: "sur", type: "surcharge" },
    ],
    [{ ...vacation, type: "paid" }],
    [
      {
        id: "sl",
        startDate: sickStart,
        calendarDays: 2,
        dates: [sickStart, ld(2027, 1, 1)],
        reason: "illness",
        experience: "8plus",
      },
    ],
    2026,
  );
  expect(result).toEqual({
    totalGross: 150_000,
    totalNdfl: 19_500,
    totalNet: 130_500,
    vacationDays: new Map([["2026-01-09", true]]),
    sickLeaveDays: new Map([["2026-12-31", true]]),
  });
});
