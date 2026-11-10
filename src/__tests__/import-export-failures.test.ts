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
    const updating = settingsService.updateSettings({ salaryPaymentDay: 12 });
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
