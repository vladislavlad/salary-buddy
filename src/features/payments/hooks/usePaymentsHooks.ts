import { useContext, useMemo } from "react";
import type { Payment } from "@/shared/types";
import { PaymentsContext } from "@/features/payments/model/PaymentsContext";

export function usePaymentsForYear(year: number): Payment[] {
  const payments = useContext(PaymentsContext)?.payments;
  return useMemo(
    () => payments?.filter((p) => p.date.year === year) ?? [],
    [payments, year],
  );
}

export function usePaymentsStore() {
  const ctx = useContext(PaymentsContext);
  if (!ctx)
    throw new Error("usePaymentsStore must be used within PaymentsProvider");
  return ctx;
}
