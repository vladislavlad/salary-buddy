import { createContext } from "react";
import type { Salary } from "@/shared/types";
import type { SalaryService } from "./SalaryService";
import type { LocalQueryState } from "@/shared/query/localQuery";

export interface SalaryContextValue extends LocalQueryState {
  salaries: Salary[];
  saveSalary: SalaryService["save"];
  removeSalary: SalaryService["remove"];
}

export const SalaryContext = createContext<SalaryContextValue | null>(null);
