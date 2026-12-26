import { z } from "zod";
import type { LocalDate } from "./local-date";
import { LocalDateSchema } from "./local-date";
import { MAX_DISPLAY_YEAR, MIN_DISPLAY_YEAR } from "../lib/yearSettings";

export const PaymentDateSchema = LocalDateSchema.refine(
  (date) => date.year >= MIN_DISPLAY_YEAR && date.year <= MAX_DISPLAY_YEAR,
  `Выберите дату с ${MIN_DISPLAY_YEAR} по ${MAX_DISPLAY_YEAR} год`,
);

// Разбивка НДФЛ по ставкам для одной выплаты
export interface TaxBracketBreakdown {
  rate: number; // ставка в % (13, 15, 18, 20, 22)
  amount: number; // сумма налога по этой ставке (копейки)
}

// Единый список типов выплат – источник истины для Payment и PaymentSchema.
const PAYMENT_TYPES = [
  "advance",
  "salary",
  "vacation",
  "bonus",
  "overtime",
  "surcharge",
  "sick-leave",
  "sick-leave-sfr",
  "sick-leave-topup",
] as const;

export type PaymentType = (typeof PAYMENT_TYPES)[number];

// Информация о выплате – единый источник данных для календаря и итогов
// Все денежные поля хранятся в копейках.
export interface Payment {
  id: string; // pay:{year}:{month}:{day}:{increment} – уникальный ID платежа
  sourceId: string; // ID сущности-источника: sal:{y}:{m}:a, bon:{y}:{seq}, vac:{y}:{seq}, sur:{y}:{m}
  date: LocalDate; // фактическая дата выплаты (после смещения на выходные)
  scheduledDate?: LocalDate; // план с учётом выходных, если дата задана вручную
  originalDate?: LocalDate; // исходная дата до смещения (нет у премий и доплат)
  type: PaymentType;
  salaryAmount: number; // оклад на момент выплаты, копейки (0 для отпускных, премий и доплат)
  regionalCoefficientPercent?: number; // применённый районный коэффициент в % (опционально, для отображения)
  gross: number; // плановая сумма до НДФЛ, копейки (для доплаты – сумма без налога)
  rcGross?: number; // плановая часть РК в gross, копейки
  fact?: number; // фактическая gross-сумма, копейки (если подтверждена)
  ndfls: TaxBracketBreakdown[]; // разбивка НДФЛ по ставкам [{ставка, размер}, ...]
  ndfl: number; // итоговый НДФЛ = сумма всех элементов ndfls, копейки (0 для доплаты)
  net: number; // на руки, копейки (рассчитан от fact если есть, иначе от gross)
  yearToDateGross: number; // накопленный gross с начала года после этой выплаты, копейки
  yearToDateRcGross?: number; // накопленная часть РК с начала года после этой выплаты, копейки (отдельная база НДФЛ)
  month?: number; // месяц выплаты (1-12, нет у премий)
}

export const PAYMENT_FACT_ERROR =
  "Фактическая сумма должна быть целым числом копеек от 0 до 9 007 199 254 740 991";
export const PaymentFactSchema = z.number().int().nonnegative().safe();

export const PaymentSchema = z
  .object({
    id: z.string(),
    sourceId: z.string(),
    date: LocalDateSchema,
    scheduledDate: LocalDateSchema.optional(),
    originalDate: LocalDateSchema.optional(),
    type: z.enum(PAYMENT_TYPES),
    salaryAmount: z.number(),
    regionalCoefficientPercent: z.number().optional(),
    gross: z.number(),
    rcGross: z.number().nonnegative().optional(),
    fact: PaymentFactSchema.optional(),
    ndfls: z.array(z.object({ rate: z.number(), amount: z.number() })),
    ndfl: z.number(),
    net: z.number(),
    yearToDateGross: z.number(),
    yearToDateRcGross: z.number().optional(),
    month: z.number().optional(),
  })
  .refine(
    (p) => !p.scheduledDate || PaymentDateSchema.safeParse(p.date).success,
    { path: ["date"], message: "Дата переноса вне календаря" },
  );
