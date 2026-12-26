import type { Overtime } from "@/features/overtime/model/overtime";
import type { Repository } from "@/shared/repository/Repository";
import { serializeRepositoryUpdate } from "@/shared/repository/serializeRepositoryUpdate";
import type {
  Bonus,
  CalendarData,
  LocalDate,
  Payment,
  RegionalCoefficientChange,
  SalaryCalculationSettings,
  SickLeave,
  SickLeaveSettings,
  SurchargeChange,
  Vacation,
} from "@/shared/types";
import {
  PaymentDateSchema,
  PaymentFactSchema,
  PAYMENT_FACT_ERROR,
} from "@/shared/types/payment";
import { indexFacts, paymentSourceKey } from "./calculation/paymentId";
import { calculateAll } from "@/features/payments/model/calculation-engine";

export interface PaymentCalculationInput {
  settings: SalaryCalculationSettings;
  bonuses: Bonus[];
  overtime?: Overtime[];
  surcharges: SurchargeChange[];
  regionalCoefficients?: RegionalCoefficientChange[];
  vacations: Vacation[];
  sickLeaves: SickLeave[];
  sickLeaveSettings: SickLeaveSettings;
  calendars: Map<number, CalendarData>;
}

function ndflsEqual(
  a: readonly { rate: number; amount: number }[],
  b: readonly { rate: number; amount: number }[],
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i]!.rate !== b[i]!.rate || a[i]!.amount !== b[i]!.amount) {
      return false;
    }
  }
  return true;
}

// Полное сравнение: при неполном списке полей пересчёт мог не попасть
// в хранилище (например, изменилась только часть РК или разбивка НДФЛ).
function paymentsEqual(a: Payment[], b: Payment[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const pa = a[i]!;
    const pb = b[i]!;
    if (
      pa.id !== pb.id ||
      pa.sourceId !== pb.sourceId ||
      pa.type !== pb.type ||
      pa.salaryAmount !== pb.salaryAmount ||
      pa.regionalCoefficientPercent !== pb.regionalCoefficientPercent ||
      pa.gross !== pb.gross ||
      pa.rcGross !== pb.rcGross ||
      pa.fact !== pb.fact ||
      pa.ndfl !== pb.ndfl ||
      pa.net !== pb.net ||
      pa.yearToDateGross !== pb.yearToDateGross ||
      pa.yearToDateRcGross !== pb.yearToDateRcGross ||
      pa.month !== pb.month ||
      !pa.date.equals(pb.date) ||
      pa.scheduledDate?.toString() !== pb.scheduledDate?.toString() ||
      pa.originalDate?.toString() !== pb.originalDate?.toString() ||
      !ndflsEqual(pa.ndfls, pb.ndfls)
    ) {
      return false;
    }
  }
  return true;
}

// У разных типов выплат в ранее сохранённых данных может совпадать sourceId.
function mergeFacts(computed: Payment[], existing: Payment[]): Payment[] {
  const factBySource = indexFacts(existing);

  return computed.map((cp) => {
    const fact = factBySource.get(paymentSourceKey(cp));
    return fact !== undefined ? { ...cp, fact } : cp;
  });
}

// При удалении последнего оклада расчёт приостановлен, но источники
// можно удалить и создать заново с тем же порядковым номером.
function hasSource(payment: Payment, input: PaymentCalculationInput): boolean {
  const { type, sourceId } = payment;
  switch (type) {
    case "bonus":
      return input.bonuses.some((b) => b.id === sourceId);
    case "overtime":
      return input.overtime?.some((o) => o.id === sourceId) ?? true;
    case "vacation":
      return input.vacations.some(
        (v) =>
          sourceId === v.id ||
          v.dates.some((day) => sourceId === `${v.id}:${day.year}`),
      );
    case "sick-leave":
    case "sick-leave-sfr":
    case "sick-leave-topup":
      return input.sickLeaves.some((s) => sourceId.startsWith(`${s.id}:`));
    default:
      return true;
  }
}

