import { serializeRepositoryUpdates } from "@/shared/repository/serializeRepositoryUpdate";
import {
  replaceRepositoryData,
  type RepositoryReplacement,
} from "@/shared/repository/replaceRepositoryData";
import type { Overtime } from "@/features/overtime/model/overtime";
import { DEFAULT_SALARY_PAYMENT_SETTINGS } from "@/features/salary-payment-settings/model/defaultSalaryPaymentSettings";
import type { SalaryPaymentSettingsRepository } from "@/features/salary-payment-settings/repository/SalaryPaymentSettingsRepository";
import type { SickLeaveSettingsRepository } from "@/features/sick-leave/repository/SickLeaveSettingsRepository";
import type { Repository } from "@/shared/repository/Repository";
import type {
  Bonus,
  Payment,
  RegionalCoefficientChange,
  Salary,
  SickLeave,
  SurchargeChange,
  Vacation,
} from "@/shared/types";
import type { SickLeaveSettings } from "@/shared/types/sick-leave";
import { ExportDataSchema, type ExportData } from "@/shared/types/exportImport";

const DEFAULT_SICK_LEAVE_SETTINGS: SickLeaveSettings = {
  enableTopUp: false,
  topUpDaysLimitPerYear: 20,
};

export interface ExportImportRepositories {
  salary: Repository<Salary>;
  bonus: Repository<Bonus>;
  overtime: Repository<Overtime>;
  vacation: Repository<Vacation>;
  surcharge: Repository<SurchargeChange>;
  payment: Repository<Payment>;
  sickLeave: Repository<SickLeave>;
  regionalCoefficient: Repository<RegionalCoefficientChange>;
  salaryPaymentSettings: SalaryPaymentSettingsRepository;
  sickLeaveSettings: SickLeaveSettingsRepository;
}

/**
 * Собирает все данные из хранилищ в объект для экспорта.
 */
export async function collectExportData(
  repos: ExportImportRepositories,
): Promise<ReturnType<typeof ExportDataSchema.parse>> {
  return serializeRepositoryUpdates(Object.values(repos), async () => {
    const today = new Date();
    const exportDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;

    const [
      salaryPaymentSettings,
      salaries,
      bonuses,
      overtime,
      vacations,
      surcharges,
      payments,
      sickLeaves,
      sickLeaveSettings,
      regionalCoefficients,
    ] = await Promise.all([
      repos.salaryPaymentSettings.get(),
      repos.salary.findAll(),
      repos.bonus.findAll(),
      repos.overtime.findAll(),
      repos.vacation.findAll(),
      repos.surcharge.findAll(),
      repos.payment.findAll(),
      repos.sickLeave.findAll(),
      repos.sickLeaveSettings.get(),
      repos.regionalCoefficient.findAll(),
    ]);

    return ExportDataSchema.parse({
      exportDate,
      salaryPaymentSettings:
        salaryPaymentSettings ?? DEFAULT_SALARY_PAYMENT_SETTINGS,
      salaries,
      bonuses,
      overtime,
      vacations,
      surcharges,
      payments,
      sickLeaves,
      sickLeaveSettings: sickLeaveSettings ?? DEFAULT_SICK_LEAVE_SETTINGS,
      regionalCoefficients,
    });
  });
}

/**
 * Валидирует и загружает данные из JSON-файла.
 */
export async function importFromFile(
  file: File,
  repos: ExportImportRepositories,
): Promise<void> {
  const text = await file.text();

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("Файл не содержит корректный JSON");
  }

  let validated: ExportData;
  try {
    validated = ExportDataSchema.parse(parsed);
  } catch {
    throw new Error("Формат файла не совпадает с форматом данных Salary Buddy");
  }

  await replaceData(repos, validated);
}

/**
 * Очищает все хранилища.
 */
export async function clearAll(repos: ExportImportRepositories): Promise<void> {
  await replaceData(repos, null);
}

function listReplacement<T extends { id: string }>(
  repository: Repository<T>,
  next: T[] | null,
): RepositoryReplacement {
  return {
    async prepare() {
      const previous = await repository.findAll();
      return {
        apply: () =>
          next === null ? repository.clear() : repository.saveAll(next),
        restore: () => repository.saveAll(previous),
      };
    },
  };
}

function settingsReplacement<T>(
  repository: {
    get(): Promise<T | null>;
    save(value: T): Promise<void>;
    clear(): Promise<void>;
  },
  next: T | null,
): RepositoryReplacement {
  return {
    async prepare() {
      const previous = await repository.get();
      return {
        apply: () =>
          next === null ? repository.clear() : repository.save(next),
        restore: () =>
          previous === null ? repository.clear() : repository.save(previous),
      };
    },
  };
}

function replaceData(
  repos: ExportImportRepositories,
  data: ExportData | null,
): Promise<void> {
  return serializeRepositoryUpdates(Object.values(repos), () =>
    replaceRepositoryData([
      settingsReplacement(
        repos.salaryPaymentSettings,
        data?.salaryPaymentSettings ?? null,
      ),
      listReplacement(repos.salary, data?.salaries ?? null),
      listReplacement(repos.bonus, data?.bonuses ?? null),
      listReplacement(repos.overtime, data?.overtime ?? null),
      listReplacement(repos.vacation, data?.vacations ?? null),
      listReplacement(repos.surcharge, data?.surcharges ?? null),
      listReplacement(repos.payment, data?.payments ?? null),
      listReplacement(repos.sickLeave, data?.sickLeaves ?? null),
      settingsReplacement(
        repos.sickLeaveSettings,
        data === null
          ? null
          : (data.sickLeaveSettings ?? DEFAULT_SICK_LEAVE_SETTINGS),
      ),
      listReplacement(
        repos.regionalCoefficient,
        data?.regionalCoefficients ?? null,
      ),
    ]),
  );
}
