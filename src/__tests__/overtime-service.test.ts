import { expect, it } from "vitest";
import { OvertimeApplicationService } from "@/features/overtime/model/OvertimeApplicationService";
import { localDate } from "@/shared/types/local-date";
import { makeImportExportRepositories } from "./fixtures/importExportRepositories";

const date = localDate(2026, 3, 20);
const shift = { date, hours: 13, multiplier: 1 } as const;

it("две одновременные записи на 13 и 12 часов не превышают суточный предел", async () => {
  const { overtime } = makeImportExportRepositories();
  const a = new OvertimeApplicationService(overtime);
  const b = new OvertimeApplicationService(overtime);
  const [first, second] = await Promise.all([
    a.save(shift),
    b.save({ ...shift, hours: 12, multiplier: 3 }),
  ]);
  expect(first.ok).toBe(true);
  expect(second).toMatchObject({
    ok: false,
    error: expect.stringContaining("24"),
  });
  expect(await overtime.findAll()).toHaveLength(1);
  expect((await b.save({ ...shift, hours: 11 })).ok).toBe(true);
  expect((await a.save({ ...shift, hours: 0.5 })).ok).toBe(false);
});

it("при изменении часов и переносе учитывает только остальные записи выбранного дня", async () => {
  const { overtime } = makeImportExportRepositories();
  const service = new OvertimeApplicationService(overtime);
  const tomorrow = date.add({ days: 1 });
  await overtime.saveAll([
    { ...shift, id: "a" },
    { ...shift, id: "b", hours: 9 },
    { ...shift, id: "c", date: tomorrow, hours: 10.5 },
  ]);
  expect((await service.save({ ...shift, hours: 15 }, "a")).ok).toBe(true);
  const before = await overtime.findAll();
  expect((await service.save({ ...shift, hours: 15.5 }, "a")).ok).toBe(false);
  expect(
    (await service.save({ ...shift, date: tomorrow, hours: 14 }, "a")).ok,
  ).toBe(false);
  expect(await overtime.findAll()).toEqual(before);
  expect(
    (await service.save({ ...shift, date: tomorrow, hours: 13.5 }, "a")).ok,
  ).toBe(true);
});

it("принимает ровно сутки из дробных часов без ошибки округления", async () => {
  const { overtime } = makeImportExportRepositories();
  const service = new OvertimeApplicationService(overtime);
  for (const hours of [0.1, 16.1, 7.8]) {
    expect((await service.save({ ...shift, hours })).ok).toBe(true);
  }
  expect((await service.save({ ...shift, hours: 0.001 })).ok).toBe(false);
});