function withPaymentDate(payment: Payment, date: LocalDate): Payment {
  const scheduledDate = payment.scheduledDate ?? payment.date;
  if (date.equals(scheduledDate)) {
    return { ...payment, date: scheduledDate, scheduledDate: undefined };
  }
  const parsed = PaymentDateSchema.safeParse(date);
  if (!parsed.success) throw new Error(parsed.error.issues[0]!.message);
  return { ...payment, date: parsed.data, scheduledDate };
}

export class PaymentsApplicationService {
  constructor(
    private readonly paymentsRepository: Repository<Payment, string>,
  ) {}

  /** Возвращает сохранённые платежи без пересчёта. */
  getSaved(): Promise<Payment[]> {
    return serializeRepositoryUpdate(this.paymentsRepository, () =>
      this.paymentsRepository.findAll(),
    );
  }

  /** Пересчитывает выплаты и сохраняет результат. */
  recalculate(
    input: PaymentCalculationInput,
    isCurrent = () => true,
  ): Promise<Payment[]> {
    return serializeRepositoryUpdate(this.paymentsRepository, async () => {
      const existing = await this.paymentsRepository.findAll();
      if (!isCurrent()) return existing;

      if (input.settings.salaryChanges.length === 0) {
        const retained = existing.filter((p) => hasSource(p, input));
        if (retained.length !== existing.length) {
          await this.paymentsRepository.saveAll(retained);
        }
        return [];
      }

      const recalculated = mergeFacts(this.compute(input, existing), existing);
      if (!paymentsEqual(existing, recalculated)) {
        await this.paymentsRepository.saveAll(recalculated);
      }
      return recalculated;
    });
  }

  // Для обратного расчёта суммы нужен доход до выплаты на новой дате.
  previewDate(
    input: PaymentCalculationInput,
    payments: Payment[],
    target: Payment,
    date: LocalDate,
  ): Payment | undefined {
    const moved = payments.map((p) =>
      p.id === target.id ? withPaymentDate(p, date) : p,
    );
    return this.compute(input, moved).find(
      (p) => p.sourceId === target.sourceId && p.type === target.type,
    );
  }

  /** Сохраняет сумму и дату вместе с пересчитанными выплатами. */
  setFact(
    paymentId: string,
    factGross?: number,
    input?: PaymentCalculationInput,
    change?: { sourceId: string; type: Payment["type"]; date?: LocalDate },
  ): Promise<Payment[]> {
    return serializeRepositoryUpdate(this.paymentsRepository, async () => {
      if (
        factGross !== undefined &&
        !PaymentFactSchema.safeParse(factGross).success
      ) {
        throw new Error(PAYMENT_FACT_ERROR);
      }
      if (input && input.settings.salaryChanges.length === 0) {
        throw new Error("Добавьте оклад перед изменением выплаты");
      }
      const allPayments = await this.paymentsRepository.findAll();

      const target = allPayments.find((p) => p.id === paymentId);
      if (
        !target ||
        (change &&
          (change.sourceId !== target.sourceId || change.type !== target.type))
      ) {
        throw new Error("Список выплат изменился. Откройте выплату заново");
      }
      if (change?.date && !input)
        throw new Error("Для переноса нужен пересчёт выплат");
      const payment = change?.date
        ? withPaymentDate(target, change.date)
        : target;
      const updated = allPayments.map((p) =>
        p.id === paymentId ? { ...payment, fact: factGross } : p,
      );

      // Без input – только сохраняем факт, без пересчёта.
      if (!input) {
        await this.paymentsRepository.saveAll(updated);
        return updated;
      }

      // Доход за прошлый месяц может влиять на уже выплаченные отпускные.
      const recalculated = mergeFacts(this.compute(input, updated), updated);
      if (
        change &&
        !recalculated.some(
          (p) => p.sourceId === target.sourceId && p.type === target.type,
        )
      ) {
        throw new Error("Выплата больше не входит в расчёт");
      }
      await this.paymentsRepository.saveAll(recalculated);
      return recalculated;
    });
  }

  private compute(
    input: PaymentCalculationInput,
    existingPayments: Payment[],
  ): Payment[] {
    return calculateAll({
      ...input,
      calendarsByYear: input.calendars,
      existingPayments,
    });
  }
}
