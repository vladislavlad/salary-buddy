import type { LocalDate, PaymentType } from "@/shared/types";
import { paymentSourceKey, type PaymentSourceKey } from "./paymentId";
import type { RawEvent } from "./types";

/**
 * Доход для среднего заработка учитывается по МЕСЯЦУ НАЧИСЛЕНИЯ (за который
 * заработан), а не по дате фактической выплаты. Например, зарплата за февраль,
 * выплаченная в начале марта, относится к февралю.
 */
export interface IncomeRecord {
  type: PaymentType;
  /** Первый день месяца начисления – по нему определяется расчётный период. */
  accrualDate: LocalDate;
  grossKop: number;
  factKop?: number;
  /** Часть gross, относящаяся к районному коэффициенту (для выделения в отдельную базу НДФЛ). */
  rcKop?: number;
}

export function prepareIncome(
  events: readonly RawEvent[],
  factBySource: ReadonlyMap<PaymentSourceKey, number>,
): IncomeRecord[] {
  return events.map((event) => ({
    type: event.type,
    accrualDate: event.accrualDate ?? event.date,
    grossKop: event.grossKop,
    factKop: factBySource.get(paymentSourceKey(event)),
    rcKop: event.rcKop,
  }));
}
