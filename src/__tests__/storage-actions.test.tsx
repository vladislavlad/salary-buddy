import {
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ThemeToggle } from "@/shared/ui/ThemeToggle";
import { ImportExportPanel } from "@/features/import-export/ui/ImportExportPanel";
import { clearAll } from "@/features/import-export/model/exportImport";
import { makeImportExportRepositories } from "./fixtures/importExportRepositories";
import { SalaryManager } from "@/features/salary/ui/SalaryManager";
import { DEFAULT_SALARY_PAYMENT_SETTINGS } from "@/features/salary-payment-settings/model/defaultSalaryPaymentSettings";
import { useAppToast } from "@/shared/ui/useAppToast";
import { toast } from "@/shared/ui/use-toast";

const clearData = vi.hoisted(() => vi.fn());
vi.mock("@/features/import-export/hooks/useImportExport", () => ({
  useImportExport: () => ({ clearData }),
}));
vi.mock("@/shared/ui/use-toast", () => {
  const toast = vi.fn();
  return { toast, useToast: () => ({ toast }) };
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it.each([
  { error: "Нет места в браузере", throws: true },
  { error: "Проверьте дату и сумму оклада", throws: false },
])(
  "форма оклада сохраняет ввод после ошибки «$error» и закрывается при успехе",
  async ({ error, throws }) => {
    const save = vi.fn().mockResolvedValue({ ok: true, value: {} });
    if (throws) save.mockRejectedValueOnce(new Error(error));
    else save.mockResolvedValueOnce({ ok: false, error });
    render(
      <SalaryManager
        salaries={[]}
        paymentSettings={DEFAULT_SALARY_PAYMENT_SETTINGS}
        onSaveSalary={save}
        onRemoveSalary={vi.fn()}
        onPaymentSettingsChange={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Добавить" }));
    fireEvent.change(screen.getByPlaceholderText("0"), {
      target: { value: "120000" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Добавить" }));
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith({
        variant: "destructive",
        description: error,
      }),
    );
    expect(
      (screen.getByPlaceholderText("0") as HTMLInputElement).value.replace(
        /\s/g,
        "",
      ),
    ).toBe("120000");
    fireEvent.click(screen.getByRole("button", { name: "Добавить" }));
    await waitFor(() => expect(screen.queryByPlaceholderText("0")).toBeNull());
    expect(save).toHaveBeenCalledTimes(2);
  },
);

it("недоступное sessionStorage не прерывает запуск уведомлений приложения", () => {
  const getItem = vi.fn(() => {
    throw new Error("Хранилище запрещено");
  });
  vi.stubGlobal("sessionStorage", { getItem });
  expect(() => renderHook(() => useAppToast())).not.toThrow();
  expect(getItem).toHaveBeenCalledOnce();
});

it("при запрете чтения и записи темы переключатель продолжает работать", () => {
  const denied = vi.fn(() => {
    throw new DOMException("Нет доступа", "SecurityError");
  });
  vi.stubGlobal("localStorage", { getItem: denied, setItem: denied });
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  render(<ThemeToggle />);
  const toggle = screen.getByRole("switch");
  fireEvent.click(toggle);
  expect(document.documentElement.classList.contains("dark")).toBe(true);
  fireEvent.click(toggle);
  expect(document.documentElement.classList.contains("dark")).toBe(false);
  expect(denied).toHaveBeenCalledTimes(3);
});

it("при сбое очистки и отката предупреждает о неполном восстановлении", async () => {
  const repos = makeImportExportRepositories();
  vi.spyOn(repos.bonus, "clear").mockRejectedValueOnce(
    new Error("Ошибка очистки"),
  );
  vi.spyOn(repos.salary, "saveAll").mockRejectedValueOnce(
    new Error("Ошибка отката"),
  );
  clearData.mockImplementationOnce(() => clearAll(repos));
  render(<ImportExportPanel />);
  fireEvent.click(screen.getByRole("button", { name: "Очистить данные" }));
  fireEvent.click(screen.getByRole("button", { name: "Очистить" }));
  await waitFor(() =>
    expect(toast).toHaveBeenCalledWith({
      variant: "destructive",
      description: expect.stringContaining("Не удалось полностью восстановить"),
    }),
  );
  expect(await repos.salary.findAll()).toEqual([]);
});
