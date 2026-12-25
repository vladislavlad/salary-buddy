import { useMemo } from "react";
import { useQueries } from "@tanstack/react-query";
import type { CalendarData } from "@/shared/types";
import { fetchCalendar } from "@/features/calendar/model/calendar";
import { useCalendarSettingsProvider } from "@/features/calendar/hooks/useCalendarSettingsProvider";
import { CalendarContext } from "./CalendarContext";
import { MIN_DISPLAY_YEAR, MAX_DISPLAY_YEAR } from "@/shared/lib/yearSettings";

function range(from: number, to: number): number[] {
  const result: number[] = [];
  for (let y = from; y <= to; y++) {
    result.push(y);
  }
  return result;
}

export function CalendarProvider({ children }: { children: React.ReactNode }) {
  const {
    accountForCoronavirusDays,
    loading: settingsLoading,
    ready: settingsReady,
    error: settingsError,
    retry: retrySettings,
  } = useCalendarSettingsProvider();
  const displayYears = useMemo(
    () => range(MIN_DISPLAY_YEAR, MAX_DISPLAY_YEAR),
    [],
  );

  const calendarResults = useQueries({
    queries: displayYears.map((year) => ({
      queryKey: ["calendar", year, "covid", accountForCoronavirusDays] as const,
      queryFn: () => fetchCalendar(year, accountForCoronavirusDays),
      enabled: settingsReady,
      staleTime: Infinity,
      networkMode: "always" as const,
      retry: false,
    })),
  });

  const { calendars, fallbackYears, allLoaded } = useMemo(() => {
    const calMap = new Map<number, CalendarData>();
    const fbSet = new Set<number>();
    let loaded = true;

    for (let i = 0; i < displayYears.length; i++) {
      const result = calendarResults[i];
      if (!result) continue;

      if (result.isPending || result.isFetching) {
        loaded = false;
      }
      if (result.data) {
        calMap.set(displayYears[i]!, result.data.data);
        if (result.data.isFallback) {
          fbSet.add(displayYears[i]!);
        }
      }
    }

    return { calendars: calMap, fallbackYears: fbSet, allLoaded: loaded };
  }, [calendarResults, displayYears]);

  const failed = calendarResults.filter((result) => result.isError);
  const error =
    settingsError ?? (failed.length ? "Не удалось загрузить календарь" : null);
  const value = {
    calendars,
    fallbackYears,
    isLoading: settingsLoading || (!settingsError && !allLoaded),
    displayYears,
    error,
    retry() {
      if (settingsError) {
        retrySettings();
        return;
      }
      for (const result of failed) void result.refetch();
    },
  };

  return (
    <CalendarContext.Provider value={value}>
      {children}
    </CalendarContext.Provider>
  );
}
