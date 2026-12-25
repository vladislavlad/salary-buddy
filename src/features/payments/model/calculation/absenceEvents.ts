import type {
  RawEvent,
  StabilizeVacationsParams,
  SickLeavePhaseParams,
} from "./types";
import { prepareIncome } from "./income";
import { calculateVacationPayment } from "./vacation";
import { calculateSickLeavePayments } from "./sick-leave";
import { getSalaryForDate } from "./salary";

export function stabilizeVacations(
  params: StabilizeVacationsParams,
): RawEvent[] {
  const { events, vacations, calendarsByYear, factBySource, minYear, maxYear } =
    params;

  const nonVacationEvents = events.filter((e) => e.type !== "vacation");
  // Отпускные не входят в собственную базу, поэтому достаточно одного прохода.
  const incomeForVacation = prepareIncome(nonVacationEvents, factBySource);
  const newVacationEvents: RawEvent[] = [];

  for (const v of vacations) {
    const yearsInRange = new Set<number>();
    for (const d of v.dates) {
      yearsInRange.add(d.year);
    }

    for (const year of yearsInRange) {
      const calendarData = calendarsByYear.get(year);
      if (!calendarData) continue;

      const result = calculateVacationPayment(
        v,
        vacations,
        year,
        calendarData,
        incomeForVacation,
        calendarsByYear,
      );
      if (!result) continue;

      if (
        result.paymentDate.year < minYear ||
        result.paymentDate.year > maxYear
      )
        continue;

      newVacationEvents.push({
        // Обе части могут выплачиваться в декабре. Различаем их по году дней отпуска.
        sourceId: year === v.startDate.year ? v.id : `${v.id}:${year}`,
        date: result.paymentDate,
        originalDate: result.originalDate,
        type: "vacation",
        grossKop: result.grossKop,
        salaryAmountKop: 0,
        rcKop: result.rcKop,
        month: v.startDate.month,
      });
    }
  }

  return [...nonVacationEvents, ...newVacationEvents];
}

export function calculateSickLeavePhase(
  params: SickLeavePhaseParams,
): RawEvent[] {
  const {
    events,
    sickLeaves,
    sickLeaveSettings,
    calendarsByYear,
    sortedChanges,
    sortedRegionalCoefficientChanges,
    paymentDatesByMonth,
    factBySource,
  } = params;

  const nonSickLeaveEvents = events.filter(
    (e) => !e.type.startsWith("sick-leave"),
  );
  // Отпускные входят в базу СДЗ для больничных (облагаются взносами).
  const incomeForSickLeave = prepareIncome(nonSickLeaveEvents, factBySource);

  const sickLeaveEvents = calculateSickLeavePayments(
    sickLeaves,
    sickLeaveSettings ?? { enableTopUp: false, topUpDaysLimitPerYear: 20 },
    calendarsByYear,
    incomeForSickLeave,
    (date) => getSalaryForDate(date, sortedChanges),
    paymentDatesByMonth,
    sortedRegionalCoefficientChanges,
  );

  return [...nonSickLeaveEvents, ...sickLeaveEvents];
}
