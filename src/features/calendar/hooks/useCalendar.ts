import type { CalendarData } from "@/shared/types";
import { useContext } from "react";
import { CalendarContext } from "@/features/calendar/model/CalendarContext";

export function useCalendar() {
  const ctx = useContext(CalendarContext);
  if (!ctx)
    throw new Error("useCalendar must be used within CalendarProvider");
  return ctx;
}

export function useCalendarForYear(year: number): CalendarData | null {
  const { calendars } = useCalendar();
  return calendars.get(year) ?? null;
}
