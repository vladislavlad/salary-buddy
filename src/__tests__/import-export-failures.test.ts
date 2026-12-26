import { describe, expect, it, vi } from "vitest";
import {
  clearAll,
  collectExportData,
  importFromFile,
} from "@/features/import-export/model/exportImport";
import { SalaryPaymentSettingsApplicationService } from "@/features/salary-payment-settings/model/SalaryPaymentSettingsApplicationService";
import { RepositoryRestoreError } from "@/shared/repository/replaceRepositoryData";
import { serializeRepositoryUpdates } from "@/shared/repository/serializeRepositoryUpdate";
import { makeImportExportRepositories } from "./fixtures/importExportRepositories";

async function setup() {
  const repos = makeImportExportRepositories();
  const before = await collectExportData(repos);
  const next = {
    ...before,
    salaries: before.salaries.map((salary) => ({
      ...salary,
      amount: 20_000_000,
    })),
    salaryPaymentSettings: {
      ...before.salaryPaymentSettings,
      advancePaymentDay: 18,
      salaryPaymentDay: 3,
    },
  };
  return {
    repos,
    before,
    file: { text: async () => JSON.stringify(next) } as File,
  };
}

describe("Согласованность импорта и очистки", () => {
  it("отклоняет невалидный файл до любых записей", async () => {
    const { repos, before } = await setup();
    const write = vi.spyOn(repos.salaryPaymentSettings, "save");
    await expect(
      importFromFile({ text: async () => "{}" } as File, repos),
    ).rejects.toThrow("Формат");
    expect(write).not.toHaveBeenCalled();
    expect(await collectExportData(repos)).toEqual(before);
  });

  it("без настроек выплат отклоняет даже полный набор остальных разделов", async () => {
    const { repos, before } = await setup();
    const input = { ...before, salaryPaymentSettings: undefined };
    const write = vi.spyOn(repos.salary, "saveAll");
    await expect(importFromFile(new File([JSON.stringify(input)], "missing.json"), repos))
      .rejects.toThrow("Формат");
    expect(write).not.toHaveBeenCalled();
    expect(await collectExportData(repos)).toEqual(before);
  });

  it("ошибка снимка отменяет импорт до первой записи", async () => {
    const { repos, file } = await setup();
    vi.spyOn(repos.regionalCoefficient, "findAll").mockRejectedValueOnce(
      new Error("Нет чтения"),
    );
    const write = vi.spyOn(repos.salaryPaymentSettings, "save");
    await expect(importFromFile(file, repos)).rejects.toThrow("Нет чтения");
    expect(write).not.toHaveBeenCalled();
  });

  it("восстанавливает записанные разделы и прекращает дальнейшие записи", async () => {
    const { repos, file, before } = await setup();
    vi.spyOn(repos.bonus, "saveAll").mockRejectedValueOnce(new Error("Квота"));
    const untouched = vi.spyOn(repos.overtime, "saveAll");
    await expect(importFromFile(file, repos)).rejects.toThrow("Квота");
    expect(untouched).not.toHaveBeenCalled();
    expect(await collectExportData(repos)).toEqual(before);
    await importFromFile(file, repos);
    expect((await repos.salary.findAll())[0]?.amount).toBe(20_000_000);
  });

  it("восстанавливает и раздел, который изменился перед ошибкой, и отсутствие настроек", async () => {
    const { repos, file, before } = await setup();
    const originalSave = repos.regionalCoefficient.saveAll.bind(
      repos.regionalCoefficient,
    );
    vi.spyOn(repos.regionalCoefficient, "saveAll").mockImplementationOnce(
      async (items) => {
        await originalSave(items);
        throw new Error("Сбой после записи");
      },
    );
    await expect(importFromFile(file, repos)).rejects.toThrow(
      "Сбой после записи",
    );
    expect(await repos.sickLeaveSettings.get()).toBeNull();
    expect(await collectExportData(repos)).toEqual(before);
  });

  it("сообщает об отказе восстановления и продолжает восстанавливать остальные разделы", async () => {
    const { repos, file, before } = await setup();
    vi.spyOn(repos.bonus, "saveAll").mockRejectedValue(
      new Error("Постоянный отказ"),
    );
    await expect(importFromFile(file, repos)).rejects.toBeInstanceOf(
      RepositoryRestoreError,
    );
    expect(await repos.salary.findAll()).toEqual(before.salaries);
    expect(await repos.salaryPaymentSettings.get()).toEqual(
      before.salaryPaymentSettings,
    );
  });

  it("при неудачной очистке возвращает уже очищенные данные", async () => {
    const { repos, before } = await setup();
    vi.spyOn(repos.bonus, "clear").mockRejectedValueOnce(
      new Error("Удаление запрещено"),
    );
    await expect(clearAll(repos)).rejects.toThrow("Удаление запрещено");
    expect(await collectExportData(repos)).toEqual(before);
    await clearAll(repos);
    expect(await repos.salary.findAll()).toEqual([]);
    expect(await repos.salaryPaymentSettings.get()).toBeNull();
  });

  it("экспорт и изменение настроек ждут завершения неудачного импорта", async () => {
    const { repos, file, before } = await setup();
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started = () => {};
    const entered = new Promise<void>((resolve) => {
      started = resolve;
    });
    vi.spyOn(repos.salary, "saveAll").mockImplementationOnce(async () => {
      started();
      await gate;
      throw new Error("Сбой");
    });
    const importing = importFromFile(file, repos);
    const failure = expect(importing).rejects.toThrow("Сбой");
    await entered;
    let exported = false;
    const exporting = collectExportData(repos).then((data) => {
      exported = true;
      return data;
    });
    const settingsService = new SalaryPaymentSettingsApplicationService(
      repos.salaryPaymentSettings,
    );
    const updating = settingsService.updateSettings({
      advancePaymentDay: 27,
      salaryPaymentDay: 12,
    });
    await Promise.resolve();
    expect(exported).toBe(false);
    release();
    await failure;
    expect(await exporting).toEqual(before);
    await updating;
    expect((await repos.salaryPaymentSettings.get())?.salaryPaymentDay).toBe(
      12,
    );
  });

  it("пакеты с разным порядком общих репозиториев не блокируют друг друга", async () => {
    const a = {},
      b = {};
    const order: number[] = [];
    await Promise.all([
      serializeRepositoryUpdates([a, b], async () => {
        order.push(1);
      }),
      serializeRepositoryUpdates([b, a], async () => {
        order.push(2);
      }),
    ]);
    expect(order).toEqual([1, 2]);
  });
});

