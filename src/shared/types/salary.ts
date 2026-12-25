import { z } from "zod";
import { PaymentDistributionSchema } from "./enums";
import { LocalDateSchema } from "./local-date";

// График двух выплат за периоды 1–15 и 16–конец месяца.
export const PAYMENT_DAYS = Array.from({ length: 15 }, (_, i) => ({
  advancePaymentDay: i + 16,
  salaryPaymentDay: i + 1,
}));

export const PAYMENT_DAYS_ERROR =
  "Выберите согласованные даты аванса и зарплаты в настройках зарплаты.";

// Изменение оклада (запись в списке) – amount хранится в копейках.
export const SalaryChangeSchema = z.object({
  id: z.string(),
  effectiveDate: LocalDateSchema, // дата начала действия оклада
  amount: z.number().min(0, "Оклад должен быть больше нуля"), // копейки
});

export type SalaryChange = z.infer<typeof SalaryChangeSchema>;

// Оклад как полноценная пользовательская сущность.
export const SalarySchema = SalaryChangeSchema;

export type Salary = z.infer<typeof SalarySchema>;

// Хранилище допускает чтение несогласованной пары для явного исправления
// пользователем. До исправления нельзя пересчитывать или импортировать её.
export const StoredPaymentSettingsSchema = z.object({
  advancePaymentDay: z.number().min(1).max(30),
  salaryPaymentDay: z.number().min(1).max(28),
  distribution: PaymentDistributionSchema,
});

export type SalaryPaymentSettings = z.infer<typeof StoredPaymentSettingsSchema>;

export function validPaymentDays(settings: SalaryPaymentSettings): boolean {
  return PAYMENT_DAYS.some(
    ({ advancePaymentDay, salaryPaymentDay }) =>
      settings.advancePaymentDay === advancePaymentDay &&
      settings.salaryPaymentDay === salaryPaymentDay,
  );
}

export const SalaryPaymentSettingsSchema = StoredPaymentSettingsSchema.refine(
  validPaymentDays,
  PAYMENT_DAYS_ERROR,
);

export const SalaryCalculationSettingsSchema =
  StoredPaymentSettingsSchema.extend({
    salaryChanges: z.array(SalaryChangeSchema),
  }).refine(validPaymentDays, PAYMENT_DAYS_ERROR);

export type SalaryCalculationSettings = z.infer<
  typeof SalaryCalculationSettingsSchema
>;
