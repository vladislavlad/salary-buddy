import type { Overtime } from "@/features/overtime/model/overtime";
import type { Repository } from "@/shared/repository/Repository";
import { serializeRepositoryUpdate } from "@/shared/repository/serializeRepositoryUpdate";
import type {
  Bonus,
  CalendarData,
  Payment,
  RegionalCoefficientChange,
  SalaryCalculationSettings,
  SickLeave,
  SickLeaveSettings,
  SurchargeChange,
  Vacation,
} from "@/shared/types";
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
      pa.originalDate?.toString() !== pb.originalDate?.toString() ||
      !ndflsEqual(pa.ndfls, pb.ndfls)
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Накладывает fact из existing на пересчитанные платежи: если для sourceId
 * в existing есть факт – сохраняем его.
 */
function mergeFacts(computed: Payment[], existing: Payment[]): Payment[] {
  const factBySource = new Map<string, number>();
  for (const p of existing) {
    if (p.fact !== undefined) factBySource.set(p.sourceId, p.fact);
  }

  return computed.map((cp) => {
    const fact = factBySource.get(cp.sourceId);
    return fact !== undefined ? { ...cp, fact } : cp;
  });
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

      // Скрываем старый план, сохраняя факты до восстановления оклада.
      if (input.settings.salaryChanges.length === 0) return [];

      const recalculated = mergeFacts(this.compute(input, existing), existing);
      if (!paymentsEqual(existing, recalculated)) {
        await this.paymentsRepository.saveAll(recalculated);
      }
      return recalculated;
    });
  }

  /**
   * Устанавливает факт на платеже и пересчитывает зависимые выплаты.
   */
  setFact(
    paymentId: string,
    factGross?: number,
    input?: PaymentCalculationInput,
  ): Promise<Payment[]> {
    return serializeRepositoryUpdate(this.paymentsRepository, async () => {
      if (input && input.settings.salaryChanges.length === 0) {
        throw new Error("Добавьте оклад перед изменением выплаты");
      }
      const allPayments = await this.paymentsRepository.findAll();

      const target = allPayments.find((p) => p.id === paymentId);
      if (!target) return allPayments;

      const updated = allPayments.map((p) =>
        p.id === paymentId ? { ...p, fact: factGross } : p,
      );

      // Без input – только сохраняем факт, без пересчёта.
      if (!input) {
        await this.paymentsRepository.saveAll(updated);
        return updated;
      }

      // Доход за прошлый месяц может влиять на уже выплаченные отпускные.
      const recalculated = mergeFacts(this.compute(input, updated), updated);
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
