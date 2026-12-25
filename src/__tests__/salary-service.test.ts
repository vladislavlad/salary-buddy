import { expect, it, vi } from "vitest";
import { SalaryApplicationService } from "@/features/salary/model/SalaryApplicationService";
import {
  collectExportData,
  importFromFile,
} from "@/features/import-export/model/exportImport";
import { localDate } from "@/shared/types/local-date";
import { makeImportExportRepositories } from "./fixtures/importExportRepositories";

function change(month: number, amount = 12_000_000) {
  return { effectiveDate: localDate(2026, month, 1), amount };
}

it("две команды из одного снимка сохраняют обе записи с разными ID", async () => {
  const { salary } = makeImportExportRepositories();
  const first = new SalaryApplicationService(salary);
  const second = new SalaryApplicationService(salary);
  await Promise.all([first.save(change(3)), second.save(change(8))]);
  expect(await salary.findAll()).toEqual([
    { id: "sal:2026:01", ...change(1, 10_000_000) },
    { id: "sal:2026:02", ...change(3) },
    { id: "sal:2026:03", ...change(8) },
  ]);
  await Promise.all([
    first.remove("sal:2026:02"),
    second.save({ id: "sal:2026:03", ...change(9) }),
  ]);
  expect(
    (await salary.findAll()).map((item) => item.effectiveDate.month),
  ).toEqual([1, 9]);
});

it("правка после импорта сохраняет новые записи и не воссоздаёт удалённую", async () => {
  const repos = makeImportExportRepositories();
  const service = new SalaryApplicationService(repos.salary);
  const [old] = await service.findAll();
  const data = await collectExportData(repos);
  const imported = { id: "sal:2026:09", ...change(4) };
  data.salaries = [imported, { id: "sal:2026:10", ...change(6) }];
  await importFromFile(new File([JSON.stringify(data)], "new.json"), repos);
  const write = vi.spyOn(repos.salary, "saveAll");
  expect(await service.save({ ...old!, ...change(5) })).toMatchObject({
    ok: false,
  });
  expect(write).not.toHaveBeenCalled();
  const updated = { ...imported, ...change(7, 14_000_000) };
  await service.save(updated);
  await service.save(change(8));
  expect(await service.findAll()).toEqual([
    updated,
    data.salaries[1],
    { id: "sal:2026:11", ...change(8) },
  ]);
});

it.each([0, -1, 12.5, Number.NaN, Number.POSITIVE_INFINITY])(
  "не записывает недопустимый оклад %s ни при создании, ни при правке",
  async (amount) => {
    const { salary } = makeImportExportRepositories();
    const service = new SalaryApplicationService(salary);
    const write = vi.spyOn(salary, "saveAll");
    expect((await service.save(change(3, amount))).ok).toBe(false);
    expect(
      (await service.save({ ...change(3, amount), id: "sal:2026:01" })).ok,
    ).toBe(false);
    expect(write).not.toHaveBeenCalled();
  },
);

it("после сбоя записи следующая команда читает последнее сохранённое состояние", async () => {
  const { salary } = makeImportExportRepositories();
  const service = new SalaryApplicationService(salary);
  vi.spyOn(salary, "saveAll").mockRejectedValueOnce(new Error("Ошибка записи"));
  const [failed, saved] = await Promise.allSettled([
    service.save(change(3)),
    service.save(change(6)),
  ]);
  expect(failed.status).toBe("rejected");
  expect(saved).toMatchObject({ status: "fulfilled", value: { ok: true } });
  expect(
    (await service.findAll()).map((item) => item.effectiveDate.month),
  ).toEqual([1, 6]);
});
