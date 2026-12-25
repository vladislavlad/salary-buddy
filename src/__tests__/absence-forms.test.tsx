import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SickLeaveManager } from "@/features/sick-leave/ui/SickLeaveManager";
import { VacationManager } from "@/features/vacation/ui/VacationManager";
import { SickLeavesContext } from "@/features/sick-leave/model/SickLeavesContext";
import { VacationsContext } from "@/features/vacation/model/VacationContext";
import { CalendarContext } from "@/features/calendar/model/CalendarContext";
import { localDate } from "@/shared/types/local-date";
import { toast } from "@/shared/ui/use-toast";

vi.mock("@/shared/ui/use-toast", () => ({ toast: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const startDate = localDate(2026, 3, 1);
const record = { id: "1", startDate, calendarDays: 1, dates: [startDate] };

it.each([
  ["отпуск", false],
  ["отпуск", true],
  ["больничный", false],
  ["больничный", true],
] as const)(
  "%s, редактирование %s — отказ сохраняет форму и введённые дни",
  async (kind, editing) => {
    const save = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, error: "Проверьте период" })
      .mockResolvedValueOnce({ ok: true, value: record });
    const state = { loading: false, ready: true, error: null, reload: vi.fn() };
    render(
      <CalendarContext.Provider
        value={{
          calendars: new Map(),
          fallbackYears: new Set(),
          displayYears: [2026],
          isLoading: false,
          error: null,
          retry: vi.fn(),
        }}
      >
        {kind === "отпуск" ? (
          <VacationsContext.Provider
            value={{
              ...state,
              vacations: [{ ...record, type: "paid" }],
              addVacation: save,
              updateVacation: save,
              removeVacation: vi.fn(),
            }}
          >
            <VacationManager />
          </VacationsContext.Provider>
        ) : (
          <SickLeavesContext.Provider
            value={{
              ...state,
              sickLeaves: [
                { ...record, reason: "illness", experience: "8plus" },
              ],
              settings: { enableTopUp: false, topUpDaysLimitPerYear: 20 },
              addSickLeave: save,
              updateSickLeave: save,
              removeSickLeave: vi.fn(),
              updateSettings: vi.fn(),
            }}
          >
            <SickLeaveManager />
          </SickLeavesContext.Provider>
        )}
      </CalendarContext.Provider>,
    );
    expect(screen.getByText("1 марта – 1 марта 2026")).toBeTruthy();
    fireEvent.click(
      editing
        ? screen.getAllByRole("button", { name: "" })[0]!
        : screen.getByRole("button", { name: "Добавить" }),
    );
    fireEvent.change(screen.getByRole("spinbutton"), {
      target: { value: "9" },
    });
    const submit = screen.getByRole("button", {
      name: editing ? "Сохранить" : "Добавить",
    });
    fireEvent.click(submit);
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith({
        variant: "destructive",
        description: "Проверьте период",
      }),
    );
    expect((screen.getByRole("spinbutton") as HTMLInputElement).value).toBe(
      "9",
    );
    fireEvent.click(submit);
    await waitFor(() => expect(screen.queryByRole("spinbutton")).toBeNull());
    expect(save).toHaveBeenCalledTimes(2);
  },
);
