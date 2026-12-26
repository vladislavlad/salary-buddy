import { createContext } from "react";
import type { LocalDate, Payment } from "@/shared/types";

export interface PaymentsContextValue {
  payments: Payment[];
  absenceError?: string | null;
  canEditFacts: boolean;
  previewDate: (payment: Payment, date: LocalDate) => Payment | undefined;
  setFact: (
    paymentId: string,
    factGross?: number,
    date?: LocalDate,
  ) => Promise<void>;
}

export const PaymentsContext = createContext<PaymentsContextValue | null>(null);
