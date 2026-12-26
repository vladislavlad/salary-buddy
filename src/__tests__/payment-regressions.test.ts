import { BonusApplicationService } from "@/features/bonus/model/BonusApplicationService";
import { factGrossFromNet } from "@/features/payments/model/factCalculation";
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

it("перенос одной переработки не двигает зарплату, соседний факт и месяц начисления", async () => {
  const { service, repository, input } = setup();
  input.overtime = [
    { id: "ot:1", date: ld(2026, 10, 15), hours: 2, multiplier: 1 },
    { id: "ot:2", date: ld(2026, 10, 21), hours: 3, multiplier: 1 },
  ];
  input.vacations = [vacation(11, 16, 5)];
  const initial = await service.recalculate(input);
  const first = initial.find((p) => p.sourceId === "ot:1")!;
  const second = initial.find((p) => p.sourceId === "ot:2")!;
  await service.setFact(second.id, 123456, input);
  const actual = ld(2026, 10, 25);
  const result = await service.setFact(first.id, undefined, input, {
    ...first,
    date: actual,
  });
  const moved = result.find((p) => p.sourceId === first.sourceId)!;
  expect(moved.date.toString()).toBe("2026-10-25");
  expect(moved.scheduledDate?.toString()).toBe("2026-11-10");
  expect(moved.fact).toBeUndefined();
  expect(moved.gross).toBe(first.gross);
  expect(
    result.find((p) => p.sourceId === "sal:2026:10:b")!.date.equals(first.date),
  ).toBe(true);
  expect(result.find((p) => p.id === first.id)).toMatchObject({
    sourceId: "ot:2",
    fact: 123456,
  });
  await expect(
    service.setFact(first.id, 700, input, { ...first, date: actual }),
  ).rejects.toThrow(/изменился/);
  expect(await repository.findAll()).toEqual(result);
  expect(new Set(result.map((p) => p.id)).size).toBe(result.length);
  expect(await service.recalculate(input)).toEqual(result);
  const restored = await service.setFact(moved.id, undefined, input, {
    ...moved,
    date: first.date,
  });
  expect(
    restored.find((p) => p.sourceId === first.sourceId)!.scheduledDate,
  ).toBeUndefined();
  expect(restored.find((p) => p.type === "vacation")?.gross).toBeGreaterThan(0);
  expect(restored.find((p) => p.type === "vacation")?.gross).toBe(
    result.find((p) => p.type === "vacation")?.gross,
  );
});

it("перенос на декабрь меняет налоговый год и превью gross при одновременном вводе net", async () => {
  const { input, service } = setup();
  input.settings.salaryChanges[0]!.amount = 30_000_000;
  input.settings.salaryPaymentDay = 15;
  input.settings.advancePaymentDay = 30;
  input.overtime = [
    { id: "ot", date: ld(2026, 12, 15), hours: 3, multiplier: 1 },
  ];
  const plan = await service.recalculate(input);
  const target = plan.find((p) => p.type === "overtime")!;
  expect(target.date.year).toBe(2027);
  expect(target.ndfls[0]?.rate).toBe(13);
  const date = ld(2026, 12, 28);
  const preview = service.previewDate(input, plan, target, date)!;
  expect(preview.ndfls[0]?.rate).toBe(15);
  expect(await service.getSaved()).toEqual(plan);
  const gross = factGrossFromNet(preview, 85_000);
  expect(gross).toBe(100_000);
  const next = await service.setFact(target.id, gross, input, {
    ...target,
    date,
  });
  const moved = next.find((p) => p.type === "overtime")!;
  expect(moved.net).toBe(85_000);
  expect(moved.ndfl).toBe(15_000);
  expect(moved.yearToDateGross).toBe(
    preview.yearToDateGross - preview.gross + gross,
  );
  const jan = next.find((p) => p.date.year === 2027)!;
  expect(jan.yearToDateGross).toBe(jan.gross);
  const cancelled = await service.setFact(moved.id, undefined, input);
  const noFact = cancelled.find((p) => p.type === "overtime")!;
  expect(noFact.fact).toBeUndefined();
  expect(noFact.date.equals(date)).toBe(true);
});

