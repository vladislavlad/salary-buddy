import type { LocalQueryState } from "@/shared/query/localQuery";
import { createContext } from "react";
import type { SalaryPaymentSettings } from "@/shared/types";

export interface SalaryPaymentSettingsContextValue extends LocalQueryState {
  paymentSettings: SalaryPaymentSettings;
  updatePaymentSettings: (
    updates: Partial<SalaryPaymentSettings>,
  ) => Promise<void>;
}

export const SalaryPaymentSettingsContext =
  createContext<SalaryPaymentSettingsContextValue | null>(null);
