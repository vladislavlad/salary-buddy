import { PAYMENT_FACT_ERROR } from "@/shared/types/payment";
import { PAYMENT_DAYS_ERROR, validPaymentDays } from "@/shared/types/salary";
import { generateFallbackCalendar } from "@/features/calendar/model/calendar-fallback";
import { createVacation } from "@/features/vacation/model/vacationRules";
import { createSickLeave } from "@/features/sick-leave/model/sickLeaveRules";
import { absenceConflict } from "@/shared/lib/absenceConflict";
import { MIN_DISPLAY_YEAR, MAX_DISPLAY_YEAR } from "@/shared/lib/yearSettings";
import type { CalendarData } from "@/shared/types";
import { serializeRepositoryUpdates } from "@/shared/repository/serializeRepositoryUpdate";
import {
  replaceRepositoryData,
  type RepositoryReplacement,
} from "@/shared/repository/replaceRepositoryData";
import {
  overtimeDayError,
  type Overtime,
} from "@/features/overtime/model/overtime";
import { DEFAULT_SALARY_PAYMENT_SETTINGS } from "@/features/salary-payment-settings/model/defaultSalaryPaymentSettings";
import type { SalaryPaymentSettingsRepository } from "@/features/salary-payment-settings/repository/SalaryPaymentSettingsRepository";
import type { SickLeaveSettingsRepository } from "@/features/sick-leave/repository/SickLeaveSettingsRepository";
import type { Repository } from "@/shared/repository/Repository";
import type {
  Bonus,
  Payment,
  PaymentType,
  RegionalCoefficientChange,
  Salary,
  SickLeave,
  SurchargeChange,
  Vacation,
} from "@/shared/types";
import type { SickLeaveSettings } from "@/shared/types/sick-leave";
import { ExportDataSchema, type ExportData } from "./exportDataSchema";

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
): Promise<ExportData> {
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

// Эти источники создаются при расчёте и могут ещё отсутствовать в payments.
function generatedSourceType(id: string): PaymentType | undefined {
  if (/^sal:\d+:\d{2}:a$/.test(id)) return "advance";
  if (/^sal:\d+:\d{2}:b$/.test(id)) return "salary";
  if (/^sur:\d+:\d{2}$/.test(id)) return "surcharge";
  if (/:emp:\d+-\d{2}:[ab]$/.test(id)) return "sick-leave";
  if (/:sfr:\d+-\d{2}$/.test(id)) return "sick-leave-sfr";
  if (/:topup:\d+-\d{2}:[ab]$/.test(id)) return "sick-leave-topup";
}

function validatePaymentSources(data: ExportData): void {
  const sources = new Map<string, PaymentType>();
  function register(id: string, type: PaymentType) {
    if (sources.has(id) || generatedSourceType(id)) {
      throw new Error("Идентификатор источника занят другой выплатой");
    }
    sources.set(id, type);
  }

  for (const bonus of data.bonuses) register(bonus.id, "bonus");
  for (const entry of data.overtime) register(entry.id, "overtime");
  for (const vacation of data.vacations) {
    register(vacation.id, "vacation");
    const years = new Set(vacation.dates.map((day) => day.year));
    for (const year of years) {
      if (year !== vacation.startDate.year)
        register(`${vacation.id}:${year}`, "vacation");
    }
  }

  const seen = new Set<string>();
  for (const { sourceId, type } of data.payments) {
    if (!sourceId.trim() || seen.has(sourceId)) {
      throw new Error(
        "Пустой или повторяющийся идентификатор источника выплаты",
      );
    }
    const owner = sources.get(sourceId) ?? generatedSourceType(sourceId);
    if (owner && owner !== type) {
      throw new Error("Тип выплаты не соответствует её источнику");
    }
    seen.add(sourceId);
  }
}

function validateImport(data: ExportData): void {
  if (!validPaymentDays(data.salaryPaymentSettings)) {
    throw new Error(PAYMENT_DAYS_ERROR);
  }
  if (
    data.salaries.some(
      ({ amount }) => !Number.isSafeInteger(amount) || amount <= 0,
    )
  ) {
    throw new Error("Оклад должен быть положительной суммой в целых копейках");
  }

  for (const section of [
    data.salaries,
    data.bonuses,
    data.overtime,
    data.vacations,
    data.surcharges,
    data.payments,
    data.sickLeaves,
    data.regionalCoefficients,
  ]) {
    const ids = new Set<string>();
    for (const { id } of section) {
      if (!id.trim() || ids.has(id)) {
        throw new Error(
          "Пустой или повторяющийся идентификатор в разделе файла",
        );
      }
      ids.add(id);
    }
  }

  validatePaymentSources(data);
  const hoursError = overtimeDayError(data.overtime);
  if (hoursError) throw new Error(hoursError);

  if (!data.vacations.length && !data.sickLeaves.length) return;
  // Для дат отпуска важны только праздники ст. 112 ТК РФ, сеть не нужна.
  const calendars = new Map<number, CalendarData>();
  for (let year = MIN_DISPLAY_YEAR; year <= MAX_DISPLAY_YEAR; year++) {
    calendars.set(year, generateFallbackCalendar(year));
  }
  for (const entry of [...data.vacations, ...data.sickLeaves]) {
    if (entry.dates.length !== entry.calendarDays) {
      throw new Error("Количество дат не совпадает с длительностью отсутствия");
    }
    const expected =
      "type" in entry
        ? createVacation([], entry, calendars)
        : createSickLeave([], entry, calendars);
    if (!expected.ok) throw new Error(expected.error);
    if (entry.dates.some((date, i) => !date.equals(expected.value.dates[i]!))) {
      throw new Error("Даты не совпадают с периодом отсутствия");
    }
  }
  const conflict = absenceConflict(data.vacations, data.sickLeaves);
  if (conflict) throw new Error(conflict);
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

  const validated = ExportDataSchema.safeParse(parsed);
  if (!validated.success) {
    const invalidFact = validated.error.issues.some(
      ({ path }) => path[0] === "payments" && path[2] === "fact",
    );
    if (invalidFact) throw new Error(PAYMENT_FACT_ERROR);
    throw new Error("Формат файла не совпадает с форматом данных Salary Buddy");
  }

  validateImport(validated.data);
  await replaceData(repos, validated.data);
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