it("дата и точный факт остаются после экспорта, импорта и смены графика, сброс возвращает к новому плану", async () => {
  const { input, service, repository } = setup();
  const plan = await service.recalculate(input);
  const target = plan.find((p) => p.sourceId === "sal:2026:03:b")!;
  const date = ld(2026, 4, 1);
  await service.setFact(target.id, 3456789, input, { ...target, date });
  const repos = makeImportExportRepositories();
  const exported = await collectExportData({ ...repos, payment: repository });
  await importFromFile(
    new File([JSON.stringify(exported)], "payments.json"),
    repos,
  );
  const restored = new PaymentsApplicationService(repos.payment);
  input.settings.salaryPaymentDay = 15;
  input.settings.advancePaymentDay = 30;
  const moved = (await restored.recalculate(input)).find(
    (p) => p.sourceId === target.sourceId,
  )!;
  expect(moved.date.equals(date)).toBe(true);
  expect(moved.scheduledDate?.toString()).toBe("2026-04-15");
  expect(moved.originalDate?.toString()).toBe("2026-04-15");
  expect(moved.fact).toBe(3456789);
  const reset = await restored.setFact(moved.id, moved.fact, input, {
    ...moved,
    date: moved.scheduledDate!,
  });
  const salary = reset.find((p) => p.sourceId === target.sourceId)!;
  expect(salary.scheduledDate).toBeUndefined();
  expect(salary.date.toString()).toBe("2026-04-15");
  expect(salary.fact).toBe(3456789);
  expect(await restored.recalculate(input)).toEqual(reset);
});

it("отклоняет перенос за пределы календаря без частичной записи факта", async () => {
  const { input, service } = setup();
  const plan = await service.recalculate(input);
  const first = plan[0]!;
  await expect(
    service.setFact(first.id, 100, input, { ...first, date: ld(2019, 12, 31) }),
  ).rejects.toThrow(/дату/);
  expect(await service.getSaved()).toEqual(plan);
  const exported = await collectExportData(makeImportExportRepositories());
  exported.payments = [
    { ...first, scheduledDate: first.date, date: ld(2028, 1, 1) },
  ];
  const repos = makeImportExportRepositories();
  await expect(
    importFromFile(new File([JSON.stringify(exported)], "future.json"), repos),
  ).rejects.toThrow();
  expect(await repos.payment.findAll()).toEqual([]);
});

it("при замене премии без оклада новый источник с тем же ID не наследует дату и факт", async () => {
  const { service, input } = setup();
  const bonuses = new BonusApplicationService(
    makeImportExportRepositories().bonus,
  );
  await bonuses.add({ date: ld(2026, 3, 20), type: "custom", amount: 100000 });
  input.bonuses = await bonuses.findAll();
  const plan = await service.recalculate(input);
  const old = plan.find((p) => p.type === "bonus")!;
  const date = ld(2026, 3, 17);
  await service.setFact(old.id, 90000, input, { ...old, date });
  const empty = {
    ...input,
    settings: { ...input.settings, salaryChanges: [] },
  };
  await service.recalculate(empty);
  const retained = (await service.getSaved()).find((p) => p.type === "bonus")!;
  expect(retained.date.equals(date)).toBe(true);
  expect(retained.fact).toBe(90000);
  await bonuses.remove(old.sourceId);
  await service.recalculate({ ...empty, bonuses: await bonuses.findAll() });
  await bonuses.add({ date: ld(2026, 11, 30), type: "custom", amount: 500000 });
  const after = await service.recalculate({
    ...input,
    bonuses: await bonuses.findAll(),
  });
  const replacement = after.find((p) => p.type === "bonus")!;
  expect(replacement.sourceId).toBe(old.sourceId);
  expect(replacement.gross).toBe(500000);
  expect(replacement.fact).toBeUndefined();
  expect(replacement.scheduledDate).toBeUndefined();
  expect(replacement.date.toString()).toBe("2026-11-30");
});

it("при совпадении sourceId факт и перенос аванса не попадают в премию и её налоговую базу", async () => {
  const { service, input } = setup();
  const sourceId = "sal:2026:01:a";
  input.bonuses = [
    { id: sourceId, date: ld(2026, 3, 20), type: "custom", amount: 123456 },
  ];
  const plan = await service.recalculate(input);
  const advance = plan.find((p) => p.type === "advance")!;
  const next = await service.setFact(advance.id, 56789, input, {
    ...advance,
    date: ld(2026, 1, 22),
  });
  const bonus = next.find((p) => p.type === "bonus")!;
  expect(bonus.fact).toBeUndefined();
  expect(bonus.net + bonus.ndfl).toBe(123456);
  expect(bonus.date.toString()).toBe("2026-03-20");
  const changed = await service.setFact(bonus.id, 22222, input, {
    ...bonus,
    date: ld(2026, 3, 19),
  });
  const again = await service.recalculate(input);
  expect(again).toEqual(changed);
  expect(
    again
      .filter((p) => p.sourceId === sourceId)
      .map((p) => [p.type, p.date.toString(), p.fact]),
  ).toEqual([
    ["advance", "2026-01-22", 56789],
    ["bonus", "2026-03-19", 22222],
  ]);
});

