import type { ExportImportRepositories } from "@/features/import-export/model/exportImport";
import { DEFAULT_SALARY_PAYMENT_SETTINGS } from "@/features/salary-payment-settings/model/defaultSalaryPaymentSettings";
import { localDate } from "@/shared/types/local-date";
import { InMemoryRepository } from "./InMemoryRepository";
import { InMemorySettingsRepository } from "./InMemorySettingsRepository";

export function makeImportExportRepositories(): ExportImportRepositories {
  return {
    salary: new InMemoryRepository([
      {
        id: "sal:2026:01",
        effectiveDate: localDate(2026, 1, 1),
        amount: 10_000_000,
      },
    ]),
    bonus: new InMemoryRepository(),
    overtime: new InMemoryRepository(),
    vacation: new InMemoryRepository(),
    surcharge: new InMemoryRepository(),
    payment: new InMemoryRepository(),
    sickLeave: new InMemoryRepository(),
    regionalCoefficient: new InMemoryRepository(),
    salaryPaymentSettings: new InMemorySettingsRepository({
      ...DEFAULT_SALARY_PAYMENT_SETTINGS,
    }),
    sickLeaveSettings: new InMemorySettingsRepository(),
  };
}