const vacation = {
  id: "v",
  startDate: "2026-03-07",
  calendarDays: 2,
  dates: ["2026-03-07", "2026-03-09"],
  type: "paid",
};
const sick = {
  id: "s",
  startDate: "2026-03-09",
  calendarDays: 2,
  dates: ["2026-03-09", "2026-03-10"],
  reason: "illness",
  experience: "8plus",
};
const salary = {
  id: "salary",
  effectiveDate: "2026-01-01",
  amount: 20_000_000,
};

it.each([
  [
    "неравномерный график",
    { salaryPaymentSettings: { advancePaymentDay: 26, salaryPaymentDay: 3 } },
  ],
  [
    "аванс в первой половине",
    { salaryPaymentSettings: { advancePaymentDay: 15, salaryPaymentDay: 5 } },
  ],
  [
    "зарплата после 15-го",
    { salaryPaymentSettings: { advancePaymentDay: 25, salaryPaymentDay: 16 } },
  ],
  ["нулевой оклад", { salaries: [{ ...salary, amount: 0 }] }],
  ["доля копейки", { salaries: [{ ...salary, amount: 0.5 }] }],
  [
    "дробный день аванса",
    { salaryPaymentSettings: { advancePaymentDay: 12.7 } },
  ],
  [
    "дробный день зарплаты",
    { salaryPaymentSettings: { salaryPaymentDay: 5.5 } },
  ],
  ["повтор ID", { salaries: [salary, salary] }],
  [
    "пустой отпуск",
    { vacations: [{ ...vacation, calendarDays: 7, dates: [] }] },
  ],
  [
    "праздник в отпуске",
    { vacations: [{ ...vacation, dates: ["2026-03-07", "2026-03-08"] }] },
  ],
  [
    "пропуск дня болезни",
    { sickLeaves: [{ ...sick, dates: ["2026-03-09", "2026-03-11"] }] },
  ],
  ["два отпуска", { vacations: [vacation, { ...vacation, id: "v2" }] }],
  ["два больничных", { sickLeaves: [sick, { ...sick, id: "s2" }] }],
  ["болезнь в отпуске", { vacations: [vacation], sickLeaves: [sick] }],
] as const)("импорт до замены всех разделов отклоняет %s", async (_, patch) => {
  const { repos, before } = await setup();
  const snapshot = vi.spyOn(repos.salaryPaymentSettings, "get");
  const data = {
    ...before,
    ...patch,
    salaryPaymentSettings: {
      ...before.salaryPaymentSettings,
      ...("salaryPaymentSettings" in patch ? patch.salaryPaymentSettings : {}),
    },
  };
  await expect(
    importFromFile(new File([JSON.stringify(data)], "bad.json"), repos),
  ).rejects.toThrow();
  expect(snapshot).not.toHaveBeenCalled();
  expect(await collectExportData(repos)).toEqual(before);
});

