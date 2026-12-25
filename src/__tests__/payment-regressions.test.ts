import { beforeAll, expect, it } from "vitest";
import { fetchCalendar } from "@/features/calendar/model/calendar";
import {
  PaymentsApplicationService,
  type PaymentCalculationInput,
} from "@/features/payments/model/PaymentsApplicationService";
import {
  createVacation,
  updateVacation,
} from "@/features/vacation/model/vacationRules";
import { localDate as ld } from "@/shared/types/local-date";
import type { CalendarData, Payment, SickLeave } from "@/shared/types";
import {
  collectExportData,
  importFromFile,
} from "@/features/import-export/model/exportImport";
import { makeImportExportRepositories } from "./fixtures/importExportRepositories";
import { InMemoryRepository } from "./fixtures/InMemoryRepository";

const calendars = new Map<number, CalendarData>();
beforeAll(async () => {
  for (const year of [2025, 2026, 2027]) {
    calendars.set(year, (await fetchCalendar(year, false)).data);
  }
});

function setup() {
  const repository = new InMemoryRepository<Payment>();
  const service = new PaymentsApplicationService(repository);
  const input: PaymentCalculationInput = {
    settings: {
      advancePaymentDay: 25,
      salaryPaymentDay: 10,
      distribution: "by-worked-days",
      salaryChanges: [
        { id: "s", amount: 10_000_000, effectiveDate: ld(2026, 1, 1) },
      ],
    },
    bonuses: [],
    surcharges: [],
    vacations: [],
    sickLeaves: [],
    sickLeaveSettings: { enableTopUp: true, topUpDaysLimitPerYear: 20 },
    calendars,
  };
  return { service, repository, input };
}

