import { z } from "zod";
import { OvertimeSchema } from "@/features/overtime/model/overtime";
import {
  SalarySchema,
  StoredPaymentSettingsSchema,
} from "@/shared/types/salary";
import { BonusSchema } from "@/shared/types/bonus";
import { VacationSchema } from "@/shared/types/vacation";
import { SurchargeChangeSchema } from "@/shared/types/surcharge";
import { PaymentSchema } from "@/shared/types/payment";
import {
  SickLeaveSchema,
  SickLeaveSettingsSchema,
} from "@/shared/types/sick-leave";
import { RegionalCoefficientChangeSchema } from "@/shared/types/regionalCoefficient";

export const ExportDataSchema = z.object({
  exportDate: z.string(),
  salaryPaymentSettings: StoredPaymentSettingsSchema,
  salaries: SalarySchema.array(),
  bonuses: BonusSchema.array(),
  overtime: OvertimeSchema.array().default([]),
  vacations: VacationSchema.array(),
  surcharges: SurchargeChangeSchema.array(),
  payments: PaymentSchema.array(),
  sickLeaves: SickLeaveSchema.array().optional().default([]),
  sickLeaveSettings: SickLeaveSettingsSchema.optional(),
  regionalCoefficients: RegionalCoefficientChangeSchema.array()
    .optional()
    .default([]),
});

export type ExportData = z.infer<typeof ExportDataSchema>;