const advance = {
  id: "p",
  type: "advance",
  date: "2026-01-23",
  sourceId: "sal:2026:01:a",
  salaryAmount: 10_000_000,
  gross: 5_000_000,
  fact: 56_789,
  ndfls: [],
  ndfl: 0,
  net: 56_789,
  yearToDateGross: 56_789,
};
const bonus = { id: "bon", type: "custom", date: "2026-03-20", amount: 123456 };
const overtime = { id: "ot", date: "2026-03-20", hours: 13, multiplier: 1 };

it.each([
  [
    "ID премии совпал с авансом",
    { payments: [advance], bonuses: [{ ...bonus, id: advance.sourceId }] },
  ],
  [
    "ID переработки совпал с будущей зарплатой",
    { overtime: [{ ...overtime, id: "sal:2027:03:b" }] },
  ],
  [
    "ID премии совпал с доплатой",
    { bonuses: [{ ...bonus, id: "sur:2026:03" }] },
  ],
  [
    "один ID премии и переработки",
    { bonuses: [bonus], overtime: [{ ...overtime, id: bonus.id }] },
  ],
  [
    "повтор источника при разных ID выплат",
    { payments: [advance, { ...advance, id: "other" }] },
  ],
  ["перепутан тип источника", { payments: [{ ...advance, type: "bonus" }] }],
  ["пустой источник", { payments: [{ ...advance, sourceId: " " }] }],
  [
    "ID части отпуска совпал с премией",
    {
      vacations: [
        {
          ...vacation,
          startDate: "2026-12-31",
          dates: ["2026-12-31", "2027-01-09"],
        },
      ],
      bonuses: [{ ...bonus, id: "v:2027" }],
    },
  ],
  [
    "ID премии совпал с частью больничного",
    { sickLeaves: [sick], bonuses: [{ ...bonus, id: "s:emp:2026-03:a" }] },
  ],
  ["отрицательный факт", { payments: [{ ...advance, fact: -12345 }] }],
  ["доля копейки в факте", { payments: [{ ...advance, fact: 0.5 }] }],
  [
    "небезопасная сумма факта",
    { payments: [{ ...advance, fact: Number.MAX_SAFE_INTEGER + 1 }] },
  ],
  [
    "25 часов за день",
    { overtime: [overtime, { ...overtime, id: "two", hours: 12 }] },
  ],
] as const)("отклоняет импорт до первой записи — %s", async (_, patch) => {
  const { repos, before } = await setup();
  const save = vi.spyOn(repos.salaryPaymentSettings, "save");
  const data = { ...before, salaries: [salary], ...patch };
  await expect(
    importFromFile(new File([JSON.stringify(data)], "conflict.json"), repos),
  ).rejects.toThrow();
  expect(save).not.toHaveBeenCalled();
  expect(await collectExportData(repos)).toEqual(before);
});

it("принимает нулевой и отсутствующий факт, а также ровно 24 часа за день", async () => {
  const { repos, before } = await setup();
  const data = {
    ...before,
    payments: [
      { ...advance, fact: 0 },
      {
        ...advance,
        id: "other",
        sourceId: "sal:2026:01:b",
        type: "salary",
        fact: undefined,
      },
    ],
    overtime: [
      overtime,
      { ...overtime, id: "two", hours: 11 },
      { ...overtime, id: "three", date: "2026-03-21" },
    ],
  };
  await importFromFile(new File([JSON.stringify(data)], "valid.json"), repos);
  expect((await repos.payment.findAll()).map((p) => p.fact)).toEqual([
    0,
    undefined,
  ]);
  expect(await repos.overtime.findAll()).toHaveLength(3);
});