function vacation(month: number, day: number, calendarDays: number) {
  const result = createVacation(
    [],
    {
      type: "paid",
      startDate: ld(2026, month, day),
      calendarDays,
    },
    calendars,
  );
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

function sick(
  id: string,
  month: number,
  day: number,
  calendarDays = 1,
  year = 2026,
): SickLeave {
  const startDate = ld(year, month, day);
  return {
    id,
    startDate,
    calendarDays,
    reason: "illness",
    experience: "8plus",
    dates: Array.from({ length: calendarDays }, (_, days) =>
      startDate.add({ days }),
    ),
  };
}

it("без оклада скрывает устаревший план и защищает факты до восстановления оклада", async () => {
  const { service, repository, input } = setup();
  const [first, second] = (await service.recalculate(input)).filter(
    (p) => p.gross > 0,
  );
  const before = await service.setFact(first!.id, 1_234_567, input);
  const empty = {
    ...input,
    settings: { ...input.settings, salaryChanges: [] },
  };
  expect(await service.recalculate(empty)).toHaveLength(0);
  await expect(service.setFact(second!.id, 4_000_000, empty)).rejects.toThrow(
    /оклад/,
  );
  expect(await repository.findAll()).toEqual(before);
  expect(await service.recalculate(input)).toEqual(before);
});

it("факты частей отпуска независимы, даже если обе выплаты в декабре", async () => {
  const { service, input } = setup();
  input.vacations = [vacation(12, 25, 14)];
  const parts = (ps: Payment[]) => ps.filter((p) => p.type === "vacation");
  const [first, second] = parts(await service.recalculate(input));
  expect(first!.date.year).toBe(2026);
  expect(second!.date.year).toBe(2026);
  expect(first!.date.toString()).toBe("2026-12-21");
  expect(second!.date.equals(first!.date)).toBe(true);
  expect(first!.sourceId).not.toBe(second!.sourceId);
  const changed = parts(await service.setFact(second!.id, 1_234_567, input));
  expect(changed[0]).toEqual(first);
  await service.setFact(first!.id, 1_500_000, input);
  expect(parts(await service.recalculate(input)).map((p) => p.fact)).toEqual([
    1_500_000, 1_234_567,
  ]);
  const repos = makeImportExportRepositories();
  await repos.vacation.saveAll(input.vacations);
  await repos.payment.saveAll(await service.getSaved());
  const snapshot = await collectExportData(repos);
  const restored = makeImportExportRepositories();
  await importFromFile(
    new File([JSON.stringify(snapshot)], "data.json"),
    restored,
  );
  const afterImport = new PaymentsApplicationService(restored.payment);
  const restoredPayments = await afterImport.recalculate({
    ...input,
    vacations: await restored.vacation.findAll(),
  });
  expect(parts(restoredPayments).map((p) => p.fact)).toEqual([
    1_500_000, 1_234_567,
  ]);
  await service.setFact(first!.id, undefined, input);
  expect(parts(await service.recalculate(input)).map((p) => p.fact)).toEqual([
    undefined,
    1_234_567,
  ]);
});

it("при создании и продлении отпуска исключает праздники следующего года", () => {
  const v = vacation(12, 25, 14);
  expect(v.dates[7]?.toString()).toBe("2027-01-09");
  expect(v.dates[13]?.toString()).toBe("2027-01-15");
  const short = vacation(12, 25, 5);
  const req = { vacationId: short.id, calendarDays: 14 };
  expect(updateVacation(short, req, calendars)).toEqual({ ok: true, value: v });
  expect(
    updateVacation(short, req, new Map([[2026, calendars.get(2026)!]])),
  ).toMatchObject({ ok: false });
});

it("перенос январской выплаты зарплаты и отпускных учитывает выходной 31 декабря", async () => {
  const { service, input } = setup();
  input.settings.advancePaymentDay = 20;
  input.settings.salaryPaymentDay = 5;
  input.settings.salaryChanges[0]!.effectiveDate = ld(2025, 1, 1);
  input.vacations = [vacation(1, 9, 3)];
  const ps = await service.recalculate(input);
  expect(ps.find((p) => p.sourceId === "sal:2025:12:b")?.date.toString()).toBe(
    "2025-12-30",
  );
  expect(ps.find((p) => p.type === "vacation")?.date.toString()).toBe(
    "2025-12-30",
  );
});

it("факт июньской зарплаты от 10 июля сразу меняет отпускные за 2 июля", async () => {
  const { service, input } = setup();
  input.vacations = [vacation(7, 6, 7)];
  const plan = await service.recalculate(input);
  const june = plan.find((p) => p.sourceId === "sal:2026:06:b")!;
  for (const fact of [10_000_000, 8_000_000, undefined]) {
    const next = await service.setFact(june.id, fact, input);
    const gross = next.find((p) => p.type === "vacation")!.gross;
    const planned = plan.find((p) => p.type === "vacation")!.gross;
    if (fact === undefined) expect(gross).toBe(planned);
    else expect(gross).toBeGreaterThan(planned);
    expect(next).toEqual(await service.recalculate(input));
  }
});

it("при свободной квоте пособие и доплата зависят от даты больничного, а не порядка ввода", async () => {
  const { service, input } = setup();
  input.settings.salaryChanges.push({
    id: "raise",
    amount: 15_000_000,
    effectiveDate: ld(2026, 7, 1),
  });
  input.sickLeaves = [sick("march", 3, 10), sick("august", 8, 10)];
  const first = await service.recalculate(input);
  input.sickLeaves.reverse();
  expect(await service.recalculate(input)).toEqual(first);
  expect(
    first.filter((p) => p.type === "sick-leave").map((p) => p.gross),
  ).toEqual([328_767, 493_151]);
  expect(
    first.filter((p) => p.type === "sick-leave-topup").map((p) => p.gross),
  ).toEqual([147_423, 221_135]);
});

it("при повышении внутри больничного доплата учитывает оклад каждого дня", async () => {
  const { service, input } = setup();
  input.settings.salaryChanges.push({
    id: "raise",
    amount: 15_000_000,
    effectiveDate: ld(2026, 3, 11),
  });
  input.sickLeaves = [sick("march", 3, 10, 2)];
  const ps = await service.recalculate(input);
  expect(ps.find((p) => p.type === "sick-leave-topup")?.gross).toBe(
    476_190 + 714_286 - 2 * 328_767,
  );
});

it.each(["by-worked-days", "fifty-fifty"] as const)(
  "РК с 16 марта попадает в отдельную базу при %s",
  async (distribution) => {
    const { service, input } = setup();
    input.settings.distribution = distribution;
    input.regionalCoefficients = [
      { id: "rc", percent: 30, effectiveDate: ld(2026, 3, 16) },
    ];
    const ps = await service.recalculate(input);
    const a = ps.find((p) => p.sourceId === "sal:2026:03:a")!;
    const b = ps.find((p) => p.sourceId === "sal:2026:03:b")!;
    const rc = Math.round((10_000_000 * 12 * 30) / (21 * 100));
    expect(b.yearToDateRcGross).toBe(rc);
    expect(a.rcGross).toBe(
      distribution === "fifty-fifty" ? Math.round(rc / 2) : 0,
    );
    expect(b.rcGross).toBe(rc - a.rcGross!);
    if (distribution === "by-worked-days")
      expect(b.regionalCoefficientPercent).toBe(30);
  },
);

it("в среднем заработке для отпуска и больничного доля РК меняется вместе с фактом", async () => {
  const { service, input } = setup();
  input.regionalCoefficients = [
    { id: "rc", percent: 30, effectiveDate: ld(2026, 1, 1) },
  ];
  input.vacations = [vacation(2, 16, 7)];
  input.sickLeaves = [sick("s", 3, 10, 1, 2027)];
  const plan = await service.recalculate(input);
  for (const p of plan.filter((p) => p.sourceId.startsWith("sal:2026:01:"))) {
    await service.setFact(p.id, 1_000_000, input);
  }
  const ps = await service.recalculate(input);
  for (const type of ["vacation", "sick-leave"]) {
    const payment = ps.find((p) => p.type === type)!;
    expect(payment.rcGross).toBeLessThanOrEqual(payment.gross);
    expect(
      Math.abs(payment.rcGross! - Math.round((payment.gross * 30) / 130)),
    ).toBeLessThanOrEqual(1);
  }
});

it("часть РК доплаты к больничному не превышает саму доплату после смены ставки", async () => {
  const { service, input } = setup();
  input.settings.salaryChanges = [
    { id: "old", amount: 20_000_000, effectiveDate: ld(2025, 1, 1) },
    { id: "new", amount: 6_000_000, effectiveDate: ld(2026, 1, 1) },
  ];
  input.regionalCoefficients = [
    { id: "rc", percent: 30, effectiveDate: ld(2026, 1, 1) },
  ];
  input.sickLeaves = [sick("s", 3, 10)];
  const ps = await service.recalculate(input);
  const topUp = ps.find((p) => p.type === "sick-leave-topup")!;
  expect(topUp.gross).toBeGreaterThan(0);
  expect(topUp.rcGross).toBeLessThanOrEqual(topUp.gross);
});

it("до первого оклада нет зарплатных событий, при отсутствии за весь месяц остаются нули", async () => {
  const { service, input } = setup();
  input.bonuses = [
    { id: "previous", date: ld(2025, 12, 9), type: "custom", amount: 500_000 },
  ];
  input.sickLeaves = [sick("sl", 3, 1, 31)];
  const ps = await service.recalculate(input);
  expect(ps.filter((p) => p.date.year < 2026).map((p) => p.sourceId)).toEqual([
    "previous",
  ]);
  expect(
    ps.filter((p) => p.sourceId.startsWith("sal:2026:03:")).map((p) => p.gross),
  ).toEqual([0, 0]);
});

it.each(["by-worked-days", "fifty-fifty"] as const)(
  "%s: остаток до копейки входит в зарплату, доплата округляется за месяц",
  async (distribution) => {
    const { service, input } = setup();
    input.settings.distribution = distribution;
    input.surcharges = [
      { id: "sur", amount: 100_001, effectiveDate: ld(2026, 1, 1) },
    ];
    const ps = await service.recalculate(input);
    const advance = ps.find((p) => p.sourceId === "sal:2026:03:a")!;
    const salary = ps.find((p) => p.sourceId === "sal:2026:03:b")!;
    expect(advance.gross).toBe(
      distribution === "fifty-fifty" ? 5_000_000 : 4_285_714,
    );
    expect(advance.gross + salary.gross).toBe(10_000_000);
    expect(ps.find((p) => p.sourceId === "sur:2026:03")?.gross).toBe(100_001);
    input.settings.salaryChanges[0]!.amount = 10_000_001;
    const odd = await service.recalculate(input);
    for (let month = 1; month <= 12; month++) {
      const prefix = `sal:2026:${String(month).padStart(2, "0")}:`;
      expect(
        odd
          .filter((p) => p.sourceId.startsWith(prefix))
          .reduce((total, p) => total + p.gross, 0),
      ).toBe(10_000_001);
    }
  },
);

it.each(["by-worked-days", "fifty-fifty"] as const)(
  "%s: при начале работы 16 марта нет аванса за первую половину",
  async (distribution) => {
    const { service, input } = setup();
    input.settings.distribution = distribution;
    input.settings.salaryChanges[0]!.effectiveDate = ld(2026, 3, 16);
    const ps = await service.recalculate(input);
    expect(ps[0]?.sourceId).toBe("sal:2026:03:b");
    expect(ps[0]?.salaryAmount).toBe(10_000_000);
    expect(ps[0]?.gross).toBe(Math.round((10_000_000 * 12) / 21));
  },
);

it("старые пересечения не заменяют сохранённые начисления", async () => {
  const { service, input, repository } = setup();
  const saved = await service.recalculate(input);
  const item = vacation(4, 1, 7);
  input.vacations = [item, { ...item, id: "second" }];
  await expect(service.recalculate(input)).rejects.toThrow(
    "Отпуска пересекаются",
  );
  input.vacations = [item];
  input.sickLeaves = [sick("sl", 4, 7)];
  await expect(service.recalculate(input)).rejects.toThrow("ст. 124");
  expect(await repository.findAll()).toEqual(saved);
});

it("декабрьскую зарплату и доплату платит в рабочий январь с новой налоговой базой", async () => {
  const { service, input } = setup();
  input.settings.advancePaymentDay = 30;
  input.settings.salaryPaymentDay = 15;
  input.surcharges = [
    { id: "sur", effectiveDate: ld(2026, 12, 1), amount: 500_000 },
  ];
  const payments = await service.recalculate(input);
  const salary = payments.find((p) => p.sourceId === "sal:2026:12:b")!;
  const surcharge = payments.find((p) => p.sourceId === "sur:2026:12")!;
  expect(salary.date.toString()).toBe("2027-01-15");
  expect(salary.yearToDateGross).toBe(salary.gross);
  expect(surcharge.date.equals(salary.date)).toBe(true);
  expect(
    payments.find((p) => p.sourceId === "sal:2026:02:a")?.date.toString(),
  ).toBe("2026-02-27");
  expect(
    payments.find((p) => p.sourceId === "sal:2026:12:a")?.date.toString(),
  ).toBe("2026-12-30");
});

it("при переносе с январских каникул использует календарь декабря и сохраняет факт", async () => {
  const { service, input } = setup();
  const ps = await service.recalculate(input);
  const dec = ps.find((p) => p.sourceId === "sal:2026:12:b")!;
  expect(dec.originalDate?.toString()).toBe("2027-01-10");
  expect(dec.date.toString()).toBe("2026-12-30");
  await service.setFact(dec.id, 4_321_000, input);
  input.settings.advancePaymentDay = 27;
  input.settings.salaryPaymentDay = 12;
  const next = (await service.recalculate(input)).find(
    (p) => p.sourceId === dec.sourceId,
  )!;
  expect(next.date.toString()).toBe("2027-01-12");
  expect(next.fact).toBe(4_321_000);
});

it("между выплатой отпускных и понедельником остаются три полных календарных дня", async () => {
  const { service, input } = setup();
  input.vacations = [vacation(7, 6, 7)];
  const payment = (await service.recalculate(input)).find(
    (p) => p.type === "vacation",
  );
  expect(payment?.date.toString()).toBe("2026-07-02");
});

it("при недопустимом графике движок не затирает сохранённый план", async () => {
  const { service, repository, input } = setup();
  const before = await service.recalculate(input);
  input.settings.advancePaymentDay = 17;
  await expect(service.recalculate(input)).rejects.toThrow(
    "даты аванса и зарплаты",
  );
  expect(await repository.findAll()).toEqual(before);
});
