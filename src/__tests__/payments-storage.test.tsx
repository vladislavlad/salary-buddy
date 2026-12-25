import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { createQueryClient } from "@/app/createQueryClient";
import { StorageError } from "@/shared/repository/StorageError";
import { LOCAL_QUERY_KEY } from "@/shared/query/localQuery";
import { localDate } from "@/shared/types/local-date";
import { App } from "@/App";
import { AppProviders } from "@/app/AppProviders";
import { useCalendar } from "@/features/calendar/hooks/useCalendar";
import { usePaymentsStore } from "@/features/payments/hooks/usePaymentsHooks";
import { useSalaryProvider } from "@/features/salary/hooks/useSalaryProvider";
import { useImportExport } from "@/features/import-export/hooks/useImportExport";
import { serializeRepositoryUpdate } from "@/shared/repository/serializeRepositoryUpdate";
import { toast } from "@/shared/ui/use-toast";
import { makeImportExportRepositories } from "./fixtures/importExportRepositories";
import * as repositories from "@/app/repositories";

vi.mock("@/shared/ui/use-toast", () => {
  const toast = vi.fn();
  return { toast, useToast: () => ({ toast, toasts: [] }) };
});
vi.mock("@/app/repositories", async () => {
  const { makeImportExportRepositories } =
    await import("./fixtures/importExportRepositories");
  const { InMemorySettingsRepository } =
    await import("./fixtures/InMemorySettingsRepository");
  const repos = makeImportExportRepositories();
  return {
    bonusRepository: repos.bonus,
    overtimeRepository: repos.overtime,
    paymentsRepository: repos.payment,
    salaryRepository: repos.salary,
    sickLeaveRepository: repos.sickLeave,
    surchargeRepository: repos.surcharge,
    vacationRepository: repos.vacation,
    regionalCoefficientRepository: repos.regionalCoefficient,
    calendarSettingsRepository: new InMemorySettingsRepository(),
    salaryPaymentSettingsRepository: repos.salaryPaymentSettings,
    sickLeaveSettingsRepository: repos.sickLeaveSettings,
  };
});
const clients: QueryClient[] = [];
afterEach(() => {
  cleanup();
  clients.forEach((client) => client.clear());
  clients.length = 0;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

beforeEach(async () => {
  const clean = makeImportExportRepositories();
  await repositories.salaryRepository.saveAll(await clean.salary.findAll());
  await repositories.paymentsRepository.clear();
  await repositories.salaryPaymentSettingsRepository.save(
    (await clean.salaryPaymentSettings.get())!,
  );
});

function setup() {
  const client = createQueryClient();
  clients.push(client);
  const hook = renderHook(
    () => ({
      payments: usePaymentsStore(),
      calendar: useCalendar(),
      salary: useSalaryProvider(),
      transfer: useImportExport(),
    }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>
          <AppProviders>{children}</AppProviders>
        </QueryClientProvider>
      ),
    },
  );
  return { ...hook, client };
}

it("ошибка сохранения факта сохраняет прежний read model; повторная запись работает", async () => {
  const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Нет сети"));
  const { result } = setup();
  await waitFor(() =>
    expect(result.current.payments.payments.length).toBeGreaterThan(0),
  );
  const before = result.current.payments.payments;
  expect(fetch).not.toHaveBeenCalled();
  expect(result.current.payments.canEditFacts).toBe(true);
  const payment = before.find((item) => item.type === "salary")!;
  vi.spyOn(repositories.paymentsRepository, "saveAll").mockRejectedValueOnce(
    new Error("Нет записи"),
  );
  await act(async () => {
    await expect(
      result.current.payments.setFact(payment.id, 1_234_567),
    ).rejects.toThrow("Нет записи");
  });
  expect(result.current.payments.payments).toEqual(before);
  expect(
    (await repositories.paymentsRepository.findById(payment.id))?.fact,
  ).toBeUndefined();
  await act(async () => {
    await result.current.payments.setFact(payment.id, 1_234_567);
  });
  expect(
    result.current.payments.payments.find((item) => item.id === payment.id)
      ?.fact,
  ).toBe(1_234_567);
});

it("при сбое фонового пересчёта показывает ошибку и сохраняет последний результат", async () => {
  const { result } = setup();
  await waitFor(() =>
    expect(result.current.payments.payments.length).toBeGreaterThan(0),
  );
  const before = result.current.payments.payments;
  vi.spyOn(repositories.paymentsRepository, "saveAll").mockRejectedValueOnce(
    new Error("Нет записи расчёта"),
  );
  await act(async () => {
    const salary = result.current.salary.salaries[0]!;
    await result.current.salary.saveSalary({ ...salary, amount: salary.amount + 100_000 });
  });
  await waitFor(() =>
    expect(toast).toHaveBeenCalledWith({
      variant: "destructive",
      description: "Нет записи расчёта",
    }),
  );
  expect(result.current.payments.payments).toEqual(before);
});

it("сохраняет факт аванса при переносе даты по XMLCalendar", async () => {
  const settings = (await repositories.salaryPaymentSettingsRepository.get())!;
  await repositories.salaryPaymentSettingsRepository.save({
    ...settings,
    advancePaymentDay: 22,
    salaryPaymentDay: 7,
  });
  const sourceId = "sal:2027:02:a";
  const fact = 4_000_000;
  await repositories.paymentsRepository.saveAll([
    {
      id: "pay:2027:02:22:00",
      sourceId,
      type: "advance",
      date: localDate(2027, 2, 22),
      salaryAmount: 10_000_000,
      gross: 5_000_000,
      fact,
      ndfls: [{ rate: 13, amount: 520_000 }],
      ndfl: 520_000,
      net: 3_480_000,
      yearToDateGross: fact,
    },
  ]);

  const { result } = setup();
  await waitFor(() => {
    const payment = result.current.payments.payments.find(
      (item) => item.sourceId === sourceId,
    );
    expect(payment?.date.toString()).toBe("2027-02-20");
    expect(payment?.fact).toBe(fact);
  });
});

it("импорт сохраняет свои факты и оклад при наличии ранее поставленного в очередь пересчёта", async () => {
  const { result } = setup();
  await waitFor(() =>
    expect(result.current.payments.payments.length).toBeGreaterThan(0),
  );
  const exported = await result.current.transfer.exportData();
  const target = exported.payments.find(
    (payment) => payment.type === "salary" && payment.salaryAmount > 0,
  )!;
  target.fact = 7_654_321;
  exported.salaries = exported.salaries.map((salary) => ({
    ...salary,
    amount: 25_000_000,
  }));
  let release = () => {};
  let entered = () => {};
  const ready = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const blocker = serializeRepositoryUpdate(
    repositories.paymentsRepository,
    async () => {
      entered();
      await gate;
    },
  );
  await ready;
  await act(async () => {
    const salary = result.current.salary.salaries[0]!;
    await result.current.salary.saveSalary({ ...salary, amount: 15_000_000 });
  });
  let importing = Promise.resolve();
  act(() => {
    importing = result.current.transfer.importData({
      text: async () => JSON.stringify(exported),
    } as File);
  });
  await act(async () => {
    await Promise.resolve();
    release();
    await blocker;
    await importing;
  });
  await waitFor(() =>
    expect(
      result.current.payments.payments.find(
        (payment) => payment.sourceId === target.sourceId,
      )?.salaryAmount,
    ).toBe(25_000_000),
  );
  expect(
    result.current.payments.payments.find(
      (payment) => payment.sourceId === target.sourceId,
    )?.fact,
  ).toBe(7_654_321);
  expect(result.current.salary.salaries[0]?.amount).toBe(25_000_000);
});

it("ошибка чтения источника сохраняет прежние выплаты до успешного обновления", async () => {
  const previous = {
    id: "saved",
    sourceId: "saved-source",
    type: "salary" as const,
    date: localDate(2026, 6, 15),
    salaryAmount: 10_000_000,
    gross: 5_000_000,
    fact: 4_000_000,
    ndfls: [{ rate: 13, amount: 520_000 }],
    ndfl: 520_000,
    net: 3_480_000,
    yearToDateGross: 4_000_000,
  };
  await repositories.paymentsRepository.saveAll([previous]);
  const read = vi
    .spyOn(repositories.salaryRepository, "findAll")
    .mockRejectedValue(
      new StorageError("Не удалось прочитать оклад", new Error("Отказ чтения")),
    );
  const write = vi.spyOn(repositories.paymentsRepository, "saveAll");
  const { result, client } = setup();
  await waitFor(() =>
    expect(result.current.payments.payments).toEqual([previous]),
  );
  await waitFor(() => expect(result.current.salary.error).toBe("Не удалось прочитать оклад"));
  expect(result.current.salary.loading).toBe(false);
  expect(result.current.salary.ready).toBe(false);
  expect(result.current.payments.canEditFacts).toBe(false);
  expect(write).not.toHaveBeenCalled();
  expect(toast).toHaveBeenCalledWith({
    variant: "destructive",
    description: "Не удалось прочитать оклад",
  });
  read.mockRestore();
  await act(async () => {
    await client.invalidateQueries({ queryKey: LOCAL_QUERY_KEY });
  });
  await waitFor(() => expect(result.current.salary.loading).toBe(false));
  await waitFor(() => expect(result.current.payments.canEditFacts).toBe(true));
  await waitFor(() => expect(write).toHaveBeenCalled());
});

it("после удаления последнего оклада скрывает план и блокирует изменение фактов", async () => {
  const { result } = setup();
  await waitFor(() => expect(result.current.payments.payments.length).toBeGreaterThan(0));
  const salaries = result.current.salary.salaries;
  const target = result.current.payments.payments.find(p => p.gross > 0)!;
  await act(async () => { await result.current.payments.setFact(target.id, 1234567); });
  await act(async () => {
    await result.current.salary.removeSalary(salaries[0]!.id);
  });
  await waitFor(() => expect(result.current.salary.salaries).toHaveLength(0));
  expect(result.current.payments.canEditFacts).toBe(false);
  expect(result.current.payments.payments).toHaveLength(0);
  await expect(result.current.payments.setFact(target.id, undefined)).rejects.toThrow();
  await act(async () => {
    const { effectiveDate, amount } = salaries[0]!;
    await result.current.salary.saveSalary({ effectiveDate, amount });
  });
  await waitFor(() => expect(result.current.payments.payments.find(p => p.id === target.id)?.fact).toBe(1234567));
});

it("ошибка настроек календаря завершает загрузку и блокирует запись до успешного повтора", async () => {
  const read = vi.spyOn(repositories.calendarSettingsRepository, "get")
    .mockRejectedValueOnce(new Error("Нет доступа"));
  const write = vi.spyOn(repositories.paymentsRepository, "saveAll");
  const { result } = setup();
  await waitFor(() => expect(result.current.calendar.error).toContain("настройки календаря"));
  expect(result.current.calendar.isLoading).toBe(false);
  expect(result.current.payments.canEditFacts).toBe(false);
  expect(result.current.calendar.calendars.size).toBe(0);
  expect(write).not.toHaveBeenCalled();
  act(() => result.current.calendar.retry());
  await waitFor(() => expect(result.current.payments.payments.length).toBeGreaterThan(0));
  expect(read).toHaveBeenCalledTimes(2);
  expect(result.current.calendar.error).toBeNull();
  expect(result.current.payments.canEditFacts).toBe(true);
  expect(write).toHaveBeenCalled();
});

it("на экране календаря можно повторить чтение настроек без перезагрузки страницы", async () => {
  const client = createQueryClient();
  clients.push(client);
  vi.stubGlobal("localStorage", { getItem: vi.fn() });
  vi.stubGlobal("sessionStorage", { getItem: vi.fn() });
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  vi.spyOn(repositories.calendarSettingsRepository, "get")
    .mockRejectedValueOnce(new Error("Нет доступа"));
  const write = vi.spyOn(repositories.paymentsRepository, "saveAll");
  render(<QueryClientProvider client={client}><App /></QueryClientProvider>);
  const retry = await screen.findByRole("button", { name: "Повторить" });
  expect(screen.getByRole("alert").textContent).toContain("настройки календаря");
  expect(screen.queryByText("Загрузка календаря...")).toBeNull();
  expect(write).not.toHaveBeenCalled();
  fireEvent.click(retry);
  await waitFor(() => expect(write).toHaveBeenCalled());
  expect(screen.queryByRole("alert")).toBeNull();
});

it("несогласованный старый график можно исправить в интерфейсе без потери выплат", async () => {
  const client = createQueryClient();
  clients.push(client);
  vi.stubGlobal("localStorage", { getItem: vi.fn() });
  vi.stubGlobal("sessionStorage", { getItem: vi.fn() });
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  const settings = repositories.salaryPaymentSettingsRepository;
  await settings.save({ advancePaymentDay: 17, salaryPaymentDay: 13, distribution: "by-worked-days" });
  const write = vi.spyOn(repositories.paymentsRepository, "saveAll");
  const save = vi.spyOn(settings, "save");
  render(<QueryClientProvider client={client}><App /></QueryClientProvider>);
  expect((await screen.findByRole("alert")).textContent).toContain("17 и 13");
  expect(write).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Настройки зарплаты" }));
  fireEvent.keyDown(screen.getByRole("combobox", { name: "Аванс и зарплата" }), { key: "ArrowDown" });
  fireEvent.click(screen.getByRole("option", { name: "30-го и 15-го" }));
  await waitFor(() => expect(write).toHaveBeenCalled());
  expect(screen.queryByRole("alert")).toBeNull();
  expect(save).toHaveBeenCalledOnce();
  expect(await settings.get()).toEqual({
    advancePaymentDay: 30, salaryPaymentDay: 15, distribution: "by-worked-days",
  });
});
