import type { LocalQueryState } from "@/shared/query/localQuery";
import { createContext } from "react";

export interface CalendarSettingsContextValue extends LocalQueryState {
  accountForCoronavirusDays: boolean;
  retry(): void;
}

export const CalendarSettingsContext =
  createContext<CalendarSettingsContextValue | null>(null);
