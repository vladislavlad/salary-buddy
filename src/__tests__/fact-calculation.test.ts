import { describe, expect, it } from "vitest";
import {
  buildPaymentsWithNdfl,
  type RawEvent,
} from "@/features/payments/model/calculation";
import {
  factGrossFromNet,
  getFactCalculationContext,
} from "@/features/payments/model/factCalculation";
import { localDate } from "@/shared/types/local-date";
import type { PaymentType } from "@/shared/types";

function events(
  year: number,
  type: PaymentType = "salary",
  priorMain = 480_000_000,
  priorRc = 100_000_000,
): RawEvent[] {
  return [
    {
      sourceId: "prior",
      date: localDate(year, 1, 15),
      type: "salary",
      grossKop: priorMain + priorRc,
      rcKop: priorRc,
      salaryAmountKop: 0,
    },
    {
      sourceId: "target",
      date: localDate(year, 2, 15),
      type,
      grossKop: 12_000_000,
      rcKop: 2_000_000,
      salaryAmountKop: 0,
    },
    {
      sourceId: "next",
      date: localDate(year, 3, 15),
      type: "salary",
      grossKop: 12_000_000,
      rcKop: 2_000_000,
      salaryAmountKop: 0,
    },
  ];
}
function calculate(source: RawEvent[], facts = new Map<string, number>()) {
  return buildPaymentsWithNdfl({
    events: source,
    factBySource: facts,
    existingPayments: [],
    recalcFrom: undefined,
    minYear: source[0]!.date.year,
  });
}

describe("Обратный расчёт факта с РК", () => {
  it.each([
    [2024, "salary"],
    [2025, "salary"],
    [2025, "vacation"],
    [2026, "vacation"],
    [2026, "bonus"],
    [2026, "advance"],
    [2026, "overtime"],
    [2026, "sick-leave"],
    [2026, "sick-leave-topup"],
  ] as const)(
    "%i, %s: после сохранения на руки ровно введённая сумма",
    (year, type) => {
      const source = events(year, type);
      const payment = calculate(source)[1]!;
      const net = 9_876_543;
      const fact = factGrossFromNet(payment, net);
      const next = calculate(source, new Map([["target", fact]]));
      expect(next[1]!.net).toBe(net);
      expect(next[1]!.rcGross).toBe(2_000_000);
      expect(next[2]!.yearToDateGross - next[1]!.yearToDateGross).toBe(
        next[2]!.gross,
      );
    },
  );

  it.each([
    [239_999_950, 100_000_000],
    [499_999_950, 499_999_950],
    [1_999_999_950, 499_999_950],
    [4_999_999_950, 100_000_000],
  ])(
    "переход порогов основной базы %i и РК %i точен до копейки",
    (main, rc) => {
      const source = events(2026, "salary", main, rc);
      const payment = calculate(source)[1]!;
      for (const net of [1, 2, 50, 100, 8_543, 9_876_543, 500_000_000]) {
        const fact = factGrossFromNet(payment, net);
        expect(calculate(source, new Map([["target", fact]]))[1]!.net).toBe(
          net,
        );
      }
    },
  );

  it("повторный факт вычитает эффективные части из обеих накопленных баз", () => {
    const source = events(2026);
    const first = calculate(source)[1]!;
    const firstFact = factGrossFromNet(first, 9_876_543);
    const withFact = calculate(source, new Map([["target", firstFact]]))[1]!;
    expect(getFactCalculationContext(withFact)).toEqual(
      getFactCalculationContext(first),
    );
    const secondFact = factGrossFromNet(withFact, 7_654_321);
    expect(calculate(source, new Map([["target", secondFact]]))[1]!.net).toBe(
      7_654_321,
    );
  });

  it("не включает прошлую отдельную базу РК в основную базу выплаты без РК", () => {
    const source = events(2026);
    source[1]!.rcKop = 0;
    const payment = calculate(source)[1]!;
    const context = getFactCalculationContext(payment);
    if (context.noNdfl) throw new Error("Ожидалась облагаемая выплата");
    expect(context.priorYtdGrossKop).toBe(480_000_000);
    const fact = factGrossFromNet(payment, 9_876_543);
    expect(calculate(source, new Map([["target", fact]]))[1]!.net).toBe(
      9_876_543,
    );
  });

  it.each(["surcharge", "sick-leave-sfr"] as const)(
    "%s: сохраняет net без обратного расчёта",
    (type) => {
      const payment = calculate(events(2026, type))[1]!;
      expect(factGrossFromNet(payment, 123_456)).toBe(123_456);
    },
  );
});

it("сохраняет отдельно 15% основной базы и 13% РК при подтверждении 102 400 ₽ на руки", () => {
  const source = events(2026);
  const payment = calculate(source)[1]!;
  expect(payment.net).toBe(10_240_000);
  expect(payment.ndfls).toEqual([
    { rate: 13, amount: 260_000 },
    { rate: 15, amount: 1_500_000 },
  ]);
  const fact = factGrossFromNet(payment, 10_240_000);
  expect(calculate(source, new Map([["target", fact]]))[1]!.net).toBe(
    10_240_000,
  );
});
