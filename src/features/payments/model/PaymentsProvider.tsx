import { useCallback, useEffect, useMemo, useState } from "react";
import { useIsMutating, useQueryClient } from "@tanstack/react-query";
import { LOCAL_DATA_REPLACEMENT_KEY } from "@/shared/query/localQuery";
import { useSalaryProvider } from "@/features/salary/hooks/useSalaryProvider";
import { useSalaryPaymentSettingsProvider } from "@/features/salary-payment-settings/hooks/useSalaryPaymentSettingsProvider";
import { useOvertime } from "@/features/overtime/hooks/useOvertime";
import { useBonusesProvider } from "@/features/bonus/hooks/useBonusesProvider";
import { useVacationsProvider } from "@/features/vacation/hooks/useVacationsProvider";
import { useSickLeavesProvider } from "@/features/sick-leave/hooks/useSickLeavesProvider";
import { useSurchargeProvider } from "@/features/surcharge/hooks/useSurchargeProvider";
import { useRegionalCoefficientProvider } from "@/features/regional-coefficient/hooks/useRegionalCoefficientProvider";
import { useCalendar } from "@/features/calendar/hooks/useCalendar";
import type { Payment } from "@/shared/types";
import type { Repository } from "@/shared/repository/Repository";
import { runWithErrorToast } from "@/shared/ui/runWithErrorToast";
import { PaymentsContext } from "./PaymentsContext";
import {
  PaymentsApplicationService,
  type PaymentCalculationInput,
} from "./PaymentsApplicationService";

export function PaymentsProvider({
  children,
  repository,
}: {
  children: React.ReactNode;
  repository: Repository<Payment, string>;
}) {
  const { salaries, loading: salariesLoading } = useSalaryProvider();
  const { paymentSettings, loading: settingsLoading } =
    useSalaryPaymentSettingsProvider();
  const { bonuses, loading: bonusesLoading } = useBonusesProvider();
  const { overtime, loading: overtimeLoading } = useOvertime();
  const { surcharges, loading: surchargesLoading } = useSurchargeProvider();
  const { coefficients, loading: coefficientsLoading } =
    useRegionalCoefficientProvider();
  const { vacations, loading: vacationsLoading } = useVacationsProvider();
  const {
    sickLeaves,
    settings: sickLeaveSettings,
    loading: sickLeavesLoading,
  } = useSickLeavesProvider();
  const { calendars, isLoading: calendarLoading } = useCalendar();
  const [payments, setPayments] = useState<Payment[]>([]);
  const queryClient = useQueryClient();
  const replacingData =
    useIsMutating({ mutationKey: LOCAL_DATA_REPLACEMENT_KEY }) > 0;

  // Перезаписывающий пересчёт допустим только когда ВСЕ источники загружены.
  // Иначе частичный input затрёт facted-платежи ещё не загруженных источников.
  const sourcesReady =
    !replacingData &&
    !salariesLoading &&
    !settingsLoading &&
    !bonusesLoading &&
    !overtimeLoading &&
    !surchargesLoading &&
    !coefficientsLoading &&
    !vacationsLoading &&
    !sickLeavesLoading &&
    !calendarLoading;

  const service = useMemo(
    () => new PaymentsApplicationService(repository),
    [repository],
  );

  const input: PaymentCalculationInput = useMemo(
    () => ({
      settings: {
        ...paymentSettings,
        salaryChanges: salaries,
      },
      bonuses,
      overtime,
      surcharges,
      regionalCoefficients: coefficients,
      vacations,
      sickLeaves,
      sickLeaveSettings,
      calendars,
    }),
    [
      paymentSettings,
      salaries,
      bonuses,
      overtime,
      surcharges,
      coefficients,
      vacations,
      sickLeaves,
      sickLeaveSettings,
      calendars,
    ],
  );

  useEffect(() => {
    // Пока не все источники загружены, отдаём сохранённое без перезаписи –
    // иначе частичный input затрёт facted-платежи ещё не загруженных источников.
    let active = true;
    const result = sourcesReady
      ? service.recalculate(
          input,
          () =>
            active &&
            queryClient.isMutating({
              mutationKey: LOCAL_DATA_REPLACEMENT_KEY,
            }) === 0,
        )
      : service.getSaved();
    void runWithErrorToast(async () => {
      const next = await result;
      if (active) setPayments(next);
    });
    return () => {
      active = false;
    };
  }, [input, service, sourcesReady, queryClient]);

  const setFact = useCallback(
    async (paymentId: string, factGross?: number) => {
      if (
        !sourcesReady ||
        queryClient.isMutating({ mutationKey: LOCAL_DATA_REPLACEMENT_KEY }) > 0
      ) {
        throw new Error(
          "Дождитесь завершения загрузки данных перед изменением выплаты",
        );
      }
      const result = await service.setFact(
        paymentId,
        factGross,
        input,
      );
      setPayments(result);
    },
    [service, input, sourcesReady, queryClient],
  );

  const value = useMemo(
    () => ({ payments, canEditFacts: sourcesReady, setFact }),
    [payments, sourcesReady, setFact],
  );

  return (
    <PaymentsContext.Provider value={value}>
      {children}
    </PaymentsContext.Provider>
  );
}
