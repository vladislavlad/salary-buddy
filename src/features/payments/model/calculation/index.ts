import type { Payment } from "@/shared/types";
import { absenceConflict } from "@/shared/lib/absenceConflict";
import { MIN_DISPLAY_YEAR, MAX_DISPLAY_YEAR } from "@/shared/lib/yearSettings";
import type { CalculateAllInput } from "./types";
import { buildSalaryEvents, addBonusEvents } from "./salaryEvents";
import { buildOvertimeEvents } from "./overtime";
import { stabilizeVacations, calculateSickLeavePhase } from "./absenceEvents";
import { buildPaymentsWithNdfl } from "./paymentsWithNdfl";
import { sortSalaryChanges } from "./salary";
import { sortSurchargeChanges } from "./surcharge";
import { sortRegionalCoefficientChanges } from "./regionalCoefficient";

export {
  buildSalaryEvents,
  addBonusEvents,
  stabilizeVacations,
  calculateSickLeavePhase,
  buildPaymentsWithNdfl,
};
export type {
  CalculateAllInput,
  RawEvent,
  BuildSalaryParams,
  StabilizeVacationsParams,
  SickLeavePhaseParams,
  NdflPhaseParams,
} from "./types";
export { grossFromNet } from "./netGross";

export function calculateAll(input: CalculateAllInput): Payment[] {
  const {
    settings,
    bonuses,
    overtime = [],
    surcharges,
    regionalCoefficients,
    vacations,
    sickLeaves,
    calendarsByYear,
    existingPayments = [],
    recalcFrom,
  } = input;

  const conflict = absenceConflict(vacations, sickLeaves);
  if (conflict) throw new Error(conflict);

  const sortedChanges = sortSalaryChanges(settings.salaryChanges);
  if (sortedChanges.length === 0) return [];

  const sortedSurchargeChanges = sortSurchargeChanges(surcharges ?? []);
  const sortedRegionalCoefficientChanges = sortRegionalCoefficientChanges(
    regionalCoefficients ?? [],
  );

  const firstChangeYear = sortedChanges[0]!.effectiveDate.year;
  const lastChangeYear =
    sortedChanges[sortedChanges.length - 1]!.effectiveDate.year;
  const minYear = Math.min(firstChangeYear, MIN_DISPLAY_YEAR);
  const maxYear = Math.max(lastChangeYear, MAX_DISPLAY_YEAR);

  // Формируем авансы, зарплаты, доплаты, премии и переработки.
  const { events, paymentDatesByMonth } = buildSalaryEvents({
    settings,
    sortedChanges,
    sortedSurchargeChanges,
    sortedRegionalCoefficientChanges,
    vacations,
    sickLeaves,
    calendarsByYear,
    minYear,
    maxYear,
  });

  events.push(
    ...addBonusEvents(
      bonuses,
      sortedChanges,
      sortedRegionalCoefficientChanges,
      minYear,
      maxYear,
    ),
  );
  events.push(
    ...buildOvertimeEvents(
      overtime,
      events,
      calendarsByYear,
      sortedChanges,
      sortedRegionalCoefficientChanges,
      sortedSurchargeChanges,
    ),
  );

  // Карта фактов из существующих платежей – учитывается в доходе для отпускных и НДФЛ
  const factBySource = new Map<string, number>();
  for (const p of existingPayments) {
    if (p.fact !== undefined) {
      factBySource.set(p.sourceId, p.fact);
    }
  }

  const eventsWithVacations = stabilizeVacations({
    events,
    vacations,
    calendarsByYear,
    factBySource,
    minYear,
    maxYear,
  });

  const allEvents = calculateSickLeavePhase({
    events: eventsWithVacations,
    sickLeaves,
    sickLeaveSettings: input.sickLeaveSettings,
    calendarsByYear,
    sortedChanges,
    sortedRegionalCoefficientChanges,
    paymentDatesByMonth,
    factBySource,
  });

  return buildPaymentsWithNdfl({
    events: allEvents,
    existingPayments,
    recalcFrom,
    factBySource,
    minYear,
  });
}