it.each([-1, 0.5, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity])(
  "не записывает факт %s даже без пересчёта",
  async (fact) => {
    const { service, input } = setup();
    const old = await service.recalculate(input);
    await expect(service.setFact(old[0]!.id, fact)).rejects.toThrow();
    await expect(service.setFact(old[0]!.id, fact, input)).rejects.toThrow();
    expect(await service.getSaved()).toEqual(old);
  },
);

it.each(["by-worked-days", "fifty-fifty"] as const)(
  "доплата с первого оклада за один рабочий день из 21, затем за полный месяц (%s)",
  async (distribution) => {
    const { service, input } = setup();
    input.settings.distribution = distribution;
    input.settings.salaryChanges[0]!.effectiveDate = ld(2026, 3, 31);
    input.surcharges = [
      { id: "sur", effectiveDate: ld(2026, 3, 1), amount: 1_000_000 },
    ];
    const result = await service.recalculate(input);
    expect(result.find((p) => p.sourceId === "sur:2026:03")?.gross).toBe(47619);
    expect(result.find((p) => p.sourceId === "sur:2026:04")?.gross).toBe(
      1_000_000,
    );
  },
);

it("в первом месяце доплаты исключает дни до оклада и больничный, учитывает РК", async () => {
  const { service, input } = setup();
  input.settings.salaryChanges[0]!.effectiveDate = ld(2026, 3, 28);
  input.surcharges = [
    { id: "sur", effectiveDate: ld(2026, 3, 1), amount: 1_050_000 },
  ];
  input.regionalCoefficients = [
    { id: "rc", effectiveDate: ld(2026, 3, 1), percent: 20 },
  ];
  input.sickLeaves = [sick("s", 3, 30)];
  const result = await service.recalculate(input);
  expect(result.find((p) => p.sourceId === "sur:2026:03")?.gross).toBe(60_000);
  input.sickLeaves = [sick("s", 3, 30, 2)];
  expect(
    (await service.recalculate(input)).some(
      (p) => p.sourceId === "sur:2026:03",
    ),
  ).toBe(false);
});

it("резервная копия с разными источниками восстанавливает план, нулевой факт и перенос", async () => {
  const { service, repository, input } = setup();
  const data = await collectExportData(makeImportExportRepositories());
  data.bonuses = [
    {
      id: "bon:2026:01",
      date: ld(2026, 3, 25),
      type: "custom",
      amount: 300000,
    },
  ];
  data.overtime = [
    { id: "ot:1", date: ld(2026, 3, 24), hours: 2.5, multiplier: 1 },
  ];
  data.surcharges = [
    { id: "sur:2026:01", effectiveDate: ld(2026, 1, 1), amount: 100000 },
  ];
  data.sickLeaves = [sick("sick:2026:01", 4, 13, 5)];
  data.vacations = [vacation(12, 25, 14)];
  data.sickLeaveSettings = input.sickLeaveSettings;
  const fromBackup = (snapshot: typeof data) => ({
    ...input,
    settings: {
      ...snapshot.salaryPaymentSettings,
      salaryChanges: snapshot.salaries,
    },
    bonuses: snapshot.bonuses,
    overtime: snapshot.overtime,
    surcharges: snapshot.surcharges,
    sickLeaves: snapshot.sickLeaves,
    vacations: snapshot.vacations,
    sickLeaveSettings: snapshot.sickLeaveSettings!,
  });
  const original = fromBackup(data);
  const plan = await service.recalculate(original);
  const bonus = plan.find((p) => p.type === "bonus")!;
  const overtime = plan.find((p) => p.type === "overtime")!;
  await service.setFact(bonus.id, 0, original);
  const before = await service.setFact(overtime.id, 22222, original, {
    ...overtime,
    date: ld(2026, 3, 25),
  });
  data.payments = await repository.findAll();
  const restored = makeImportExportRepositories();
  await importFromFile(new File([JSON.stringify(data)], "all.json"), restored);
  const next = new PaymentsApplicationService(restored.payment);
  const after = await next.recalculate(
    fromBackup(await collectExportData(restored)),
  );
  expect(after).toEqual(before);
  expect(after.find((p) => p.type === "bonus")?.fact).toBe(0);
  const moved = after.find((p) => p.type === "overtime")!;
  expect(moved.fact).toBe(22222);
  expect(moved.date.toString()).toBe("2026-03-25");
});
