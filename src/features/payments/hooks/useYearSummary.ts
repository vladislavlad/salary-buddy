import { useMemo } from "react";
import type { Payment, Vacation, SickLeave } from "@/shared/types";
import { calculateYearSummary, type YearSummary } from "../model/yearSummary";

export function useYearSummary(
  payments: Payment[],
  vacations: Vacation[],
  sickLeaves: SickLeave[],
  year: number,
): YearSummary {
  return useMemo(
    () => calculateYearSummary(payments, vacations, sickLeaves, year),
    [payments, vacations, sickLeaves, year],
  );
}
