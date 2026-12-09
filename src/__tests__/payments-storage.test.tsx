import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { createQueryClient } from "@/app/createQueryClient";
import { StorageError } from "@/shared/repository/StorageError";
import { LOCAL_QUERY_KEY } from "@/shared/query/localQuery";
import { localDate } from "@/shared/types/local-date";
import { AppProviders } from "@/app/AppProviders";
import { usePaymentsStore } from "@/features/payments/hooks/usePaymentsHooks";
import { useSalaryProvider } from "@/features/salary/hooks/useSalaryProvider";
import { useImportExport } from "@/features/import-export/hooks/useImportExport";
import { serializeRepositoryUpdate } from "@/shared/repository/serializeRepositoryUpdate";
import { toast } from "@/shared/ui/use-toast";
import { makeImportExportRepositories } from "./fixtures/importExportRepositories";
import * as repositories from "@/app/repositories";

vi.mock("@/shared/ui/use-toast", () => ({ toast: vi.fn() }));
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
    await result.current.salary.setSalaries(
      result.current.salary.salaries.map((salary) => ({
        ...salary,
        amount: salary.amount + 100_000,
      })),
    );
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
    await result.current.salary.setSalaries(
      result.current.salary.salaries.map((salary) => ({
        ...salary,
        amount: 15_000_000,
      })),
    );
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
  expect(result.current.salary.loading).toBe(true);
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
